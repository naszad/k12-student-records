import { adminPool } from '@/db';
import { readonlyPool } from '@/db/readonly';
import { interpretNaturalQuestion } from './interpreter';
import { getConfiguredLlmProvider, translateWithExternalLlm } from './llm-translator';
import { MAX_NLQ_ROWS, validateAndBoundSql } from './sql-guard';
import { generateSqlFromIntent } from './sql-generator';
import { InterpretedIntent, NLQResponse } from './types';

async function recordAuditLog(entry: {
  question: string;
  intent: InterpretedIntent | null;
  sql: string | null;
  translatorMode: string;
  executionMs: number;
  rowCount: number;
  status: 'success' | 'rejected' | 'error';
  errorMessage?: string;
}): Promise<void> {
  try {
    await adminPool.query(
      `INSERT INTO nl_query_logs (
        asked_by, natural_question, interpreted_intent, generated_sql,
        translator_mode, execution_ms, row_count, status, error_message
      ) VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, $9)`,
      [
        'USR-COUN-004',
        entry.question,
        entry.intent ? JSON.stringify(entry.intent) : null,
        entry.sql,
        entry.translatorMode,
        entry.executionMs,
        entry.rowCount,
        entry.status,
        entry.errorMessage ?? null,
      ],
    );
  } catch (logErr) {
    console.error('Failed to write nl_query_logs audit record:', logErr);
  }
}

export async function runNaturalLanguageQuery(
  question: string,
  options?: { preferLocal?: boolean },
): Promise<NLQResponse> {
  const start = Date.now();
  let translatorMode: 'local-semantic' | 'openai' | 'gemini' = 'local-semantic';
  let intent: InterpretedIntent | null = null;
  let interpretedQuestion = '';
  let appliedDefinitions: string[] = [];
  let rawSql = '';

  const configuredLlm = getConfiguredLlmProvider();
  const useLlm = Boolean(configuredLlm && !options?.preferLocal);

  if (useLlm) {
    try {
      const llmRes = await translateWithExternalLlm(question);
      if (llmRes) {
        translatorMode = llmRes.provider;
        interpretedQuestion = llmRes.interpretedQuestion;
        appliedDefinitions = llmRes.appliedDefinitions;
        rawSql = llmRes.sql;
      }
    } catch (err) {
      console.warn('External LLM translation failed, falling back to local semantic compiler:', err);
    }
  }

  if (!rawSql) {
    const parsed = interpretNaturalQuestion(question);
    if (!parsed.ok || !parsed.intent) {
      const ms = Date.now() - start;
      const errMsg = parsed.rejectionReason ?? 'Question could not be interpreted safely.';
      await recordAuditLog({
        question,
        intent: null,
        sql: null,
        translatorMode,
        executionMs: ms,
        rowCount: 0,
        status: 'rejected',
        errorMessage: errMsg,
      });
      return {
        status: 'rejected',
        question,
        interpretedQuestion: 'Rejected before SQL execution.',
        appliedDefinitions: [],
        intent: null,
        sql: null,
        boundedSql: null,
        translatorMode,
        dbRole: 'nlq_reader',
        executionMs: ms,
        rowCount: 0,
        columns: [],
        rows: [],
        truncated: false,
        errorMessage: errMsg,
      };
    }

    intent = parsed.intent;
    const plan = generateSqlFromIntent(intent);
    rawSql = plan.sql;
    interpretedQuestion = plan.interpretedQuestion;
    appliedDefinitions = plan.appliedDefinitions;
  }

  const guard = validateAndBoundSql(rawSql, intent?.limit ?? MAX_NLQ_ROWS);
  if (!guard.ok || !guard.boundedSql || !guard.cleanSql) {
    const ms = Date.now() - start;
    const errMsg = guard.reason ?? 'Generated SQL failed safety guard validation.';
    await recordAuditLog({
      question,
      intent,
      sql: rawSql,
      translatorMode,
      executionMs: ms,
      rowCount: 0,
      status: 'rejected',
      errorMessage: errMsg,
    });
    return {
      status: 'rejected',
      question,
      interpretedQuestion,
      appliedDefinitions,
      intent,
      sql: rawSql,
      boundedSql: null,
      translatorMode,
      dbRole: 'nlq_reader',
      executionMs: ms,
      rowCount: 0,
      columns: [],
      rows: [],
      truncated: false,
      errorMessage: errMsg,
    };
  }

  // Execute strictly under nlq_reader inside an explicit READ ONLY transaction
  const client = await readonlyPool.connect();
  try {
    await client.query('BEGIN TRANSACTION READ ONLY');
    await client.query("SET LOCAL statement_timeout = '5000ms'");
    await client.query("SET LOCAL lock_timeout = '1000ms'");
    const result = await client.query(guard.boundedSql);
    await client.query('COMMIT');

    const executionMs = Date.now() - start;
    const columns = result.fields.map((f) => f.name);
    const rows = result.rows as Record<string, unknown>[];
    const truncated = rows.length >= guard.limitApplied;

    await recordAuditLog({
      question,
      intent,
      sql: guard.cleanSql,
      translatorMode,
      executionMs,
      rowCount: rows.length,
      status: 'success',
    });

    return {
      status: 'success',
      question,
      interpretedQuestion,
      appliedDefinitions,
      intent,
      sql: guard.cleanSql,
      boundedSql: guard.boundedSql,
      translatorMode,
      dbRole: 'nlq_reader',
      executionMs,
      rowCount: rows.length,
      columns,
      rows,
      truncated,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    const executionMs = Date.now() - start;
    const errMsg = err instanceof Error ? err.message : 'Database execution error.';
    await recordAuditLog({
      question,
      intent,
      sql: guard.cleanSql,
      translatorMode,
      executionMs,
      rowCount: 0,
      status: 'error',
      errorMessage: errMsg,
    });
    return {
      status: 'error',
      question,
      interpretedQuestion,
      appliedDefinitions,
      intent,
      sql: guard.cleanSql,
      boundedSql: guard.boundedSql,
      translatorMode,
      dbRole: 'nlq_reader',
      executionMs,
      rowCount: 0,
      columns: [],
      rows: [],
      truncated: false,
      errorMessage: errMsg,
    };
  } finally {
    client.release();
  }
}
