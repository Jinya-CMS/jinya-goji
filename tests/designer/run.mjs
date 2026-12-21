import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { writeHarnessFailure } from './reporter.mjs';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, '../..');
const baseDatabaseUrl = process.env.DATABASE_URL ?? 'postgres://jinya:jinya@localhost:5339/jinya?sslmode=disable';
const baseUrl = process.env.DESIGNER_BASE_URL ?? 'http://127.0.0.1:8090';
const reportFile = process.env.DESIGNER_REPORT_PATH ?? path.join(repoRoot, 'out/designer-report.html');
const runId = `${Date.now()}_${process.pid}`;
const runDir = path.join(testDir, '.run', runId);
const schema = `goji_designer_${runId.replaceAll(/[^a-zA-Z0-9]/g, '')}`;
let schemaCreated = false;
let appProcess;
let appLogs = '';

function runCommand(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    encoding: 'utf8',
    env: process.env,
    ...options,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`${command} exited with status ${result.status ?? 'unknown'}\n${result.stderr || result.stdout}`);
  }
  return result.stdout.trim();
}

function psql(databaseUrl, sql) {
  return runCommand('psql', [
    '--no-psqlrc',
    '--set=ON_ERROR_STOP=1',
    '--no-align',
    '--tuples-only',
    '--dbname',
    databaseUrl,
    '--command',
    sql,
  ], { env: { ...process.env, PGCONNECT_TIMEOUT: '5' } });
}

async function waitForApp() {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (appProcess.exitCode !== null) {
      throw new Error(`The Go app exited during startup.\n${appLogs.slice(-8000)}`);
    }
    try {
      const response = await fetch(`${baseUrl}/designer`, { redirect: 'manual' });
      if (response.status < 500) {
        return;
      }
    } catch {
      await delay(250);
    }
  }
  throw new Error(`The Go app did not become ready at ${baseUrl}.\n${appLogs.slice(-8000)}`);
}

async function ensurePortIsFree() {
  try {
    const response = await fetch(baseUrl, { signal: AbortSignal.timeout(1500) });
    throw new Error(`Cannot start the test app because ${baseUrl} already responds with HTTP ${response.status}. Stop the existing service and rerun.`);
  } catch (error) {
    if (error.message.startsWith('Cannot start the test app')) {
      throw error;
    }
    if (!(error.cause?.code === 'ECONNREFUSED' || error.name === 'TypeError' || error.name === 'TimeoutError')) {
      throw error;
    }
  }
}

async function provisionInstallation() {
  const mailerSettings = new FormData();
  for (const [key, value] of Object.entries({
    host: process.env.DESIGNER_MAILER_HOST ?? '127.0.0.1',
    port: process.env.DESIGNER_MAILER_PORT ?? '1625',
    username: '',
    password: '',
    encryption: '',
    from: 'designer-tests@example.test',
  })) {
    mailerSettings.append(key, value);
  }
  const mailerResponse = await fetch(`${baseUrl}/installer/mailer`, {
    method: 'POST',
    body: mailerSettings,
  });
  if (!mailerResponse.ok) {
    throw new Error(`Could not configure the local test mailer (HTTP ${mailerResponse.status}).`);
  }

  const adminSettings = new URLSearchParams({
    artistName: 'Designer Test Admin',
    email: 'designer.test@example.test',
    password: 'DesignerTestPassword_9831',
  });
  const adminResponse = await fetch(`${baseUrl}/installer/admin`, {
    method: 'POST',
    body: adminSettings,
  });
  if (!adminResponse.ok) {
    throw new Error(`Could not create the isolated test admin (HTTP ${adminResponse.status}).`);
  }
}

function provisionKnownDevice() {
  const key = randomBytes(20).toString('hex');
  const hash = createHash('sha512').update(key).digest('hex');
  psql(baseDatabaseUrl, `INSERT INTO "${schema}".known_device (user_id, device_key, user_agent, remote_address)
    SELECT id, '${hash}', 'Playwright test fixture', '127.0.0.1' FROM "${schema}".users
    WHERE email = 'designer.test@example.test'`);
  return key;
}

