#!/usr/bin/env node
/**
 * uw-pack-mes 沙箱一体化网关（零依赖，监听 3000）
 *
 * 路由：
 *   /healthz                        → 网关直接 200 {"ok":true}（不依赖 DB，平台探活/探针用）
 *   /integrations/*                 → hub-adapter（own 实体读写游标）
 *   /api/hub/*                      → hub-adapter（验票、profile、role-report、本地角色管理）
 *   /hub-console                    → hub-adapter 身份会话/本地角色管理页
 *   /api/v1/*                       → MES Nest API（启动时先 migrate deploy，空库自动 seed，再拉起）
 *   其他                            → MES 前端 dist（/h5* → h5.html，其余 → pc.html + 静态资源）
 *
 * 进程：
 *   - hub-adapter 启动即拉起（PORT 用 HUB_ADAPTER_PORT=3101，避免抢占 3000）
 *   - MES API 由网关引导：等 MySQL 可迁移 → prisma migrate deploy → 空库 seed → 拉起 API（3102）
 *   - 本地联调可设 MES_EXTERNAL_API=true，网关只反代已有 MES API，不跑迁移/seed/子进程
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import dns from 'node:dns/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const API_DIR = path.join(ROOT, 'apps/api');
const DIST_DIR = path.join(ROOT, 'apps/web/dist');

const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT || 3000);
const ADAPTER_PORT = Number(process.env.HUB_ADAPTER_PORT || 3101);
const API_PORT = Number(process.env.MES_API_PORT || 3102);
const EXTERNAL_API = process.env.MES_EXTERNAL_API === 'true';
const LOG_PREFIX = '[mes-sandbox]';
const log = (...args) => console.log(LOG_PREFIX, ...args);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

let shutdown = false;
/** @type {import('node:child_process').ChildProcess | null} */
let adapterChild = null;
/** @type {import('node:child_process').ChildProcess | null} */
let apiChild = null;
/** @type {import('node:child_process').ChildProcess | null} */
let mariadbChild = null;
let mysqlClientBin = null;

// 运行期诊断（/__diag，只暴露引导阶段与最近子进程日志，不含任何环境变量/凭证）
const diagLines = [];
const bootstrapState = {
  stage: 'init',
  attempts: 0,
  lastError: '',
  seeded: null,
  businessCleanup: 'pending',
  apiStarts: 0,
  apiPid: null,
  updatedAt: new Date().toISOString(),
};
function record(line) {
  const text = String(line ?? '').replace(/\s+$/, '');
  if (!text) return;
  diagLines.push(`${new Date().toISOString()} ${text}`);
  if (diagLines.length > 120) diagLines.splice(0, diagLines.length - 120);
}
function setStage(stage, extra = {}) {
  Object.assign(bootstrapState, { stage, ...extra, updatedAt: new Date().toISOString() });
}

function pipeLines(stream, onLine) {
  if (!stream) return;
  let buf = '';
  stream.on('data', (chunk) => {
    buf += chunk.toString();
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + 1);
      record(line);
      onLine(line);
    }
  });
  stream.on('end', () => {
    if (buf.trim()) {
      record(buf);
      onLine(buf);
    }
  });
}

function spawnAdapter() {
  adapterChild = spawn(process.execPath, [path.join(ROOT, 'apps/hub-adapter/server.mjs')], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(ADAPTER_PORT),
      HUB_ADAPTER_PORT: String(ADAPTER_PORT),
    },
    stdio: 'inherit',
  });
  adapterChild.on('exit', (code, signal) => {
    if (!shutdown) log(`hub-adapter 退出 code=${code} signal=${signal}`);
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function runCommand(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    let errText = '';
    const child = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
    pipeLines(child.stdout, (line) => console.log(LOG_PREFIX, line));
    pipeLines(child.stderr, (line) => {
      errText = `${errText}\n${line}`.trim().slice(-2000);
      console.error(LOG_PREFIX, line);
    });
    child.on('error', (err) => resolve({ code: -1, error: err.message }));
    child.on('close', (code) => resolve({ code: code ?? -1, error: errText || undefined }));
  });
}

