import 'dotenv/config';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { adminPool } from '../src/db';
import { readonlyPool } from '../src/db/readonly';
import { runAssistantTurn } from '../src/lib/rag/orchestrator';
import { runNaturalLanguageQuery } from '../src/lib/nlq/executor';
import {
  generateChatTitleWithExternalLlm,
  synthesizeNarrativeWithExternalLlm,
  translateWithExternalLlm,
} from '../src/lib/nlq/llm-translator';

// Exercise the real orchestration, SQL guard and seeded test database without
// calling a paid provider. Node's test runner isolates this file in a process.
process.env.LLM_PROVIDER = 'openai';
process.env.OPENAI_API_KEY = 'test-only';
process.env.OPENAI_BASE_URL = 'https://openai.invalid/v1';
process.env.OPENAI_MODEL = 'gpt-6-luna';
after(async () => { await Promise.all([adminPool.end(), readonlyPool.end()]); });

function completion(message: object) {
  return Response.json({ choices: [{ message }] });
}

function toolCall(id: string, sql: string) {
  const args = { sql, interpretedQuestion: 'Count students', appliedDefinitions: [] };
  return completion({
    tool_calls: [{ id, type: 'function', function: {
      name: 'run_readonly_sql', arguments: JSON.stringify(args),
    } }],
  });
}

function requestBody(init?: RequestInit) {
  const body = JSON.parse(String(init?.body));
  assert.equal(body.model, 'gpt-6-luna');
  assert.equal(body.reasoning_effort, 'none');
  assert.ok(!('temperature' in body));
  assert.ok(!('max_tokens' in body));
  return body;
}

test('the assistant repairs bad SQL, reads as nlq_reader and emits only successful results', async (t) => {
  const sql = 'SELECT current_user AS db_role, COUNT(*)::int AS students FROM student_profiles';
  let step = 0;
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const body = requestBody(init);
    const last = body.messages.at(-1);
    switch (++step) {
      case 1:
        assert.equal(body.tool_choice, 'required');
        assert.equal(body.tools[0].function.name, 'run_readonly_sql');
        return toolCall('bad', 'SELECT nonexistent_column FROM student_profiles');
      case 2:
        assert.equal(body.tool_choice, 'auto');
        assert.equal(last.tool_call_id, 'bad');
        assert.equal(JSON.parse(last.content).status, 'error');
        return toolCall('fixed', sql);
      case 3: {
        assert.equal(last.tool_call_id, 'fixed');
        const result = JSON.parse(last.content);
        assert.equal(result.status, 'success');
        assert.equal(result.rows[0].db_role, 'nlq_reader');
        assert.ok(result.rows[0].students > 0);
        return completion({ content: 'Counted students [SQL]' });
      }
      default:
        throw new Error('Unexpected provider request');
    }
  });
  const events: string[] = [];
  const result = await runAssistantTurn({
    message: 'How many students are in the district?',
    callbacks: { onSqlResult: (q) => events.push(q.sql) },
  });
  assert.equal(step, 3);
  assert.equal(result.metadata.translatorMode, 'openai-agentic');
  assert.equal(result.parts.sqlExecution?.sql, sql);
  assert.deepEqual(events, [sql]);
  assert.equal(result.parts.sqlExecutions?.length, 1);
});

test('translation, summaries and titles use compatible request settings', async (t) => {
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const body = requestBody(init);
    return completion({ content: body.response_format
      ? JSON.stringify({ sql: 'SELECT 1', interpretedQuestion: 'Test', appliedDefinitions: [] })
      : 'District enrollment' });
  });
  assert.equal((await translateWithExternalLlm('Test'))?.sql, 'SELECT 1');
  assert.equal((await synthesizeNarrativeWithExternalLlm('Summarize', 'Test'))?.text, 'District enrollment');
  assert.equal(await generateChatTitleWithExternalLlm('Test'), 'District enrollment');
});

test('unsafe NLQ prompts are rejected before contacting OpenAI', async (t) => {
  const provider = t.mock.method(globalThis, 'fetch', async () => completion({}));
  const result = await runNaturalLanguageQuery('Delete all students from the database');
  assert.equal(result.status, 'rejected');
  assert.equal(provider.mock.callCount(), 0);
});
