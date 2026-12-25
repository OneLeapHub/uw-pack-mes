import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** 仓库根目录（apps/hub-adapter/src -> ../../..） */
export const REPO_ROOT = path.resolve(__dirname, '../../..');

/**
 * 读取仓库根目录 / 当前目录的 .env 到 process.env。
 * 已存在的进程环境变量优先，不覆盖；不会打印任何值。
 */
export function loadEnvFiles() {
  const candidates = [
    path.join(REPO_ROOT, '.env'),
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '../../.env'),
  ];
  const seen = new Set();
  for (const file of candidates) {
    if (seen.has(file)) continue;
    seen.add(file);
    if (!fs.existsSync(file)) continue;
    let raw = '';
    try {
      raw = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (!m) continue;
      const key = m[1];
      if (process.env[key] !== undefined) continue;
      let value = m[2].trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      process.env[key] = value;
    }
  }
}

export function buildConfig(overrides = {}) {
  const hubBase = (overrides.hubBase ?? process.env.HUB_BASE ?? '').trim().replace(/\/+$/, '');
  const systemId = (overrides.systemId ?? process.env.HUB_SYSTEM_ID ?? 'uw-pack-mes').trim();
  const clientId = (overrides.clientId ?? process.env.HUB_CLIENT_ID ?? systemId).trim();
  const clientSecret = (overrides.clientSecret ?? process.env.HUB_CLIENT_SECRET ?? '').trim();
  const portRaw = overrides.port ?? (process.env.HUB_ADAPTER_PORT || process.env.PORT || 8080);
  return {
    port: Number(portRaw),
    hubBase,
    systemId,
    clientId,
    clientSecret,
    stateFile:
      overrides.stateFile ??
      (process.env.HUB_STATE_FILE || path.join(REPO_ROOT, 'apps/hub-adapter/data/state.json')),
    sessionCookie: overrides.sessionCookie ?? process.env.HUB_SESSION_COOKIE ?? 'uw_pack_sid',
    sessionTtlSeconds:
      overrides.sessionTtlSeconds ??
      Math.max(1, Number(process.env.SESSION_TTL_HOURS ?? 12) || 12) * 3600,
    cookieSecure: overrides.cookieSecure ?? (process.env.COOKIE_SECURE ?? 'false') === 'true',
    dailySyncEnabled:
      overrides.dailySyncEnabled ?? (process.env.HUB_DAILY_SYNC_ENABLED ?? 'true') !== 'false',
    dailySyncHour: overrides.dailySyncHour ?? Number(process.env.HUB_DAILY_SYNC_HOUR ?? 2),
    dailySyncMinute: overrides.dailySyncMinute ?? Number(process.env.HUB_DAILY_SYNC_MINUTE ?? 0),
    fetchTimeoutMs: overrides.fetchTimeoutMs ?? Number(process.env.HUB_FETCH_TIMEOUT_MS ?? 15000),
    logger: overrides.logger ?? console,
  };
}

export function assertHubConfig(config) {
  if (!config.hubBase) throw new Error('HUB_BASE 未配置');
  if (!config.clientId) throw new Error('HUB_CLIENT_ID 未配置');
  if (!config.clientSecret) throw new Error('HUB_CLIENT_SECRET 未配置（请检查 .env，禁止打印）');
}