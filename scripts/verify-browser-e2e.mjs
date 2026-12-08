import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

function waitForPort(host, port, timeoutMs = 45000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = new net.Socket();
      socket.setTimeout(1000);
      socket.once('connect', () => {
        socket.destroy();
        resolve();
      });
      const retry = () => {
        socket.destroy();
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Timed out waiting for ${host}:${port}`));
        } else {
          setTimeout(attempt, 350);
        }
      };
      socket.once('timeout', retry);
      socket.once('error', retry);
      socket.connect(port, host);
    };
    attempt();
  });
}

function startProc(label, cmd, args, cwd, env = {}) {
  const proc = spawn(cmd, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: 'pipe',
    shell: process.platform === 'win32',
  });
  proc.stderr?.on('data', (d) => {
    const line = d.toString().trim();
    if (line) console.error(`[${label}] ${line}`);
  });
  return proc;
}

const children = [];

try {
  execSync('node scripts/dev-infra.mjs up', { cwd: ROOT_DIR, stdio: 'inherit' });
  execSync('npm run prisma:migrate:deploy --workspace=@sakurapay/api', {
    cwd: ROOT_DIR,
    stdio: 'inherit',
  });
  execSync('npm run prisma:seed --workspace=@sakurapay/api', {
    cwd: ROOT_DIR,
    stdio: 'inherit',
  });

  console.log('[browser-e2e] Starting API (4000), Merchant Web (3000), Admin Web (3002)...');
  children.push(
    startProc('api', 'node', ['--env-file-if-exists=../../.env', 'dist/main.js'], path.join(ROOT_DIR, 'apps/api')),
    startProc('merchant-web', 'npx', ['next', 'start', '-p', '3000'], path.join(ROOT_DIR, 'apps/merchant-web')),
    startProc('admin-web', 'npx', ['next', 'start', '-p', '3002'], path.join(ROOT_DIR, 'apps/admin-web')),
  );

  await Promise.all([
    waitForPort('127.0.0.1', 4000),
    waitForPort('127.0.0.1', 3000),
    waitForPort('127.0.0.1', 3002),
  ]);

  console.log('[browser-e2e] All services listening. Running Playwright tests...');
  execSync('npx playwright test', { cwd: ROOT_DIR, stdio: 'inherit' });
} finally {
  for (const child of children) {
    try {
      if (process.platform === 'win32' && child.pid) {
        execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: 'ignore' });
      } else {
        child.kill('SIGTERM');
      }
    } catch {}
  }
  try {
    execSync('node scripts/dev-infra.mjs down', { cwd: ROOT_DIR, stdio: 'inherit' });
  } catch {}
}
