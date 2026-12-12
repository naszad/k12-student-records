import { AssistantPageContext } from '@/lib/rag/types';
import {
  FULL_READONLY_SCHEMA_GUIDE,
  RUN_READONLY_SQL_GEMINI_DECLARATION,
  RUN_READONLY_SQL_OPENAI_TOOL,
} from './schema-context';

export interface LlmTranslationOutput {
  sql: string;
  interpretedQuestion: string;
  appliedDefinitions: string[];
  provider: 'openai' | 'gemini';
}

export interface LlmRuntimeStatus {
  provider: 'openai' | 'gemini' | 'local';
  model: string;
  externalConfigured: boolean;
}

export interface AgenticSqlToolInput {
  sql: string;
  interpretedQuestion: string;
  appliedDefinitions: string[];
  limit?: number;
}

export interface AgenticSqlToolOutput {
  status: 'success' | 'rejected' | 'error';
  sql: string;
  interpretedQuestion: string;
  appliedDefinitions: string[];
  rowCount: number;
  truncated: boolean;
  executionMs: number;
  columns: string[];
  rows: Record<string, unknown>[];
  errorMessage?: string;
}

export interface AgenticAssistantResult {
  text: string;
  provider: 'openai' | 'gemini';
  model: string;
  executedQueries: AgenticSqlToolOutput[];
}

export interface TranslatorHistoryTurn {
  role: 'user' | 'assistant';
  content: string;
  parts?: {
    sqlExecution?: {
      sql?: string;
      interpretedQuestion?: string;
      rowCount?: number;
    } | null;
  };
}

function cleanEnvValue(raw?: string): string {
  const trimmed = (raw ?? '').trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

// Keep all Chat Completions requests (including tool continuations) compatible
// with the configured model. GPT-6 requires reasoning disabled for functions.
function chatOptions(model: string, temperature: number, maxTokens?: number) {
  if (/^gpt-6\b/i.test(model)) return { reasoning_effort: 'none' };
  if (/^(?:o[134]|gpt-5)/i.test(model)) return {};
  return { temperature, ...(maxTokens ? { max_tokens: maxTokens } : {}) };
}

function redactSecrets(text: string): string {
  return text
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, 'sk-***')
    .replace(/\bAIza[A-Za-z0-9_-]{8,}\b/g, 'AIza***');
}

async function extractHttpErrorDetail(
  res: Response,
  providerName: 'OpenAI' | 'Gemini',
): Promise<string> {
  let detail = '';
  try {
    const raw = await res.text();
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as {
          error?: { code?: string; type?: string; message?: string };
        };
        const code = parsed.error?.code || parsed.error?.type;
        const msg = parsed.error?.message;
        if (code && msg) {
          detail = ` (${code}): ${msg}`;
        } else if (msg) {
          detail = `: ${msg}`;
        } else {
          detail = `: ${raw.slice(0, 180)}`;
        }
      } catch {
        detail = `: ${raw.slice(0, 180)}`;
      }
    }
  } catch {
    // Ignore body read error
  }
  const cleanDetail = redactSecrets(detail).replace(/\s+/g, ' ').slice(0, 220);
  return `${providerName} API returned HTTP ${res.status}${cleanDetail}`;
}

function getOpenAiConfig() {
  const apiKey = cleanEnvValue(process.env.OPENAI_API_KEY);
  const model = cleanEnvValue(process.env.OPENAI_MODEL) || 'gpt-4o-mini';
  const baseUrl = (
    cleanEnvValue(process.env.OPENAI_BASE_URL) || 'https://api.openai.com/v1'
  ).replace(/\/+$/, '');
  return { apiKey, model, baseUrl };
}

function getGeminiConfig() {
  const apiKey = cleanEnvValue(process.env.GEMINI_API_KEY);
  const model = cleanEnvValue(process.env.GEMINI_MODEL) || 'gemini-2.5-flash';
  return { apiKey, model };
}