async function stopApp() {
  if (!appProcess || appProcess.exitCode !== null) {
    return;
  }
  const exited = new Promise((resolve) => {
    const timeout = setTimeout(() => resolve(false), 12_000);
    appProcess.once('exit', () => {
      clearTimeout(timeout);
      resolve(true);
    });
  });
  appProcess.kill('SIGTERM');
  if (!(await exited) && appProcess.exitCode === null) {
    appProcess.kill('SIGKILL');
    await new Promise((resolve) => appProcess.once('exit', resolve));
  }
}

async function main() {
  await fs.mkdir(runDir, { recursive: true });
  await fs.mkdir(path.dirname(reportFile), { recursive: true });
  await ensurePortIsFree();

  const schemaSqlName = `"${schema}"`;
  psql(baseDatabaseUrl, `CREATE SCHEMA ${schemaSqlName}`);
  schemaCreated = true;
  const schemaDatabaseUrl = baseDatabaseUrl;

  runCommand('cargo', ['build', '--release', '--locked', '--manifest-path', 'libgoji/Cargo.toml']);
  const appBinary = path.join(runDir, 'jinya-cms-goji');
  runCommand('go', ['build', '-mod=readonly', '-o', appBinary, './']);

  const appEnv = {
    ...process.env,
    DATABASE_URL: schemaDatabaseUrl,
    PGOPTIONS: `-c search_path=${schema}`,
    ENV: 'dev',
    THEME_PATH: path.join(runDir, 'themes'),
    STORAGE_PATH: path.join(runDir, 'storage'),
    CACHE_PATH: path.join(runDir, 'cache'),
  };
  for (const directory of [appEnv.THEME_PATH, appEnv.STORAGE_PATH, appEnv.CACHE_PATH]) {
    await fs.mkdir(directory, { recursive: true });
  }

  appProcess = spawn(appBinary, [], { cwd: repoRoot, env: appEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  appProcess.stdout.on('data', (data) => {
    appLogs = `${appLogs}${data}`.slice(-16_000);
  });
  appProcess.stderr.on('data', (data) => {
    appLogs = `${appLogs}${data}`.slice(-16_000);
  });
  await waitForApp();
  await provisionInstallation();
  const deviceKey = provisionKnownDevice();

  const playwrightCli = path.join(testDir, 'node_modules/@playwright/test/cli.js');
  const testResult = spawnSync('node', [playwrightCli, 'test', '--config=playwright.config.js', ...process.argv.slice(2)], {
    cwd: testDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      DESIGNER_BASE_URL: baseUrl,
      DESIGNER_DATABASE_URL: schemaDatabaseUrl,
      DESIGNER_SCHEMA: schema,
      DESIGNER_DEVICE_KEY: deviceKey,
      DESIGNER_STORAGE_PATH: appEnv.STORAGE_PATH,
      PGOPTIONS: `-c search_path=${schema}`,
      DESIGNER_STORAGE_STATE: path.join(runDir, 'authenticated-state.json'),
      DESIGNER_REPORT_PATH: reportFile,
    },
  });
  if (testResult.error) {
    throw testResult.error;
  }
  if (testResult.status !== 0) {
    process.exitCode = testResult.status ?? 1;
  }
}

try {
  await main();
} catch (error) {
  const safeMessage = error instanceof Error ? error.message : String(error);
  console.error(safeMessage);
  await writeHarnessFailure(safeMessage);
  process.exitCode = 1;
} finally {
  await stopApp();
  if (schemaCreated) {
    try {
      psql(baseDatabaseUrl, `DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Failed to drop isolated schema ${schema}: ${message}`);
      process.exitCode = 1;
    }
  }
  await fs.rm(runDir, { recursive: true, force: true });
}