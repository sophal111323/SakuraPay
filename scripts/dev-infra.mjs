import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const LOCAL_DIR = path.join(ROOT_DIR, '.local');
const PG_DATA_DIR = path.join(LOCAL_DIR, 'pgdata');
const PG_LOG_FILE = path.join(LOCAL_DIR, 'postgres.log');
const REDIS_PID_FILE = path.join(LOCAL_DIR, 'redis.pid');

const PG_BIN_CANDIDATES = [
  process.env.PG_BIN_DIR,
  'C:\\Users\\ADMIN\\AppData\\Local\\Programs\\pgsql\\bin',
  'C:\\Program Files\\PostgreSQL\\16\\bin',
].filter(Boolean);

function findPgBin(exeName) {
  for (const dir of PG_BIN_CANDIDATES) {
    const full = path.join(dir, exeName);
    if (existsSync(full)) return full;
  }
  return exeName;
}

function checkPortOpen(host, port, timeoutMs = 1000) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const done = (result) => {
      if (!settled) {
        settled = true;
        socket.destroy();
        resolve(result);
      }
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
    socket.connect(port, host);
  });
}

export async function ensurePostgresUp({ port = 5433 } = {}) {
  mkdirSync(LOCAL_DIR, { recursive: true });
  const initdb = findPgBin('initdb.exe');
  const pgCtl = findPgBin('pg_ctl.exe');
  const psql = findPgBin('psql.exe');

  if (!existsSync(path.join(PG_DATA_DIR, 'PG_VERSION'))) {
    console.log(`[infra] Initializing local PostgreSQL cluster at ${PG_DATA_DIR}...`);
    execFileSync(
      initdb,
      ['-D', PG_DATA_DIR, '-U', 'sakurapay', '-A', 'trust', '-E', 'UTF8', '--no-locale'],
      { stdio: 'inherit' },
    );
  }

  const isRunning = await checkPortOpen('127.0.0.1', port);
  if (!isRunning) {
    console.log(`[infra] Starting PostgreSQL on 127.0.0.1:${port}...`);
    execFileSync(
      pgCtl,
      ['-D', PG_DATA_DIR, '-l', PG_LOG_FILE, '-o', `-p ${port} -h 127.0.0.1`, 'start'],
      { stdio: 'inherit' },
    );
  }

  for (const dbName of ['sakurapay_dev', 'sakurapay_test']) {
    const existsOut = execFileSync(
      psql,
      [
        '-h',
        '127.0.0.1',
        '-p',
        String(port),
        '-U',
        'sakurapay',
        '-d',
        'postgres',
        '-tAc',
        `SELECT 1 FROM pg_database WHERE datname='${dbName}'`,
      ],
      { encoding: 'utf8' },
    ).trim();

    if (existsOut !== '1') {
      console.log(`[infra] Creating database ${dbName}...`);
      execFileSync(
        psql,
        [
          '-h',
          '127.0.0.1',
          '-p',
          String(port),
          '-U',
          'sakurapay',
          '-d',
          'postgres',
          '-c',
          `CREATE DATABASE ${dbName};`,
        ],
        { stdio: 'inherit' },
      );
    }
  }
}

export async function stopPostgres() {
  const pgCtl = findPgBin('pg_ctl.exe');
  if (existsSync(path.join(PG_DATA_DIR, 'postmaster.pid'))) {
    console.log('[infra] Stopping local PostgreSQL cluster...');
    execFileSync(pgCtl, ['-D', PG_DATA_DIR, 'stop', '-m', 'fast'], {
      stdio: 'inherit',
    });
  }
}

async function main() {
  const cmd = process.argv[2] ?? 'status';
  if (cmd === 'up') {
    await ensurePostgresUp({ port: 5433 });
    const redisOpen = await checkPortOpen('127.0.0.1', 6379);
    if (!redisOpen) {
      console.log('[infra] Starting local Redis server on 127.0.0.1:6379...');
      const { openSync } = await import('node:fs');
      const redisLogFd = openSync(path.join(LOCAL_DIR, 'redis.log'), 'a');
      const child = spawn(
        process.execPath,
        [
          '-e',
          `
          const { RedisMemoryServer } = require('redis-memory-server');
          const path = require('node:path');
          (async () => {
            const server = new RedisMemoryServer({
              instance: { port: 6379, ip: '127.0.0.1' },
              binary: { downloadDir: path.join(${JSON.stringify(LOCAL_DIR)}, 'redis-bin') },
            });
            await server.start();
            console.log('Redis server listening on 127.0.0.1:6379');
            process.on('SIGTERM', async () => { await server.stop(); process.exit(0); });
            setInterval(() => {}, 60000);
          })().catch((err) => { console.error(err); process.exit(1); });
          `,
        ],
        { detached: true, stdio: ['ignore', redisLogFd, redisLogFd], cwd: ROOT_DIR },
      );
      child.unref();
      writeFileSync(REDIS_PID_FILE, String(child.pid), 'utf8');
      let ready = false;
      for (let i = 0; i < 120; i++) {
        if (await checkPortOpen('127.0.0.1', 6379)) {
          ready = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 500));
      }
      if (!ready) {
        const logTail = existsSync(path.join(LOCAL_DIR, 'redis.log'))
          ? readFileSync(path.join(LOCAL_DIR, 'redis.log'), 'utf8')
          : 'no log';
        throw new Error(`Redis failed to bind 127.0.0.1:6379:\n${logTail}`);
      }
    }
    console.log('[infra] Postgres (5433) and Redis (6379) ready.');
  } else if (cmd === 'down') {
    if (existsSync(REDIS_PID_FILE)) {
      const pid = Number(readFileSync(REDIS_PID_FILE, 'utf8').trim());
      try {
        process.kill(pid);
      } catch {}
      rmSync(REDIS_PID_FILE, { force: true });
    }
    await stopPostgres();
  } else {
    const pgUp = await checkPortOpen('127.0.0.1', 5433);
    const redisUp = await checkPortOpen('127.0.0.1', 6379);
    console.log(
      JSON.stringify({ postgres5433: pgUp ? 'up' : 'down', redis6379: redisUp ? 'up' : 'down' }, null, 2),
    );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