export function getConfiguredLlmProvider(): 'openai' | 'gemini' | null {
  const provider = cleanEnvValue(process.env.LLM_PROVIDER).toLowerCase();
  const openaiKey = cleanEnvValue(process.env.OPENAI_API_KEY);
  const geminiKey = cleanEnvValue(process.env.GEMINI_API_KEY);

  if (provider === 'local' || provider === 'none' || provider === 'off') {
    return null;
  }
  if (provider === 'openai') return openaiKey ? 'openai' : null;
  if (provider === 'gemini') return geminiKey ? 'gemini' : null;

  // Auto-detect when LLM_PROVIDER is unset or 'auto' (e.g., OPENAI_API_KEY provided via GitHub Secret or .env)
  if (openaiKey) return 'openai';
  if (geminiKey) return 'gemini';
  return null;
}

export function getLlmRuntimeStatus(): LlmRuntimeStatus {
  const provider = getConfiguredLlmProvider();
  if (provider === 'openai') {
    return {
      provider: 'openai',
      model: getOpenAiConfig().model,
      externalConfigured: true,
    };
  }
  if (provider === 'gemini') {
    return {
      provider: 'gemini',
      model: getGeminiConfig().model,
      externalConfigured: true,
    };
  }
  return {
    provider: 'local',
    model: 'local-rag+semantic',
    externalConfigured: false,
  };
}

function formatCompactToolResponse(toolOut: AgenticSqlToolOutput): string {
  const cappedRows = toolOut.rows.slice(0, 30);
  return JSON.stringify({
    status: toolOut.status,
    rowCount: toolOut.rowCount,
    truncated: toolOut.truncated,
    executionMs: toolOut.executionMs,
    columns: toolOut.columns,
    rows: cappedRows,
    ...(toolOut.rows.length > 30
      ? { note: `Showing first 30 of ${toolOut.rows.length} returned rows.` }
      : {}),
    ...(toolOut.errorMessage ? { errorMessage: toolOut.errorMessage } : {}),
  });
}

function formatHistoryTurns(
  history?: TranslatorHistoryTurn[],
  limit = 6,
): Array<{ role: 'user' | 'assistant'; content: string }> {
  return (history ?? [])
    .slice(-limit)
    .filter((h) => h.content.trim().length > 0)
    .map((h) => {
      let text = h.content.slice(0, 1400);
      const priorSql = h.parts?.sqlExecution?.sql;
      if (h.role === 'assistant' && priorSql) {
        const sqlExec = h.parts?.sqlExecution;
        text += `\n[Prior SQL executed (${sqlExec?.rowCount ?? 0} rows): ${priorSql.slice(0, 4000)}]`;
      }
      return {
        role: h.role,
        content: text,
      };
    });
}

function parseSqlToolArgs(rawArgs: unknown): AgenticSqlToolInput | null {
  let obj: Record<string, unknown> | null = null;
  if (typeof rawArgs === 'string') {
    try {
      const parsed = JSON.parse(rawArgs) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  } else if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
    obj = rawArgs as Record<string, unknown>;
  }

  if (!obj || typeof obj.sql !== 'string' || !obj.sql.trim()) {
    return null;
  }

  const interpretedQuestion =
    typeof obj.interpretedQuestion === 'string' && obj.interpretedQuestion.trim()
      ? obj.interpretedQuestion.trim()
      : 'Execute read-only SQL query against Oakridge USD database.';
  const appliedDefinitions = Array.isArray(obj.appliedDefinitions)
    ? obj.appliedDefinitions
        .filter((d): d is string => typeof d === 'string' && d.trim().length > 0)
        .slice(0, 8)
    : [];
  const limit =
    typeof obj.limit === 'number' && Number.isFinite(obj.limit)
      ? Math.min(200, Math.max(1, Math.floor(obj.limit)))
      : undefined;

  return {
    sql: obj.sql,
    interpretedQuestion,
    appliedDefinitions,
    limit,
  };
}

