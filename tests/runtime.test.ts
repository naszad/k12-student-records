import 'dotenv/config';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { NextRequest } from 'next/server';
import { appPool } from '../src/db';
import { readonlyPool } from '../src/db/readonly';
import { limitQueries, readJson } from '../src/lib/api';
import { getEarlyWarningData } from '../src/lib/queries';
import { embedQueryText } from '../src/lib/rag/embedder';
import { middleware } from '../src/middleware';

after(async () => { await Promise.all([appPool.end(), readonlyPool.end()]); });

test('protected deployments require credentials and reject cross-site writes', async () => {
  const host = 'district.example';
  const password = 'test-only-access-password';
  const authorization = `Basic ${btoa(`counselor:${password}`)}`;
  const request = (headers: Record<string, string> = {}) =>
    middleware(new NextRequest(`https://${host}/api/assistant/chat`, {
      headers: { host, ...headers }, method: 'POST',
    }));
  const previous = process.env.APP_PASSWORD;
  try {
    delete process.env.APP_PASSWORD;
    assert.equal((await request()).status, 503);
    process.env.APP_PASSWORD = password;
    assert.equal((await request()).status, 401);
    assert.equal((await request({ authorization: 'Basic invalid' })).status, 401);
    assert.equal((await request({ authorization, origin: 'https://elsewhere.example' })).status, 403);
    assert.equal((await request({ authorization, 'content-length': '17000' })).status, 413);
    const accepted = await request({ authorization, origin: `https://${host}` });
    assert.equal(accepted.status, 200);
    assert.match(accepted.headers.get('cache-control') ?? '', /no-store/);
  } finally {
    if (previous === undefined) delete process.env.APP_PASSWORD;
    else process.env.APP_PASSWORD = previous;
  }
});

test('JSON is bounded independently of Content-Length and invalid input fails clearly', async () => {
  const post = (body: string) => new Request('http://localhost', {
    method: 'POST', body, headers: { 'content-type': 'application/json' },
  });
  await assert.rejects(readJson(post('{')), { status: 400 });
  await assert.rejects(readJson(post(JSON.stringify('x'.repeat(17000)))), { status: 413 });
  assert.deepEqual(await readJson(post('{"gradeLevel":0}')), { gradeLevel: 0 });
});

test('query limits expire after one minute', () => {
  for (let i = 0; i < 30; i++) assert.equal(limitQueries(0), undefined);
  assert.equal(limitQueries(1)?.status, 429);
  assert.equal(limitQueries(60000), undefined);
});

test('the chat writer cannot read school records or audit history', async () => {
  const { rows } = await appPool.query(`SELECT current_user AS role,
    has_table_privilege('student_profiles', 'SELECT') AS records,
    has_table_privilege('nl_query_logs', 'SELECT') AS history,
    has_table_privilege('nl_query_logs', 'INSERT') AS audit,
    has_table_privilege('assistant_messages', 'INSERT') AS chat`);
  assert.deepEqual(rows[0], { role: 'k12_app', records: false, history: false, audit: true, chat: true });
});

test('all flagged students are searchable, including those beyond the old 250-row cap', async () => {
  const { rows, counts } = await getEarlyWarningData({ mode: 'ml' });
  assert.ok(counts.mlFlagged > 250);
  assert.equal(rows.length, counts.mlFlagged);
  assert.equal(new Set(rows.map((r) => r.studentId)).size, rows.length);
});

test('Node reproduces each stored Python document embedding within export precision', async () => {
  const { rows } = await readonlyPool.query('SELECT doc_id, title, content, embedding::text FROM rag_documents');
  assert.ok(rows.length > 0);
  for (const row of rows) {
    const projected = embedQueryText(`${row.title}\n${row.content}`);
    assert.ok(projected);
    const stored: number[] = JSON.parse(row.embedding);
    assert.equal(stored.length, projected.length);
    assert.ok(stored.every((n, i) => Math.abs(n - projected[i]) < 0.00001), row.doc_id);
  }
});
