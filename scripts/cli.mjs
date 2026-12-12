#!/usr/bin/env node
/**
 * Cross-platform project CLI (Windows PowerShell/cmd.exe, macOS, Linux).
 * Uses Node.js built-ins only so `make setup` / `npm run setup` works before `npm install`.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function loadEnvMap() {
  const envMap = { ...process.env };
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return envMap;
  for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    const val = line.slice(eqIdx + 1).trim();
    if (!envMap[key] && val) envMap[key] = val;
  }
  return envMap;
}

function runCommand(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    cwd: ROOT_DIR,
    stdio: 'inherit',
    shell: Boolean(opts.shell),
    env: opts.env ?? process.env,
  });
  if (res.error) {
    console.error(`Failed to run "${cmd} ${args.join(' ')}": ${res.error.message}`);
    process.exit(1);
  }
  if (typeof res.status === 'number' && res.status !== 0) {
    process.exit(res.status);
  }
  if (res.signal) {
    console.error(`Command "${cmd} ${args.join(' ')}" terminated by signal ${res.signal}`);
    process.exit(1);
  }
}

function runNpm(args) {
  runCommand('npm', args, { shell: process.platform === 'win32' });
}

function detectSystemPython() {
  const candidates =
    process.platform === 'win32'
      ? [
          ['py', ['-3']],
          ['python', []],
          ['python3', []],
        ]
      : [
          ['python3', []],
          ['python', []],
        ];

  for (const [cmd, prefix] of candidates) {
    const res = spawnSync(cmd, [...prefix, '--version'], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      stdio: 'pipe',
      shell: false,
    });
    const out = `${res.stdout ?? ''} ${res.stderr ?? ''}`.trim();
    if (res.status === 0 && /^Python 3\./i.test(out)) {
      return { cmd, prefix };
    }
  }
  console.error(
    'Python 3.12+ was not found on PATH (tried python3, python, py -3). Install Python 3 and retry.',
  );
  process.exit(1);
}

function getVenvPython() {
  return process.platform === 'win32'
    ? path.join(ROOT_DIR, '.venv', 'Scripts', 'python.exe')
    : path.join(ROOT_DIR, '.venv', 'bin', 'python');
}

function ensureEnvFile() {
  const envPath = path.join(ROOT_DIR, '.env');
  const examplePath = path.join(ROOT_DIR, '.env.example');
  if (!fs.existsSync(envPath) && fs.existsSync(examplePath)) {
    fs.copyFileSync(examplePath, envPath);
    console.log('Created .env from .env.example');
  }
}

function ensureVenvAndDeps() {
  const venvPy = getVenvPython();
  if (!fs.existsSync(venvPy)) {
    const sysPy = detectSystemPython();
    console.log(`Creating Python virtual environment via ${sysPy.cmd}...`);
    runCommand(sysPy.cmd, [...sysPy.prefix, '-m', 'venv', '.venv']);
  }
  runCommand(venvPy, ['-m', 'pip', 'install', '--upgrade', 'pip']);
  runCommand(venvPy, ['-m', 'pip', 'install', '-r', path.join('python', 'requirements.txt')]);
}

async function waitForDb() {
  const env = loadEnvMap();
  const pgUser = env.POSTGRES_USER || 'k12_admin';
  const pgDb = env.POSTGRES_DB || 'k12_records';
  console.log('Waiting for PostgreSQL 17 + pgvector to become healthy...');
  for (let i = 0; i < 30; i += 1) {
    const res = spawnSync(
      'docker',
      ['compose', 'exec', '-T', 'db', 'pg_isready', '-U', pgUser, '-d', pgDb],
      { cwd: ROOT_DIR, stdio: 'ignore', shell: false },
    );
    if (res.status === 0) {
      console.log('PostgreSQL is ready.');
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  console.error('Timed out waiting for PostgreSQL.');
  process.exit(1);
}

function runPythonScript(relPath, extraArgs = []) {
  const venvPy = getVenvPython();
  if (!fs.existsSync(venvPy)) {
    console.error(
      `Missing virtual environment at ${venvPy}. Run "make setup" or "npm run setup" first.`,
    );
    process.exit(1);
  }
  runCommand(venvPy, [relPath, ...extraArgs], {
    env: { ...process.env, PYTHONUTF8: '1' },
  });
}

async function main() {
  const [, , command = 'help', ...rest] = process.argv;

  switch (command) {
    case 'env':
      ensureEnvFile();
      break;
    case 'db-up':
      ensureEnvFile();
      runCommand('docker', ['compose', 'up', '-d', 'db']);
      break;
    case 'db-wait':
      ensureEnvFile();
      await waitForDb();
      break;
    case 'db-migrate':
      ensureEnvFile();
      runCommand(process.execPath, [path.join('scripts', 'setup-db.mjs')]);
      break;
    case 'seed':
      ensureEnvFile();
      runPythonScript(path.join('python', 'seed.py'), ['--seed', '333']);
      break;
    case 'risk':
      ensureEnvFile();
      runPythonScript(path.join('python', 'run_risk_scoring.py'));
      break;
    case 'rag-index':
      ensureEnvFile();
      runPythonScript(path.join('python', 'build_rag_index.py'));
      break;
    case 'eval':
      ensureEnvFile();
      runPythonScript(path.join('python', 'evaluate_risk_model.py'));
      break;
    case 'setup':
      ensureEnvFile();
      runNpm(['ci']);
      ensureVenvAndDeps();
      runCommand('docker', ['compose', 'up', '-d', 'db']);
      await waitForDb();
      runCommand(process.execPath, [path.join('scripts', 'setup-db.mjs')]);
      runPythonScript(path.join('python', 'seed.py'), ['--seed', '333']);
      runPythonScript(path.join('python', 'run_risk_scoring.py'));
      runPythonScript(path.join('python', 'build_rag_index.py'));
      break;
    case 'reset':
      ensureEnvFile();
      if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(loadEnvMap().DATABASE_URL).hostname)) {
        throw new Error('Reset is restricted to a local demo database.');
      }
      runCommand('docker', ['compose', 'up', '-d', 'db']);
      await waitForDb();
      runCommand(process.execPath, [path.join('scripts', 'setup-db.mjs')]);
      runPythonScript(path.join('python', 'seed.py'), ['--reset', '--seed', '333']);
      runPythonScript(path.join('python', 'run_risk_scoring.py'));
      runPythonScript(path.join('python', 'build_rag_index.py'));
      break;
    case 'verify':
      ensureEnvFile();
      runPythonScript(path.join('python', 'verify_all.py'), rest);
      break;
    case 'verify-db':
      ensureEnvFile();
      runPythonScript(path.join('python', 'verify_all.py'), ['--skip-http', ...rest]);
      break;
    case 'capture-sql':
      ensureEnvFile();
      runPythonScript(path.join('python', 'capture_sql_evidence.py'));
      break;
    case 'build':
      ensureEnvFile();
      runNpm(['run', 'build']);
      break;
    case 'dev':
      ensureEnvFile();
      runNpm(['run', 'dev']);
      break;
    default:
      console.error(`Unknown cli command: ${command}`);
      process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