export async function translateWithExternalLlm(
  question: string,
  ragContext?: string,
  retryContext?: { priorSql: string; errorMessage: string },
): Promise<LlmTranslationOutput | null> {
  const provider = getConfiguredLlmProvider();
  if (!provider) return null;

  const contextSection = ragContext?.trim()
    ? `\nRetrieved District Knowledge Context:\n${ragContext.trim()}\n`
    : '';
  const retrySection = retryContext
    ? `\nIMPORTANT: Your previous SQL query failed validation or PostgreSQL execution.\nPrevious SQL:\n${retryContext.priorSql}\nError:\n${retryContext.errorMessage}\nFix the exact syntax/column/table issue and return corrected JSON ONLY.\n`
    : '';

  const userPrompt = `${FULL_READONLY_SCHEMA_GUIDE}${contextSection}${retrySection}
Output JSON ONLY with keys: {"interpretedQuestion": string, "appliedDefinitions": string[], "sql": string}.
Counselor Question: ${question}`;

  if (provider === 'openai') {
    const { apiKey, model, baseUrl } = getOpenAiConfig();
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.timeout(20_000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        ...chatOptions(model, 0),
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You translate K-12 counselor and administrator questions into safe read-only PostgreSQL 17 SELECT or WITH queries.',
          },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(await extractHttpErrorDetail(res, 'OpenAI'));
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content) return null;
    const parsed = JSON.parse(content) as {
      sql: string;
      interpretedQuestion: string;
      appliedDefinitions?: string[];
    };
    return {
      sql: parsed.sql,
      interpretedQuestion: parsed.interpretedQuestion,
      appliedDefinitions: parsed.appliedDefinitions ?? [],
      provider: 'openai',
    };
  }

  if (provider === 'gemini') {
    const { apiKey, model } = getGeminiConfig();
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        signal: AbortSignal.timeout(20_000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
          },
        }),
      },
    );
    if (!res.ok) {
      throw new Error(await extractHttpErrorDetail(res, 'Gemini'));
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const content = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!content) return null;
    const parsed = JSON.parse(content) as {
      sql: string;
      interpretedQuestion: string;
      appliedDefinitions?: string[];
    };
    return {
      sql: parsed.sql,
      interpretedQuestion: parsed.interpretedQuestion,
      appliedDefinitions: parsed.appliedDefinitions ?? [],
      provider: 'gemini',
    };
  }

  return null;
}

/**
 * Multi-turn agentic SQL assistant for OpenAI & Gemini.
 * Calls `run_readonly_sql` up to `maxToolCalls` times per turn with automatic
 * PostgreSQL error recovery, multi-step exploration, and strict nlq_reader isolation.
 */