function spawnApi() {
  if (shutdown) return;
  bootstrapState.apiStarts += 1;
  setStage('api-spawn');
  apiChild = spawn(process.execPath, [path.join(API_DIR, 'dist/main.js')], {
    cwd: API_DIR,
    env: {
      ...process.env,
      PORT: String(API_PORT),
      AUTH_MODE: process.env.AUTH_MODE || 'mock',
      COOKIE_SECURE: process.env.COOKIE_SECURE || 'false',
      STORAGE_DIR: process.env.STORAGE_DIR || path.join(ROOT, 'data/storage'),
      // 默认跟随系统实时北京时间；不注入固定演示时钟，仅显式传入 APP_FAKE_NOW 时生效（自动化测试用）
      ...(process.env.APP_FAKE_NOW?.trim() ? { APP_FAKE_NOW: process.env.APP_FAKE_NOW.trim() } : {}),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  bootstrapState.apiPid = apiChild.pid ?? null;
  pipeLines(apiChild.stdout, (line) => console.log('[mes-api]', line));
  pipeLines(apiChild.stderr, (line) => console.error('[mes-api]', line));
  apiChild.on('error', (err) => setStage('api-spawn-error', { lastError: err.message }));
  apiChild.on('exit', (code, signal) => {
    apiChild = null;
    bootstrapState.apiPid = null;
    if (!shutdown) {
      setStage('api-exited', { lastError: `api exit code=${code} signal=${signal}` });
      log(`MES API 退出 code=${code} signal=${signal}，3 秒后重启`);
      setTimeout(spawnApi, 3000);
    }
  });
}

async function probeTcp(host, port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (value) => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(2500, () => done('timeout'));
    socket.once('connect', () => done('ok'));
    socket.once('error', (err) => done(err?.code || err?.message || 'error'));
  });
}

async function inspectDatabaseTargets() {
  let parsed;
  try {
    parsed = new URL(process.env.DATABASE_URL || '');
  } catch {
    return { error: 'DATABASE_URL 未配置或格式非法', candidates: [] };
  }
  const port = Number(parsed.port || 3306);
  const systemId = (process.env.HUB_SYSTEM_ID || 'uw-pack-mes').trim();
  const hosts = [...new Set([parsed.hostname, `${systemId}-mysql`, 'mysql', '127.0.0.1'].filter(Boolean))];
  const candidates = [];
  for (const host of hosts) {
    let lookup;
    try {
      lookup = await dns.lookup(host, { all: true });
    } catch (err) {
      lookup = { error: err?.code || err?.message || 'lookup failed' };
    }
    const tcp = Array.isArray(lookup) ? await probeTcp(host, port) : null;
    candidates.push({ host, port, lookup, tcp });
  }
  const reachable = candidates.find((c) => c.tcp === 'ok');
  return { currentHost: parsed.hostname, candidates, reachableHost: reachable?.host ?? null };
}

function firstExisting(paths) {
  return paths.find((p) => {
    try {
      return fs.existsSync(p);
    } catch {
      return false;
    }
  });
}

async function startEmbeddedMariaDb() {
  const dataDir = process.env.MYSQL_DATA_DIR || path.join(ROOT, 'data/mysql');
  const runDir = path.join(ROOT, 'data/mysql-run');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(runDir, { recursive: true });
  const socketPath = path.join(runDir, 'mariadb.sock');
  const pidPath = path.join(runDir, 'mariadb.pid');
  const installDb = firstExisting(['/usr/bin/mariadb-install-db', '/usr/bin/mysql_install_db']);
  const serverBin = firstExisting(['/usr/sbin/mariadbd', '/usr/sbin/mysqld', '/usr/bin/mariadbd']);
  const clientBin = firstExisting(['/usr/bin/mariadb', '/usr/bin/mysql']);
  if (!serverBin || !clientBin) {
    throw new Error(`镜像内未找到 MariaDB 可执行文件（server=${serverBin || '缺失'} client=${clientBin || '缺失'}）`);
  }
  mysqlClientBin = clientBin;
  const initialized = fs.existsSync(path.join(dataDir, 'mysql'));
  if (!initialized) {
    setStage('embedded-db-init');
    if (!installDb) throw new Error('镜像内未找到 mariadb-install-db');
    const init = await runCommand(
      installDb,
      ['--user=root', '--basedir=/usr', `--datadir=${dataDir}`, '--auth-root-authentication-method=normal'],
      { cwd: ROOT, env: process.env },
    );
    if (init.code !== 0) throw new Error(`mariadb-install-db 失败：${(init.error || `code=${init.code}`).slice(-800)}`);
  }
  setStage('embedded-db-start');
  const serverArgs = [
    '--no-defaults',
    '--user=root',
    '--basedir=/usr',
    `--datadir=${dataDir}`,
    `--socket=${socketPath}`,
    `--pid-file=${pidPath}`,
    '--port=3306',
    '--bind-address=127.0.0.1',
    '--skip-grant-tables',
    '--skip-networking=0',
    '--character-set-server=utf8mb4',
    '--collation-server=utf8mb4_unicode_ci',
    '--default-time-zone=+08:00',
    '--innodb-use-native-aio=0',
    '--innodb-buffer-pool-size=64M',
    '--performance-schema=OFF',
    '--max-connections=50',
  ];
  mariadbChild = spawn(serverBin, serverArgs, { cwd: ROOT, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
  bootstrapState.mariadbPid = mariadbChild.pid ?? null;
  pipeLines(mariadbChild.stdout, (line) => console.log('[mariadb]', line));
  pipeLines(mariadbChild.stderr, (line) => console.error('[mariadb]', line));
  mariadbChild.on('error', (err) => record(`mariadb spawn error: ${err.message}`));
  mariadbChild.on('exit', (code, signal) => {
    mariadbChild = null;
    bootstrapState.mariadbPid = null;
    if (!shutdown) record(`mariadb exited code=${code} signal=${signal}`);
  });
  let listening = false;
  for (let i = 1; i <= 60 && !shutdown; i += 1) {
    if ((await probeTcp('127.0.0.1', 3306)) === 'ok') {
      listening = true;
      break;
    }
    await sleep(1000);
  }
  if (!listening) throw new Error('嵌入式 MariaDB 未在 60 秒内监听 127.0.0.1:3306');
  const createDb = await runCommand(
    clientBin,
    [
      '--no-defaults',
      '--protocol=tcp',
      '-h',
      '127.0.0.1',
      '-P',
      '3306',
      '-u',
      'root',
      '-e',
      'CREATE DATABASE IF NOT EXISTS mes_v05 CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;',
    ],
    { cwd: ROOT, env: process.env },
  );
  if (createDb.code !== 0) throw new Error(`创建 mes_v05 数据库失败：${(createDb.error || `code=${createDb.code}`).slice(-800)}`);
  setStage('embedded-db-ready');
}

const CLEANUP_TAG = 'line-test-20261226';
const BUSINESS_CLEANUP_TABLES = [
  'sys_session',
  'small_process_recent',
  'kingdee_order_cache',
  'kingdee_sync_run',
  'production_schedule',
  'schedule_log',
  'production_task',
  'task_log',
  'attendance_shift',
  'attendance_segment',
  'work_report',
  'work_report_hourly',
  'work_report_defect_line',
  'work_report_edit_log',
  'work_report_return_log',
  'defect_report',
  'first_article_inspection',
  'material_logistics',
  'wms_entry_batch',
  'wms_entry_line',
  'wms_export_record',
  'return_order',
  'rework_task',
  'exception_record',
  'operation_log',
  'master_change_log',
  'idempotency_record',
  'export_log',
];

/**
 * 产线实测前一次性清理：清空业务/日志/会话与上传附件，保留账号与主数据字典。
 * 仅当部署环境显式设置 MES_BUSINESS_CLEANUP_TAG=line-test-20261226 且标记文件不存在时执行，
 * 成功后写入持久化标记 ./data/.business-clean-line-test-20261226.done，后续重启/续部署幂等跳过。
 */
async function clearBusinessDataOnce() {
  if (process.env.MES_BUSINESS_CLEANUP_TAG !== CLEANUP_TAG) {
    bootstrapState.businessCleanup = 'disabled';
    return;
  }
  const dataRoot = path.dirname(process.env.MYSQL_DATA_DIR || path.join(ROOT, 'data/mysql'));
  const marker = path.join(dataRoot, `.business-clean-${CLEANUP_TAG}.done`);
  if (fs.existsSync(marker)) {
    bootstrapState.businessCleanup = 'already-done';
    return;
  }
  if (!mysqlClientBin) throw new Error('业务清理失败：MariaDB 客户端不存在');
  let dbName = 'mes_v05';
  try {
    dbName = new URL(process.env.DATABASE_URL || '').pathname.replace(/^\//, '') || dbName;
  } catch {
    // 使用默认库名
  }
  if (!/^[a-zA-Z0-9_]+$/.test(dbName)) throw new Error('业务清理失败：数据库名非法');
  setStage('business-cleanup');
  const sql = `SET FOREIGN_KEY_CHECKS=0; ${BUSINESS_CLEANUP_TABLES.map((t) => `TRUNCATE TABLE \`${t}\`;`).join(' ')} SET FOREIGN_KEY_CHECKS=1;`;
  const r = await runCommand(
    mysqlClientBin,
    ['--no-defaults', '--protocol=tcp', '-h', '127.0.0.1', '-P', '3306', '-u', 'root', dbName, '-e', sql],
    { cwd: ROOT, env: process.env },
  );
  if (r.code !== 0) {
    bootstrapState.businessCleanup = `failed: ${(r.error || `code=${r.code}`).slice(-400)}`;
    throw new Error(`业务清理失败：${bootstrapState.businessCleanup}`);
  }
  try {
    const storageDir = process.env.STORAGE_DIR || path.join(ROOT, 'data/storage');
    if (fs.existsSync(storageDir)) {
      for (const entry of fs.readdirSync(storageDir)) {
        fs.rmSync(path.join(storageDir, entry), { recursive: true, force: true });
      }
    }
  } catch (err) {
    record(`业务清理：清理上传目录时跳过（${err?.message ?? err}）`);
  }
  fs.writeFileSync(marker, JSON.stringify({ tag: CLEANUP_TAG, clearedAt: new Date().toISOString(), tables: BUSINESS_CLEANUP_TABLES.length }));
  bootstrapState.businessCleanup = 'done';
  record(`业务清理完成：已清空 ${BUSINESS_CLEANUP_TABLES.length} 张业务/日志表与上传附件，保留账号与主数据字典`);
}

async function bootstrapMesApi() {
  if (EXTERNAL_API) {
    setStage('external-api');
    log(`外部 MES API 模式：/api/v1 → 127.0.0.1:${API_PORT}`);
    return;
  }
  // 兜底创建数据目录（compose 绑定挂载 ./data 会覆盖镜像内已建目录）
  try {
    fs.mkdirSync(process.env.STORAGE_DIR || path.join(ROOT, 'data/storage'), { recursive: true });
    fs.mkdirSync(path.dirname(process.env.HUB_STATE_FILE || path.join(ROOT, 'data/state.json')), { recursive: true });
  } catch (err) {
    record(`mkdir data dirs failed: ${err?.message ?? err}`);
  }
  if (process.env.EMBEDDED_DB === 'true') {
    // 平台沙箱以单容器方式启动 app 服务：MySQL 兼容库直接内嵌在本容器（数据落 ./data/mysql）
    if (!process.env.DATABASE_URL || !process.env.DATABASE_URL.includes('@127.0.0.1')) {
      process.env.DATABASE_URL = 'mysql://root@127.0.0.1:3306/mes_v05';
    }
    await startEmbeddedMariaDb();
  }
  setStage('db-probe');
  bootstrapState.net = await inspectDatabaseTargets();
  record(`db probe: ${JSON.stringify(bootstrapState.net)}`);
  if (bootstrapState.net.reachableHost && bootstrapState.net.reachableHost !== bootstrapState.net.currentHost) {
    try {
      const fallbackUrl = new URL(process.env.DATABASE_URL);
      fallbackUrl.hostname = bootstrapState.net.reachableHost;
      process.env.DATABASE_URL = fallbackUrl.toString();
      record(`DATABASE_URL host 切换为可达地址：${bootstrapState.net.reachableHost}`);
    } catch (err) {
      record(`DATABASE_URL fallback 失败：${err?.message ?? err}`);
    }
  }
  setStage('migrate');
  const prismaBin = path.join(API_DIR, 'node_modules/.bin/prisma');
  // 沙箱历史修复：0003 初版在 MariaDB 上不识别 `DROP CHECK` 导致迁移失败并残留 failed 记录（P3009），
  // 后续版本已改为兼容 MySQL 8 / MariaDB 的 `DROP CONSTRAINT`；这里在启动时自动把失败记录标记为 rolled-back 后重跑。
  const repairMigration = '0003_master_change_log_delete_action';
  let migrationRepairTried = false;
  let migrated = false;
  for (let attempt = 1; attempt <= 45 && !shutdown; attempt += 1) {
    bootstrapState.attempts = attempt;
    bootstrapState.updatedAt = new Date().toISOString();
    const r = await runCommand(prismaBin, ['migrate', 'deploy', '--schema', 'prisma/schema.prisma'], {
      cwd: API_DIR,
      env: process.env,
    });
    if (r.code === 0) {
      migrated = true;
      break;
    }
    const errText = r.error || '';
    if (!migrationRepairTried && errText.includes('P3009') && errText.includes(repairMigration)) {
      migrationRepairTried = true;
      bootstrapState.migrationRepair = 'running';
      const rr = await runCommand(
        prismaBin,
        ['migrate', 'resolve', '--rolled-back', repairMigration, '--schema', 'prisma/schema.prisma'],
        { cwd: API_DIR, env: process.env },
      );
      bootstrapState.migrationRepair = rr.code === 0 ? 'resolved-rolled-back' : `failed code=${rr.code}`;
      record(`迁移失败记录自动修复 ${repairMigration}：${bootstrapState.migrationRepair}`);
      if (rr.code === 0) continue;
    }
    setStage('migrate-retry', { lastError: (errText || `exit code=${r.code}`).slice(-1600) });
    log(`等待 MySQL / prisma migrate deploy（第 ${attempt}/45 次，code=${r.code ?? 'err'}）`);
    await sleep(2000);
  }
  if (!migrated) {
    setStage('migrate-failed', {
      lastError: bootstrapState.lastError || 'prisma migrate deploy failed',
    });
    log('数据库迁移未成功：MES API 暂不启动（网关与 hub-adapter 仍可用）');
    return;
  }
  await clearBusinessDataOnce();
  setStage('seed');
  const seeded = await runCommand(
    process.execPath,
    [path.join(API_DIR, 'scripts/seed-if-empty.mjs')],
    {
      cwd: API_DIR,
      env: { ...process.env, ALLOW_DEMO_SEED: process.env.ALLOW_DEMO_SEED || 'true' },
    },
  );
  if (seeded.code !== 0) {
    bootstrapState.seeded = `failed code=${seeded.code}`;
    log(`演示种子检查失败 code=${seeded.code ?? 'err'}（继续启动 API，由 /api/v1/health 反映数据库状态）`);
  } else {
    bootstrapState.seeded = 'ok';
  }
  spawnApi();
}

function writeJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  });
  res.end(text);
}

function proxy(req, res, targetPort, targetPath) {
  const headers = { ...req.headers, host: `127.0.0.1:${targetPort}` };
  if (req.headers['x-forwarded-host'] === undefined) headers['x-forwarded-host'] = req.headers.host || '';
  headers['x-forwarded-proto'] = req.headers['x-forwarded-proto'] || 'https';
  const upstream = http.request(
    { hostname: '127.0.0.1', port: targetPort, method: req.method, path: targetPath ?? req.url, headers },
    (upRes) => {
      res.writeHead(upRes.statusCode || 502, upRes.headers);
      upRes.pipe(res);
    },
  );
  upstream.on('error', (err) => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    writeJson(res, 503, {
      code: 503,
      message: 'MES 服务正在启动或暂不可用，请稍后重试',
      detail: err?.code || err?.message || 'upstream error',
    });
  });
  req.pipe(upstream);
}

function safeStaticPath(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath.split('?')[0]);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const candidate = path.resolve(DIST_DIR, `.${decoded}`);
  if (candidate !== DIST_DIR && !candidate.startsWith(DIST_DIR + path.sep)) return null;
  return candidate;
}

function serveFile(res, filePath, cacheControl) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return false;
  }
  if (!stat.isFile()) return false;
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'content-type': MIME[ext] || 'application/octet-stream',
    'content-length': stat.size,
    'cache-control': cacheControl || (filePath.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=2592000, immutable' : 'no-cache'),
  });
  fs.createReadStream(filePath).pipe(res);
  return true;
}

function serveFrontend(req, res, urlPath) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    writeJson(res, 405, { code: 405, message: 'method not allowed' });
    return;
  }
  const isH5 = urlPath === '/h5' || urlPath.startsWith('/h5/');
  const ext = path.extname(urlPath);
  if (ext) {
    const filePath = safeStaticPath(urlPath);
    if (filePath && serveFile(res, filePath)) return;
    writeJson(res, 404, { code: 404, message: '资源不存在' });
    return;
  }
  const entry = path.join(DIST_DIR, isH5 ? 'h5.html' : 'pc.html');
  if (!serveFile(res, entry, 'no-cache')) {
    writeJson(res, 503, { code: 503, message: '前端尚未构建（apps/web/dist 缺失）' });
  }
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/healthz') {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      writeJson(res, 405, { ok: false });
      return;
    }
    const body = '{"ok":true}';
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body), 'cache-control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : body);
    return;
  }
  if (urlPath === '/__diag') {
    writeJson(res, 200, { ...bootstrapState, lines: diagLines.slice(-80) });
    return;
  }
  if (urlPath === '/integrations' || urlPath.startsWith('/integrations/') || urlPath.startsWith('/api/hub/')) {
    proxy(req, res, ADAPTER_PORT);
    return;
  }
  if (urlPath === '/hub-console' || urlPath === '/hub-console/' || urlPath.startsWith('/hub-console/')) {
    if (urlPath === '/hub-console' || urlPath.startsWith('/hub-console/')) {
      proxy(req, res, ADAPTER_PORT, '/');
      return;
    }
  }
  if (urlPath.startsWith('/api/v1/') || urlPath === '/api/v1') {
    proxy(req, res, API_PORT);
    return;
  }
  serveFrontend(req, res, urlPath);
});

server.listen(PORT, HOST, () => {
  log(`gateway listening on http://${HOST}:${PORT}`);
  spawnAdapter();
  void bootstrapMesApi().catch((err) => {
    const message = err instanceof Error ? err.message : String(err);
    setStage('bootstrap-failed', { lastError: message.slice(-1600) });
    record(`bootstrap failed: ${message}`);
    log(`bootstrap failed: ${message}`);
  });
});

function stopChildren() {
  shutdown = true;
  for (const child of [apiChild, adapterChild, mariadbChild]) {
    if (child && !child.killed) {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
  }
}

process.on('SIGTERM', () => {
  stopChildren();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
});
process.on('SIGINT', () => {
  stopChildren();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
});