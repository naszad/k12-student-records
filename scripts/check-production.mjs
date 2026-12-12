import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

// Start a separate built server with ephemeral credentials and no admin URL.
const password = randomBytes(32).toString('hex');
const authorization = `Basic ${Buffer.from(`counselor:${password}`).toString('base64')}`;
const base = 'http://127.0.0.1:3531';
const proc = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', '3531'], {
  env: {
    ...process.env, NODE_ENV: 'production', K12_LOCAL_DEMO: '0', APP_PASSWORD: password,
    DATABASE_URL: '', LLM_PROVIDER: 'local',
  },
  stdio: 'inherit',
  windowsHide: true,
});

async function check(path, status, options = {}) {
  const res = await fetch(base + path, { ...options, signal: AbortSignal.timeout(10000) });
  assert.equal(res.status, status, path);
  return res;
}

try {
  for (let i = 0; i < 60; i++) {
    if (proc.exitCode !== null) throw new Error('Production server failed to start');
    try {
      await check('/api/health', 401);
      break;
    } catch (error) {
      if (error.cause?.code !== 'ECONNREFUSED' || i === 59) throw error;
      await delay(250);
    }
  }
  await check('/', 401);
  await check('/api/assistant/chats', 401);
  const headers = { authorization, 'content-type': 'application/json' };
  const health = await check('/api/health', 200, { headers });
  assert.equal((await health.json()).ok, true);
  assert.equal(health.headers.get('x-frame-options'), 'DENY');
  await check('/api/early-warning?gradeLevel=13', 400, { headers });
  await check('/api/assistant/chat', 403, {
    method: 'POST', headers: { ...headers, origin: 'https://elsewhere.example' }, body: '{}',
  });
  const res = await check('/api/nlq', 200, {
    method: 'POST', headers, body: JSON.stringify({ question: 'SELECT COUNT(*) AS total FROM student_profiles' }),
  });
  const answer = await res.json();
  assert.equal(answer.status, 'success');
  assert.equal(answer.dbRole, 'nlq_reader');
  assert.equal(Number(answer.rows[0].total), 1500);
  console.log('Protected production server checks passed.');
} finally {
  if (proc.exitCode === null) {
    const closed = once(proc, 'exit');
    proc.kill();
    await closed;
  }
}