export async function runAgenticSqlAssistantWithExternalLlm(params: {
  message: string;
  pageContext?: AssistantPageContext;
  ragContext?: string;
  history?: TranslatorHistoryTurn[];
  executeSqlTool: (input: AgenticSqlToolInput) => Promise<AgenticSqlToolOutput>;
  requireSql?: boolean;
  onStatus?: (stage: string) => void;
  maxToolCalls?: number;
}): Promise<AgenticAssistantResult | null> {
  const provider = getConfiguredLlmProvider();
  if (!provider) return null;

  const {
    message,
    pageContext,
    ragContext,
    history,
    executeSqlTool,
    onStatus,
    maxToolCalls = 3,
  } = params;

  const systemInstruction = `You are the Oakridge Unified School District K-12 Counselor & Analytics AI Assistant.
You can answer questions using BOTH retrieved knowledge documents AND live custom read-only SQL queries via the \`run_readonly_sql\` tool (executed strictly under PostgreSQL \`nlq_reader\`).

${FULL_READONLY_SCHEMA_GUIDE}

CRITICAL OPERATING GUIDELINES:
1. Call \`run_readonly_sql\` whenever the user asks for ANY live database data, student/teacher/course/section/attendance/grade/calendar/enrollment/risk facts, aggregates, rankings, filters, OR follow-up refinements referencing previous query results.
2. Never guess or fabricate numbers, student names, counts, scores, or dates. Base every quantitative claim strictly on \`run_readonly_sql\` tool output or retrieved RAG context.
3. If \`run_readonly_sql\` returns a PostgreSQL error or unexpected 0 rows due to text spelling/filtering, inspect the schema/error or run an exploratory query (e.g., checking DISTINCT values or ILIKE) and call \`run_readonly_sql\` again with a corrected query.
4. Only skip calling \`run_readonly_sql\` if the question is purely conceptual policy/definition/methodology guidance already completely answered in the Retrieved Knowledge Context.
5. In your final response:
   - Be concise, well-structured in Markdown, and helpful for a school counselor/administrator.
   - Cite live database facts as [SQL] and knowledge chunks as [S1], [S2], etc.
   - Format any student mentioned alongside a student_number as a clickable link: [Full Name](/students/<student_number>).
   - The UI previews at most 25 rows per query. Summarize key findings and top items. Never claim the full list is visible or equate a capped rowCount with the total. Use total_matches or a separate count for totals.`;

  const userTurnContent = [
    `Counselor Question: ${message}`,
    pageContext ? `Active Page Context: ${JSON.stringify(pageContext)}` : '',
    ragContext?.trim() ? `Retrieved District Knowledge:\n${ragContext.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const recentHistory = formatHistoryTurns(history, 6);
  const executedQueries: AgenticSqlToolOutput[] = [];
  let toolCallsUsed = 0;

  if (provider === 'openai') {
    const { apiKey, model, baseUrl } = getOpenAiConfig();

    type OpenAiMessage =
      | { role: 'system' | 'user' | 'assistant'; content: string | null }
      | {
          role: 'assistant';
          content: string | null;
          tool_calls: Array<{
            id: string;
            type: 'function';
            function: { name: string; arguments: string };
          }>;
        }
      | { role: 'tool'; tool_call_id: string; content: string };

    const messages: OpenAiMessage[] = [
      { role: 'system', content: systemInstruction },
      ...recentHistory,
      { role: 'user', content: userTurnContent },
    ];

    for (let step = 0; step <= maxToolCalls; step++) {
      const allowTools = toolCallsUsed < maxToolCalls;
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        signal: AbortSignal.timeout(25_000),
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          ...chatOptions(model, 0.1),
          messages,
          ...(allowTools
            ? {
                tools: [RUN_READONLY_SQL_OPENAI_TOOL],
                tool_choice: params.requireSql && toolCallsUsed === 0 ? 'required' : 'auto',
              }
            : {}),
        }),
      });

      if (!res.ok) {
        throw new Error(await extractHttpErrorDetail(res, 'OpenAI'));
      }

      const data = (await res.json()) as {
        choices?: Array<{
          message?: {
            role?: string;
            content?: string | null;
            tool_calls?: Array<{
              id: string;
              type: 'function';
              function: { name: string; arguments: string };
            }>;
          };
        }>;
      };

      const assistantMsg = data.choices?.[0]?.message;
      if (!assistantMsg) return null;

      const toolCalls = assistantMsg.tool_calls ?? [];
      if (toolCalls.length > 0 && toolCallsUsed < maxToolCalls) {
        messages.push({
          role: 'assistant',
          content: assistantMsg.content ?? null,
          tool_calls: toolCalls,
        });

        for (const tc of toolCalls) {
          if (tc.function?.name !== 'run_readonly_sql') {
            messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              content: JSON.stringify({
                status: 'rejected',
                errorMessage: `Unknown tool "${tc.function?.name ?? 'unknown'}". Only run_readonly_sql is supported.`,
              }),
            });
            continue;
          }

          if (toolCallsUsed >= maxToolCalls) {
            messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              content: JSON.stringify({
                status: 'rejected',
                errorMessage: `Maximum ${maxToolCalls} SQL tool calls per turn reached; synthesize your answer from previous results.`,
              }),
            });
            continue;
          }

          const parsedArgs = parseSqlToolArgs(tc.function.arguments);
          if (!parsedArgs) {
            toolCallsUsed += 1;
            messages.push({
              role: 'tool',
              tool_call_id: tc.id,
              content: JSON.stringify({
                status: 'error',
                errorMessage:
                  'Invalid tool arguments: must supply non-empty "sql", "interpretedQuestion", and "appliedDefinitions".',
              }),
            });
            continue;
          }

          toolCallsUsed += 1;
          onStatus?.(
            toolCallsUsed > 1
              ? `Refining SQL query #${toolCallsUsed} (nlq_reader)...`
              : 'Running custom read-only SQL (nlq_reader)...',
          );

          const out = await executeSqlTool(parsedArgs);
          executedQueries.push(out);
          messages.push({
            role: 'tool',
            tool_call_id: tc.id,
            content: formatCompactToolResponse(out),
          });
        }

        continue;
      }

      const finalText = assistantMsg.content?.trim();
      if (finalText) {
        return {
          text: finalText,
          provider: 'openai',
          model,
          executedQueries,
        };
      }
    }

    // Final synthesis pass without tools if loop exhausted tool budget
    onStatus?.('Synthesizing answer...');
    const finalRes = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.timeout(20_000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        ...chatOptions(model, 0.1),
        messages,
      }),
    });
    if (!finalRes.ok) {
      throw new Error(await extractHttpErrorDetail(finalRes, 'OpenAI'));
    }
    const finalData = (await finalRes.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    const finalText = finalData.choices?.[0]?.message?.content?.trim();
    if (!finalText) return null;
    return {
      text: finalText,
      provider: 'openai',
      model,
      executedQueries,
    };
  }

  if (provider === 'gemini') {
    const { apiKey, model } = getGeminiConfig();

    type GeminiPart =
      | { text: string }
      | { functionCall: { name: string; args?: Record<string, unknown> } }
      | { functionResponse: { name: string; response: Record<string, unknown> } };

    const contents: Array<{ role: 'user' | 'model'; parts: GeminiPart[] }> = [
      ...recentHistory.map((h) => ({
        role: (h.role === 'assistant' ? 'model' : 'user') as 'user' | 'model',
        parts: [{ text: h.content }],
      })),
      { role: 'user', parts: [{ text: userTurnContent }] },
    ];

    for (let step = 0; step <= maxToolCalls; step++) {
      const allowTools = toolCallsUsed < maxToolCalls;
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          signal: AbortSignal.timeout(25_000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemInstruction }] },
            contents,
            ...(allowTools
              ? {
                  tools: [
                    {
                      functionDeclarations: [RUN_READONLY_SQL_GEMINI_DECLARATION],
                    },
                  ],
                  ...(params.requireSql && toolCallsUsed === 0
                    ? { toolConfig: { functionCallingConfig: { mode: 'ANY' } } }
                    : {}),
                }
              : {}),
            generationConfig: { temperature: 0.1 },
          }),
        },
      );

      if (!res.ok) {
        throw new Error(await extractHttpErrorDetail(res, 'Gemini'));
      }

      const data = (await res.json()) as {
        candidates?: Array<{
          content?: {
            parts?: GeminiPart[];
          };
        }>;
      };

      const candParts = data.candidates?.[0]?.content?.parts ?? [];
      if (candParts.length === 0) return null;

      const fnCalls = candParts.filter(
        (p): p is { functionCall: { name: string; args?: Record<string, unknown> } } =>
          'functionCall' in p && Boolean(p.functionCall),
      );

      if (fnCalls.length > 0 && toolCallsUsed < maxToolCalls) {
        contents.push({ role: 'model', parts: candParts });
        const responseParts: GeminiPart[] = [];

        for (const p of fnCalls) {
          const fc = p.functionCall;
          if (fc.name !== 'run_readonly_sql') {
            responseParts.push({
              functionResponse: {
                name: fc.name,
                response: {
                  status: 'rejected',
                  errorMessage: `Unknown tool "${fc.name}". Only run_readonly_sql is supported.`,
                },
              },
            });
            continue;
          }

          if (toolCallsUsed >= maxToolCalls) {
            responseParts.push({
              functionResponse: {
                name: fc.name,
                response: {
                  status: 'rejected',
                  errorMessage: `Maximum ${maxToolCalls} SQL tool calls per turn reached.`,
                },
              },
            });
            continue;
          }

          const parsedArgs = parseSqlToolArgs(fc.args);
          if (!parsedArgs) {
            toolCallsUsed += 1;
            responseParts.push({
              functionResponse: {
                name: fc.name,
                response: {
                  status: 'error',
                  errorMessage: 'Invalid arguments for run_readonly_sql.',
                },
              },
            });
            continue;
          }

          toolCallsUsed += 1;
          onStatus?.(
            toolCallsUsed > 1
              ? `Refining SQL query #${toolCallsUsed} (nlq_reader)...`
              : 'Running custom read-only SQL (nlq_reader)...',
          );

          const out = await executeSqlTool(parsedArgs);
          executedQueries.push(out);
          responseParts.push({
            functionResponse: {
              name: fc.name,
              response: JSON.parse(formatCompactToolResponse(out)) as Record<string, unknown>,
            },
          });
        }

        contents.push({ role: 'user', parts: responseParts });
        continue;
      }

      const finalText = candParts
        .filter((p): p is { text: string } => 'text' in p && typeof p.text === 'string')
        .map((p) => p.text)
        .join('')
        .trim();

      if (finalText) {
        return {
          text: finalText,
          provider: 'gemini',
          model,
          executedQueries,
        };
      }
    }

    onStatus?.('Synthesizing answer...');
    const finalRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        signal: AbortSignal.timeout(20_000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents,
          generationConfig: { temperature: 0.1 },
        }),
      },
    );
    if (!finalRes.ok) {
      throw new Error(await extractHttpErrorDetail(finalRes, 'Gemini'));
    }
    const finalData = (await finalRes.json()) as {
      candidates?: Array<{ content?: { parts?: GeminiPart[] } }>;
    };
    const finalText = (finalData.candidates?.[0]?.content?.parts ?? [])
      .filter((p): p is { text: string } => 'text' in p && typeof p.text === 'string')
      .map((p) => p.text)
      .join('')
      .trim();

    if (!finalText) return null;
    return {
      text: finalText,
      provider: 'gemini',
      model,
      executedQueries,
    };
  }

  return null;
}

