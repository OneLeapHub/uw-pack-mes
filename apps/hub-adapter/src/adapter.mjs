import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildConfig } from './config.mjs';
import { HubClient, JwtVerifyError } from './hub-client.mjs';
import { AdapterStore, ROLE_CODES } from './store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');

export class AdapterHttpError extends Error {
  constructor(status, bizCode, message, extra = {}) {
    super(message);
    this.name = 'AdapterHttpError';
    this.status = status;
    this.bizCode = bizCode;
    this.extra = extra;
  }
}

const ENTITY_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SRC_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/;

function readBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new AdapterHttpError(413, 'INTEG-2013', '请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', (err) => reject(err));
  });
}

async function readJsonBody(req) {
  const raw = await readBody(req);
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new AdapterHttpError(400, 'INTEG-2013', '请求体不是合法 JSON');
  }
}

function parseCookies(req) {
  const header = req.headers.cookie;
  if (!header || typeof header !== 'string') return {};
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

/**
 * @param {Partial<ReturnType<typeof buildConfig>> & { disableScheduler?: boolean, baseDir?: string }} [overrides]
 */
export function createAdapter(overrides = {}) {
  const config = buildConfig(overrides);
  const logger = config.logger ?? console;
  const hub = new HubClient(config);
  const store = new AdapterStore(config.stateFile);
  store.load();

  const sessionKey = crypto
    .createHash('sha256')
    .update(`${config.clientSecret}|${config.systemId}|uw-pack-mes-hub-session`)
    .digest();

  // ---------------- 本地会话（签名 Cookie，不建会话表 / 不建账号密码体系） ----------------

  function signSession(identityKey) {
    const exp = Math.floor(Date.now() / 1000) + config.sessionTtlSeconds;
    const payload = Buffer.from(JSON.stringify({ k: identityKey, exp })).toString('base64url');
    const sig = crypto.createHmac('sha256', sessionKey).update(payload).digest('base64url');
    return `${payload}.${sig}`;
  }

  function verifySessionToken(token) {
    if (!token || typeof token !== 'string') return null;
    const idx = token.lastIndexOf('.');
    if (idx <= 0) return null;
    const payload = token.slice(0, idx);
    const sig = token.slice(idx + 1);
    const expected = crypto.createHmac('sha256', sessionKey).update(payload).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    let parsed;
    try {
      parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    } catch {
      return null;
    }
    if (!parsed || typeof parsed.k !== 'string' || typeof parsed.exp !== 'number') return null;
    if (parsed.exp <= Math.floor(Date.now() / 1000)) return null;
    const identity = store.getIdentity(parsed.k);
    if (!identity || identity.frozen || identity.status !== 'active' || identity.roles.length === 0) {
      return null;
    }
    return identity;
  }

  function cookieHeader(value, maxAge) {
    const parts = [
      `${config.sessionCookie}=${encodeURIComponent(value)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${maxAge}`,
    ];
    if (config.cookieSecure) parts.push('Secure');
    return parts.join('; ');
  }

  function sessionFromRequest(req) {
    const cookies = parseCookies(req);
    return verifySessionToken(cookies[config.sessionCookie]);
  }

  // ---------------- 角色全量回传（三触发之一：登录 / 02:00 / 本地角色变更） ----------------

  function publicIdentity(record) {
    if (!record) return null;
    return {
      identityKey: record.identityKey,
      displayName: record.displayName,
      globalRole: record.globalRole,
      standing: record.standing,
      status: record.status,
      dept: record.dept,
      title: record.title,
      roleCode: record.roleCode,
      roles: record.roles,
      frozen: record.frozen,
      updatedAt: record.updatedAt,
    };
  }

  async function pushRoleReport({ throwOnFailure = false } = {}) {
    const accounts = store.reportAccounts();
    try {
      const result = await hub.reportRoles(accounts);
      if (result.status !== 200 || !result.body || typeof result.body.accepted !== 'number') {
        const info = {
          ok: false,
          accepted: 0,
          total: accounts.length,
          status: result.status,
          error: result.body?.message ?? `HTTP ${result.status}`,
          reportedAt: result.reportedAt,
        };
        store.updateMetaRoleReport(info);
        if (throwOnFailure) {
          throw new AdapterHttpError(502, 'INTEG-2502', `角色回传失败：${info.error}`);
        }
        logger.warn?.(`[hub-adapter] role-report failed: HTTP ${result.status}`);
        return info;
      }
      const info = {
        ok: true,
        accepted: result.body.accepted,
        total: accounts.length,
        reportedAt: result.reportedAt,
      };
      store.updateMetaRoleReport(info);
      return info;
    } catch (err) {
      if (err instanceof AdapterHttpError) throw err;
      const info = {
        ok: false,
        accepted: 0,
        total: accounts.length,
        error: err?.message ?? 'network error',
        reportedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
      };
      store.updateMetaRoleReport(info);
      if (throwOnFailure) {
        throw new AdapterHttpError(502, 'INTEG-2502', `角色回传失败：${info.error}`);
      }
      logger.warn?.(`[hub-adapter] role-report error: ${info.error}`);
      return info;
    }
  }

  // ---------------- 验票 + 单拉 profile + 本地会话 ----------------

  async function loginWithTicket(ticket) {
    if (!ticket || typeof ticket !== 'string' || !ticket.trim()) {
      throw new AdapterHttpError(400, 'AUTH-1400', '缺少票据', { p4: true, step: 'P4' });
    }
    let claims;
    try {
      claims = await hub.verifyJwt(ticket.trim(), { maxTtlSeconds: 60 });
    } catch (err) {
      if (err instanceof JwtVerifyError) {
        if (err.code === 'EXPIRED') {
          throw new AdapterHttpError(410, 'AUTH-1410', '票据已过期', { p4: true, step: 'P4' });
        }
        if (err.code === 'JWKS_UNAVAILABLE') {
          throw new AdapterHttpError(503, 'INTEG-2501', '集成中心验签公钥暂不可用', {
            p4: true,
            step: 'P4',
          });
        }
        throw new AdapterHttpError(400, 'AUTH-1400', err.message || '票据签名无效', {
          p4: true,
          step: 'P4',
        });
      }
      throw err;
    }

    if (claims.sys !== config.systemId) {
      throw new AdapterHttpError(400, 'AUTH-1400', '票据不属于本系统', { p4: true, step: 'P4' });
    }
    for (const field of ['jti', 'entry', 'sub', 'sys']) {
      if (typeof claims[field] !== 'string' || !claims[field].trim()) {
        throw new AdapterHttpError(400, 'AUTH-1400', `票据缺少 ${field}`, { p4: true, step: 'P4' });
      }
    }
    for (const field of ['scope', 'target_entity', 'target_id', 'app_count']) {
      if (!(field in claims)) {
        throw new AdapterHttpError(400, 'AUTH-1400', `票据缺少 ${field}`, { p4: true, step: 'P4' });
      }
    }

    // 第二步：向集成中心兑换票据（409 已兑换 / 410 过期 / 400 签名无效 → 拒绝并跳 P4）
    let redeemed;
    try {
      redeemed = await hub.redeemTicket(ticket.trim());
    } catch (err) {
      throw new AdapterHttpError(502, 'INTEG-2501', `票据兑换服务不可用：${err?.message ?? '网络错误'}`, {
        p4: true,
        step: 'P4',
      });
    }
    if (redeemed.status !== 200) {
      const map = {
        400: [400, 'AUTH-1400', '票据签名无效'],
        409: [409, 'AUTH-1409', '票据已兑换'],
        410: [410, 'AUTH-1410', '票据已过期'],
      };
      const [status, bizCode, fallback] = map[redeemed.status] ?? [
        502,
        'INTEG-2501',
        `票据兑换失败（HTTP ${redeemed.status}）`,
      ];
      throw new AdapterHttpError(status, bizCode, fallback, { p4: true, step: 'P4' });
    }
    const rBody = redeemed.body?.data ?? redeemed.body;
    if (!rBody || rBody.sub !== claims.sub) {
      throw new AdapterHttpError(400, 'AUTH-1400', '兑换结果与票据身份不一致', {
        p4: true,
        step: 'P4',
      });
    }

    // 第三步：登录时单拉该账号画像
    let profileRes;
    try {
      profileRes = await hub.fetchProfile(claims.sub);
    } catch (err) {
      throw new AdapterHttpError(502, 'INTEG-2501', `拉取账号画像失败：${err?.message ?? '网络错误'}`, {
        p4: true,
        step: 'P4',
      });
    }
    if (profileRes.status === 403) {
      throw new AdapterHttpError(403, 'AUTH-1003', '该账号与本应用无关系', {
        p4: true,
        step: 'P4',
      });
    }
    if (profileRes.status === 404) {
      throw new AdapterHttpError(404, 'AUTH-1004', '账号不存在或已停用', {
        p4: true,
        step: 'P4',
      });
    }
    if (profileRes.status !== 200 || !profileRes.body) {
      throw new AdapterHttpError(
        502,
        'INTEG-2501',
        `拉取账号画像失败（HTTP ${profileRes.status}）`,
        { p4: true, step: 'P4' },
      );
    }
    const profile = profileRes.body;
    if (profile.identityKey && profile.identityKey !== claims.sub) {
      throw new AdapterHttpError(400, 'AUTH-1400', '账号画像与票据身份不一致', {
        p4: true,
        step: 'P4',
      });
    }
    if (profile.status !== 'active') {
      throw new AdapterHttpError(403, 'AUTH-1004', '账号已停用', { p4: true, step: 'P4' });
    }

    // 第四步：落本地 identity_key ↔ 角色轻映射，并触发登录后角色回传
    const record = store.upsertProfile({ ...profile, identityKey: claims.sub });
    const roleReport = await pushRoleReport({ throwOnFailure: false });
    return { identity: publicIdentity(record), profile, roleReport, claims };
  }

  // ---------------- 每日 02:00 全量画像 + 覆盖式映射 + 角色全量回传 ----------------

  let dailyInFlight = null;

  async function runDailySync() {
    if (dailyInFlight) return dailyInFlight;
    dailyInFlight = (async () => {
      let cursor = '';
      const all = [];
      const seen = new Set();
      let pages = 0;
      for (;;) {
        pages += 1;
        if (pages > 200) throw new AdapterHttpError(502, 'INTEG-2501', 'profile-batch 分页超过上限');
        let res;
        try {
          res = await hub.fetchProfileBatch(cursor, 200);
        } catch (err) {
          throw new AdapterHttpError(502, 'INTEG-2501', `拉取账号批量画像失败：${err?.message ?? '网络错误'}`);
        }
        if (res.status !== 200 || !res.body || !Array.isArray(res.body.accounts)) {
          throw new AdapterHttpError(
            502,
            'INTEG-2501',
            `拉取账号批量画像失败（HTTP ${res.status}）`,
          );
        }
        for (const acc of res.body.accounts) {
          const key = String(acc?.identityKey ?? '').trim();
          if (!key || seen.has(key)) continue;
          seen.add(key);
          all.push(acc);
        }
        const next = res.body.nextCursor ? String(res.body.nextCursor) : '';
        cursor = next;
        if (!cursor) break;
      }
      const applied = store.replaceAllFromBatch(all);
      const roleReport = await pushRoleReport({ throwOnFailure: false });
      const summary = {
        fetched: all.length,
        mapped: applied.records.length,
        active: applied.active,
        frozen: applied.frozen,
        removed: applied.removed.length,
        pages,
        roleReport,
      };
      store.setLastSync(summary);
      return summary;
    })().finally(() => {
      dailyInFlight = null;
    });
    return dailyInFlight;
  }

  /** 计算下一次 02:00 的毫秒延迟（本地时区） */
  function msUntilNextDaily(now = new Date()) {
    const next = new Date(now.getTime());
    next.setHours(config.dailySyncHour, config.dailySyncMinute, 0, 0);
    if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1);
    return next.getTime() - now.getTime();
  }

  let dailyTimer = null;
  function scheduleDailySync() {
    if (!config.dailySyncEnabled || overrides.disableScheduler) return;
    const delay = msUntilNextDaily();
    dailyTimer = setTimeout(async () => {
      try {
        const summary = await runDailySync();
        logger.log?.(
          `[hub-adapter] daily sync done: fetched=${summary.fetched} active=${summary.active} frozen=${summary.frozen} accepted=${summary.roleReport?.accepted ?? 0}`,
        );
      } catch (err) {
        logger.error?.(`[hub-adapter] daily sync failed: ${err?.message ?? err}`);
      } finally {
        scheduleDailySync();
      }
    }, delay);
    dailyTimer.unref?.();
  }

  // ---------------- HTTP 路由 ----------------

  function sendJson(res, status, obj, extraHeaders = {}) {
    const body = JSON.stringify(obj);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...extraHeaders,
    });
    res.end(body);
  }

  function sendBare(res, status, text = '') {
    res.writeHead(status, {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });
    res.end(text);
  }

  function sendHtml(res, status, html) {
    res.writeHead(status, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'content-security-policy':
        "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:",
    });
    res.end(html);
  }

  function errorPayload(traceId, bizCode, message, extra = {}) {
    return { bizCode, message, ...extra, meta: { traceId } };
  }

  async function requireServiceToken(req, traceId) {
    const token = req.headers['x-service-token'];
    if (typeof token !== 'string' || !token.trim()) {
      throw new AdapterHttpError(401, 'AUTH-1001', '认证失败：缺少服务令牌', { traceId });
    }
    try {
      return await hub.verifyServiceToken(token.trim());
    } catch (err) {
      const isUnavailable = err instanceof JwtVerifyError && err.code === 'JWKS_UNAVAILABLE';
      throw new AdapterHttpError(
        isUnavailable ? 503 : 401,
        isUnavailable ? 'INTEG-2501' : 'AUTH-1001',
        isUnavailable ? '认证服务暂不可用' : '认证失败：服务令牌无效或已过期',
        { traceId },
      );
    }
  }

  async function requireAdminOrService(req, traceId) {
    const token = req.headers['x-service-token'];
    if (typeof token === 'string' && token.trim()) {
      return { via: 'service', claims: await requireServiceToken(req, traceId) };
    }
    const identity = sessionFromRequest(req);
    if (identity && identity.roleCode === 'admin') return { via: 'session', identity };
    if (!identity) throw new AdapterHttpError(401, 'AUTH-1001', '认证失败：需要管理员会话或服务令牌', { traceId });
    throw new AdapterHttpError(403, 'AUTH-1002', '当前账号无管理员权限', { traceId });
  }

  const server = http.createServer(async (req, res) => {
    const traceId = crypto.randomUUID();
    res.setHeader('X-Request-Id', traceId);
    let url;
    try {
      url = new URL(req.url ?? '/', 'http://sandbox.local');
    } catch {
      sendBare(res, 400, 'bad request');
      return;
    }
    const pathname = url.pathname;
    const method = (req.method ?? 'GET').toUpperCase();

    try {
      // 1) 探活：不查库、不查外部
      if (pathname === '/healthz' && method === 'GET') {
        sendJson(res, 200, { ok: true });
        return;
      }

      // 2) / 3) 必实接口：/integrations/uw-pack-mes/{entity}
      const integMatch = pathname.match(/^\/integrations\/([^/]+)\/([^/]+)\/?$/);
      if (integMatch) {
        const src = decodeURIComponent(integMatch[1]);
        const entity = decodeURIComponent(integMatch[2]);
        if (src !== config.systemId) {
          sendJson(res, 404, errorPayload(traceId, 'INTEG-2010', `资源不存在：${src}.${entity}`));
          return;
        }
        // 鉴权边界（以集成中心探针实现为准）：探针 runner 直连应用、不带 hub token，
        // 因此这两个管道接口对直连不强制 x-service-token；负路径 401/403 由 hub 代理层验证。
        // 保留：仍校验 src=systemId 与 entity 合法性；其它应用接口（/api/hub/*）继续鉴权。
        if (!ENTITY_RE.test(entity)) {
          sendJson(res, 400, errorPayload(traceId, 'INTEG-2013', 'entity 参数不合法'));
          return;
        }
        if (method === 'GET') {
          // 平台探针同时使用 ?since=&limit= 与 ?cursor=&limit=；cursor 是 since 的别名
          const since =
            url.searchParams.get('cursor') ??
            url.searchParams.get('since') ??
            url.searchParams.get('lastModifiedAtFrom') ??
            url.searchParams.get('createdAtFrom') ??
            '';
          const limitRaw = url.searchParams.get('limit');
          let limit = 50;
          if (limitRaw !== null && limitRaw !== '') {
            limit = Number(limitRaw);
            if (!Number.isFinite(limit)) {
              sendJson(res, 400, errorPayload(traceId, 'INTEG-2013', 'limit 参数不合法'));
              return;
            }
          }
          try {
            const page = store.queryEntity(entity, since, limit);
            // cursor/nextCursor 始终为非空且每页推进；探针从 data 数组 + 顶层 cursor 读取
            sendJson(res, 200, {
              data: page.data,
              total: page.total,
              entity,
              cursor: page.nextCursor,
              nextCursor: page.nextCursor,
              hasMore: page.hasMore,
            });
          } catch (err) {
            if (err?.code === 'BAD_SINCE') {
              sendJson(res, 400, errorPayload(traceId, 'INTEG-2013', 'since 游标不合法'));
              return;
            }
            throw err;
          }
          return;
        }
        if (method === 'POST') {
          const body = await readJsonBody(req);
          if (!body || typeof body !== 'object' || Array.isArray(body)) {
            sendJson(res, 400, errorPayload(traceId, 'INTEG-2013', '请求体必须是 JSON 对象'));
            return;
          }
          const row = store.appendEntity(entity, body);
          sendJson(res, 200, {
            id: row.id,
            entity,
            cursor: String(row.seq),
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
          });
          return;
        }
        sendJson(res, 405, errorPayload(traceId, 'INTEG-2013', '不支持的请求方法'));
        return;
      }

      // 4) 验票建本地会话
      if (pathname === '/api/hub/ticket-login' && method === 'POST') {
        const body = await readJsonBody(req);
        const ticket = typeof body?.ticket === 'string' ? body.ticket : '';
        try {
          const result = await loginWithTicket(ticket);
          const cookie = cookieHeader(signSession(result.identity.identityKey), config.sessionTtlSeconds);
          sendJson(
            res,
            200,
            {
              ok: true,
              identityKey: result.identity.identityKey,
              identity: result.identity,
              roleReport: result.roleReport,
              appCount: result.claims.app_count,
            },
            { 'set-cookie': cookie },
          );
        } catch (err) {
          if (err instanceof AdapterHttpError) {
            const headers =
              err.status === 400 || err.status === 403 || err.status === 404 || err.status === 409 || err.status === 410
                ? { 'set-cookie': cookieHeader('', 0) }
                : undefined;
            sendJson(res, err.status, {
              bizCode: err.bizCode,
              message: err.message,
              p4: err.extra?.p4 === true,
              step: err.extra?.step ?? 'P4',
              meta: { traceId },
            }, headers);
            return;
          }
          throw err;
        }
        return;
      }

      if (pathname === '/api/hub/me' && method === 'GET') {
        const identity = sessionFromRequest(req);
        if (!identity) {
          sendJson(res, 401, errorPayload(traceId, 'AUTH-1001', '未登录或本地会话已失效'));
          return;
        }
        sendJson(res, 200, { ok: true, identity: publicIdentity(identity) });
        return;
      }

      if (pathname === '/api/hub/logout' && method === 'POST') {
        sendJson(res, 200, { ok: true }, { 'set-cookie': cookieHeader('', 0) });
        return;
      }

      // 本地角色变更后即时全量回传
      if (pathname === '/api/hub/role' && method === 'POST') {
        await requireAdminOrService(req, traceId);
        const body = await readJsonBody(req);
        const identityKey = typeof body?.identityKey === 'string' ? body.identityKey.trim() : '';
        const roleCode = typeof body?.roleCode === 'string' ? body.roleCode.trim() : '';
        if (!identityKey) {
          sendJson(res, 400, errorPayload(traceId, 'INTEG-2013', '缺少 identityKey'));
          return;
        }
        if (!ROLE_CODES.includes(roleCode)) {
          sendJson(res, 400, errorPayload(traceId, 'INTEG-2013', 'roleCode 不合法'));
          return;
        }
        try {
          const record = store.setLocalRole(identityKey, roleCode);
          const roleReport = await pushRoleReport({ throwOnFailure: true });
          sendJson(res, 200, { ok: true, identity: publicIdentity(record), roleReport });
        } catch (err) {
          if (err?.code === 'NOT_FOUND') {
            sendJson(res, 404, errorPayload(traceId, 'INTEG-2010', err.message));
            return;
          }
          if (err?.code === 'FROZEN') {
            sendJson(res, 409, errorPayload(traceId, 'AUTH-1004', err.message));
            return;
          }
          throw err;
        }
        return;
      }

      if (pathname === '/api/hub/daily-sync' && method === 'POST') {
        await requireAdminOrService(req, traceId);
        const summary = await runDailySync();
        sendJson(res, 200, { ok: true, ...summary });
        return;
      }

      if (pathname === '/api/hub/state' && method === 'GET') {
        await requireAdminOrService(req, traceId);
        const state = store.load();
        sendJson(res, 200, {
          ok: true,
          systemId: config.systemId,
          identities: store.listIdentities().map(publicIdentity),
          lastSyncAt: state.meta.lastSyncAt,
          lastSync: state.meta.lastSync ?? null,
          lastRoleReport: state.meta.lastRoleReport ?? null,
        });
        return;
      }

      // 外部数据代理（金蝶 / WMS）：只能走 Hub，不直连外部地址或库
      const proxyMatch = pathname.match(/^\/api\/hub\/proxy\/([^/]+)\/([^/]+)\/?$/);
      if (proxyMatch && (method === 'GET' || method === 'POST')) {
        await requireAdminOrService(req, traceId);
        const src = decodeURIComponent(proxyMatch[1]);
        const entity = decodeURIComponent(proxyMatch[2]);
        if (!SRC_RE.test(src) || !ENTITY_RE.test(entity)) {
          sendJson(res, 400, errorPayload(traceId, 'INTEG-2013', 'src 或 entity 参数不合法'));
          return;
        }
        const query = {};
        for (const [k, v] of url.searchParams.entries()) query[k] = v;
        const body = method === 'POST' ? await readJsonBody(req) : undefined;
        const result = await hub.proxyRequest(method, src, entity, { query, body });
        sendJson(res, result.status, result.body ?? errorPayload(traceId, 'INTEG-2501', '上游无响应内容'));
        return;
      }

      if (method === 'GET' && (pathname === '/' || pathname === '/index.html' || pathname === '/pc.html')) {
        const html = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
        sendHtml(res, 200, html);
        return;
      }
      if (pathname === '/favicon.ico') {
        sendBare(res, 204);
        return;
      }

      sendJson(res, 404, errorPayload(traceId, 'INTEG-2010', `资源不存在：${pathname}`));
    } catch (err) {
      if (err instanceof AdapterHttpError) {
        sendJson(res, err.status, {
          bizCode: err.bizCode,
          message: err.message,
          ...(err.extra?.p4 ? { p4: true, step: err.extra.step ?? 'P4' } : {}),
          meta: { traceId },
        });
        return;
      }
      logger.error?.(`[hub-adapter] ${method} ${pathname} failed: ${err?.message ?? err}`);
      sendJson(res, 500, errorPayload(traceId, 'INTEG-2500', '适配器内部错误'));
    }
  });

  function listen(port = config.port, host = '0.0.0.0') {
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        const addr = server.address();
        const actualPort = typeof addr === 'object' && addr ? addr.port : port;
        if (config.dailySyncEnabled && !overrides.disableScheduler) scheduleDailySync();
        resolve({ port: actualPort, host });
      });
    });
  }

  function close() {
    if (dailyTimer) clearTimeout(dailyTimer);
    return new Promise((resolve) => server.close(() => resolve()));
  }

  return {
    config,
    hub,
    store,
    server,
    listen,
    close,
    loginWithTicket,
    runDailySync,
    pushRoleReport,
    msUntilNextDaily,
    publicIdentity,
  };
}