import { adminPool } from '@/db';
import { readonlyPool } from '@/db/readonly';
import { interpretNaturalQuestion, isCanonicalAcceptanceScenario, isUnsafeQuestion } from './interpreter';
import { getConfiguredLlmProvider, translateWithExternalLlm } from './llm-translator';
import { extractDirectReadOnlySql, MAX_NLQ_ROWS, validateAndBoundSql } from './sql-guard';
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
  let translatorMode: 'local-semantic' | 'openai' | 'gemini' | 'direct-sql' = 'local-semantic';
  let intent: InterpretedIntent | null = null;
  let interpretedQuestion = '';
  let appliedDefinitions: string[] = [];
  let rawSql = '';

  const directSql = extractDirectReadOnlySql(question);
  if (directSql) {
    translatorMode = 'direct-sql';
    rawSql = directSql;
    interpretedQuestion = 'Execute user-supplied read-only PostgreSQL query under nlq_reader.';
    appliedDefinitions = ['Direct read-only SQL validated by sql-guard and bounded to MAX_NLQ_ROWS = 200.'];
  }

  const configuredLlm = getConfiguredLlmProvider();
  const isCanonical = isCanonicalAcceptanceScenario(question);
  // Reject unsafe prompts locally before a provider can translate a refusal into a SELECT.
  const useLlm = Boolean(
    !directSql && configuredLlm && !options?.preferLocal && !isCanonical && !isUnsafeQuestion(question),
  );

  if (useLlm) {
    try {
      const llmRes = await translateWithExternalLlm(question);
      if (llmRes?.sql) {
        const firstGuard = validateAndBoundSql(llmRes.sql, MAX_NLQ_ROWS);
        let candidateSql = llmRes.sql;
        let candidateMode: 'openai' | 'gemini' = llmRes.provider;
        let candidateInterpreted = llmRes.interpretedQuestion;
        let candidateDefs = llmRes.appliedDefinitions;

        // If external LLM wrote syntactically invalid SQL (not an explicit security violation), retry once
        if (
          !firstGuard.ok &&
          firstGuard.reason &&
          !/system catalogs|audit logs|conversation tables|forbidden/i.test(firstGuard.reason)
        ) {
          const retry = await translateWithExternalLlm(question, undefined, {
            priorSql: llmRes.sql,
            errorMessage: firstGuard.reason,
          });
          if (retry?.sql) {
            candidateSql = retry.sql;
            candidateMode = retry.provider;
            candidateInterpreted = retry.interpretedQuestion;
            candidateDefs = retry.appliedDefinitions;
          }
        }

        translatorMode = candidateMode;
        interpretedQuestion = candidateInterpreted;
        appliedDefinitions = candidateDefs;
        rawSql = candidateSql;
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

  let guard = validateAndBoundSql(rawSql, intent?.limit ?? MAX_NLQ_ROWS);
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
  const runReadOnly = async (boundedSql: string) => {
    const client = await readonlyPool.connect();
    try {
      await client.query('BEGIN TRANSACTION READ ONLY');
      await client.query("SET LOCAL statement_timeout = '5000ms'");
      await client.query("SET LOCAL lock_timeout = '1000ms'");
      const result = await client.query(boundedSql);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  };

  let activeCleanSql: string = guard.cleanSql;
  let activeBoundedSql: string = guard.boundedSql;
  let activeLimitApplied: number = guard.limitApplied;

  try {
    let result;
    try {
      result = await runReadOnly(activeBoundedSql);
    } catch (firstErr) {
      // Self-correct once on Postgres execution error if SQL came from external LLM
      if (useLlm && (translatorMode === 'openai' || translatorMode === 'gemini')) {
        const errText = firstErr instanceof Error ? firstErr.message : String(firstErr);
        const retry = await translateWithExternalLlm(question, undefined, {
          priorSql: activeCleanSql,
          errorMessage: errText,
        });
        if (retry?.sql) {
          const retryGuard = validateAndBoundSql(retry.sql, MAX_NLQ_ROWS);
          if (retryGuard.ok && retryGuard.boundedSql && retryGuard.cleanSql) {
            activeCleanSql = retryGuard.cleanSql;
            activeBoundedSql = retryGuard.boundedSql;
            activeLimitApplied = retryGuard.limitApplied;
            interpretedQuestion = retry.interpretedQuestion;
            appliedDefinitions = retry.appliedDefinitions;
            translatorMode = retry.provider;
            result = await runReadOnly(activeBoundedSql);
          } else {
            throw firstErr;
          }
        } else {
          throw firstErr;
        }
      } else {
        throw firstErr;
      }
    }

    const executionMs = Date.now() - start;
    const columns = result.fields.map((f) => f.name);
    const rows = result.rows as Record<string, unknown>[];
    const truncated = rows.length >= activeLimitApplied;

    await recordAuditLog({
      question,
      intent,
      sql: activeCleanSql,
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
      sql: activeCleanSql,
      boundedSql: activeBoundedSql,
      translatorMode,
      dbRole: 'nlq_reader',
      executionMs,
      rowCount: rows.length,
      columns,
      rows,
      truncated,
    };
  } catch (err) {
    const executionMs = Date.now() - start;
    const errMsg = err instanceof Error ? err.message : 'Database execution error.';
    await recordAuditLog({
      question,
      intent,
      sql: activeCleanSql,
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
      sql: activeCleanSql,
      boundedSql: activeBoundedSql,
      translatorMode,
      dbRole: 'nlq_reader',
      executionMs,
      rowCount: 0,
      columns: [],
      rows: [],
      truncated: false,
      errorMessage: errMsg,
    };
  }
}