export async function synthesizeNarrativeWithExternalLlm(
  systemPrompt: string,
  userPrompt: string,
  history?: Array<{ role: 'user' | 'assistant'; content: string }>,
): Promise<{ text: string; provider: 'openai' | 'gemini' } | null> {
  const provider = getConfiguredLlmProvider();
  if (!provider) return null;

  const recentHistory = (history ?? [])
    .slice(-4)
    .filter((h) => h.content.trim().length > 0)
    .map((h) => ({
      role: h.role,
      content: h.content.slice(0, 1200),
    }));

  if (provider === 'openai') {
    const { apiKey, model, baseUrl } = getOpenAiConfig();
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.timeout(20_000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        ...chatOptions(model, 0.2),
        messages: [
          { role: 'system', content: systemPrompt },
          ...recentHistory,
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(await extractHttpErrorDetail(res, 'OpenAI'));
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = data.choices?.[0]?.message?.content?.trim();
    return text ? { text, provider: 'openai' } : null;
  }

  if (provider === 'gemini') {
    const { apiKey, model } = getGeminiConfig();
    const historyBlock =
      recentHistory.length > 0
        ? `Recent Conversation:\n${recentHistory
            .map((h) => `${h.role === 'user' ? 'Counselor' : 'Assistant'}: ${h.content}`)
            .join('\n')}\n\n`
        : '';
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        signal: AbortSignal.timeout(20_000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            { parts: [{ text: `${systemPrompt}\n\n${historyBlock}${userPrompt}` }] },
          ],
          generationConfig: { temperature: 0.2 },
        }),
      },
    );
    if (!res.ok) {
      throw new Error(await extractHttpErrorDetail(res, 'Gemini'));
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    return text ? { text, provider: 'gemini' } : null;
  }

  return null;
}

export async function generateChatTitleWithExternalLlm(
  message: string,
): Promise<string | null> {
  const provider = getConfiguredLlmProvider();
  if (!provider) return null;

  const trimmed = message.trim().slice(0, 400);
  if (!trimmed) return null;

  const instruction =
    'Generate a concise 3-to-6 word title (<= 50 chars, plain text, no quotes or trailing punctuation) summarizing this K-12 counselor question:';

  try {
    if (provider === 'openai') {
      const { apiKey, model, baseUrl } = getOpenAiConfig();
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        signal: AbortSignal.timeout(8_000),
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          ...chatOptions(model, 0.2, 24),
          messages: [
            { role: 'system', content: instruction },
            { role: 'user', content: trimmed },
          ],
        }),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const raw = data.choices?.[0]?.message?.content?.trim();
      if (!raw) return null;
      return raw.replace(/^["'`]+|["'`.!?\s]+$/g, '').slice(0, 50) || null;
    }

    if (provider === 'gemini') {
      const { apiKey, model } = getGeminiConfig();
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          signal: AbortSignal.timeout(8_000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: `${instruction}\n\n${trimmed}` }] }],
            generationConfig: { temperature: 0.2, maxOutputTokens: 24 },
          }),
        },
      );
      if (!res.ok) return null;
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const raw = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!raw) return null;
      return raw.replace(/^["'`]+|["'`.!?\s]+$/g, '').slice(0, 50) || null;
    }
  } catch {
    return null;
  }

  return null;
}
