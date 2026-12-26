import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAdapter } from '../src/adapter.mjs';
import { signTestJwt } from '../src/hub-client.mjs';

const quietLogger = { log() {}, warn() {}, error: () => {} };

function startMockHub() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicJwk = publicKey.export({ format: 'jwk' });
  const kid = 'mock-kid-1';
  const nowSec = () => Math.floor(Date.now() / 1000);
  const state = {
    clientId: 'uw-pack-mes',
    clientSecret: 'test-secret',
    ticketStatus: new Map(), // jti -> 强制状态码
    tickets: new Map(), // jti -> { sub, sys, appCount, redeemed }
    profiles: new Map(),
    calls: {
      token: 0,
      jwks: 0,
      redeem: 0,
      profileKeys: [],
      batch: 0,
      roleReport: [],
      proxy: [],
    },
  };

  const issueServiceToken = (sub = 'uw-pack-mes') => {
    const now = nowSec();
    return signTestJwt(privateKey, kid, {
      sub,
      iss: 'integration-hub',
      aud: 'integration-hub',
      iat: now,
      exp: now + 900,
    });
  };

  const issueTicket = (sub, overrides = {}) => {
    const now = nowSec();
    const payload = {
      jti: crypto.randomUUID(),
      entry: 'app-card',
      sub,
      sys: 'uw-pack-mes',
      scope: 'app',
      target_entity: null,
      target_id: null,
      app_count: 1,
      iat: now,
      exp: now + 60,
      ...overrides,
    };
    const token = signTestJwt(privateKey, kid, payload);
    state.tickets.set(payload.jti, {
      sub: payload.sub,
      sys: payload.sys,
      appCount: payload.app_count,
      redeemed: false,
    });
    return { token, payload };
  };

  const addProfile = (p) => state.profiles.set(p.identityKey, p);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString('utf8');
    const body = raw ? (() => { try { return JSON.parse(raw); } catch { return {}; } })() : {};
    const json = (status, obj) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(obj));
    };

    if (url.pathname === '/.well-known/jwks.json' && req.method === 'GET') {
      state.calls.jwks += 1;
      json(200, { keys: [{ ...publicJwk, kid, alg: 'EdDSA', use: 'sig' }] });
      return;
    }

    if (url.pathname === '/api/v1/integrations/token' && req.method === 'POST') {
      state.calls.token += 1;
      if (body.client_id !== state.clientId || body.client_secret !== state.clientSecret) {
        json(401, { bizCode: 'AUTH-1001', message: 'client 凭据无效' });
        return;
      }
      json(200, { access_token: issueServiceToken(), expires_in: 900 });
      return;
    }

    const token = req.headers['x-service-token'];
    const checkService = () => {
      if (!token) {
        json(401, { bizCode: 'AUTH-1001', message: '缺少服务令牌' });
        return false;
      }
      try {
        const [, p] = String(token).split('.');
        const claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
        if (claims.sub !== 'uw-pack-mes' || claims.exp < nowSec()) {
          json(401, { bizCode: 'AUTH-1001', message: '服务令牌无效' });
          return false;
        }
      } catch {
        json(401, { bizCode: 'AUTH-1001', message: '服务令牌无效' });
        return false;
      }
      return true;
    };

    if (url.pathname === '/api/v1/tickets/redeem' && req.method === 'POST') {
      state.calls.redeem += 1;
      const ticket = String(body.ticket ?? '');
      const parts = ticket.split('.');
      let claims;
      try {
        claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
      } catch {
        json(400, { bizCode: 'AUTH-1400', message: '签名无效' });
        return;
      }
      if (state.ticketStatus.has(claims.jti)) {
        json(state.ticketStatus.get(claims.jti), { bizCode: 'AUTH-1400', message: 'mock status' });
        return;
      }
      const record = state.tickets.get(claims.jti);
      if (!record) {
        json(400, { bizCode: 'AUTH-1400', message: '签名无效' });
        return;
      }
      if (record.redeemed) {
        json(409, { bizCode: 'AUTH-1409', message: '票据已兑换' });
        return;
      }
      if (claims.exp <= nowSec()) {
        json(410, { bizCode: 'AUTH-1410', message: '票据已过期' });
        return;
      }
      record.redeemed = true;
      json(200, { sub: record.sub, sys: record.sys, appCount: record.appCount });
      return;
    }

    if (url.pathname === '/api/v1/integrations/uw-pack-mes/accounts/profile-batch' && req.method === 'GET') {
      if (!checkService()) return;
      state.calls.batch += 1;
      const limitRaw = Number(url.searchParams.get('limit') ?? 200);
      const limit = Math.max(1, Math.min(2, Number.isFinite(limitRaw) ? Math.floor(limitRaw) : 2)); // 强制分页
      const cursor = url.searchParams.get('cursor') ?? '';
      const keys = [...state.profiles.keys()].sort((a, b) => a.localeCompare(b));
      const remaining = keys.filter((k) => k > cursor);
      const pageKeys = remaining.slice(0, limit);
      const hasMore = remaining.length > pageKeys.length;
      json(200, {
        accounts: pageKeys.map((k) => state.profiles.get(k)),
        nextCursor: hasMore ? pageKeys[pageKeys.length - 1] : '',
        meta: { traceId: crypto.randomUUID() },
      });
      return;
    }

    const profileMatch = url.pathname.match(/^\/api\/v1\/integrations\/uw-pack-mes\/accounts\/([^/]+)\/profile$/);
    if (profileMatch && req.method === 'GET') {
      if (!checkService()) return;
      const key = decodeURIComponent(profileMatch[1]);
      state.calls.profileKeys.push(key);
      if (key === 'ou_denied') {
        json(403, { bizCode: 'AUTH-1002', message: '该账号与本应用无关系' });
        return;
      }
      const profile = state.profiles.get(key);
      if (!profile) {
        json(404, { bizCode: 'INTEG-2010', message: '账号不存在或已停用' });
        return;
      }
      json(200, { ...profile, meta: { traceId: crypto.randomUUID() } });
      return;
    }

    if (url.pathname === '/api/v1/integrations/uw-pack-mes/role-report' && req.method === 'POST') {
      if (!checkService()) return;
      if (!Array.isArray(body.accounts) || typeof body.reportedAt !== 'string') {
        json(400, { bizCode: 'INTEG-2013', message: 'role-report 参数不合法' });
        return;
      }
      state.calls.roleReport.push(body);
      json(200, { accepted: body.accounts.length });
      return;
    }

    const proxyMatch = url.pathname.match(/^\/api\/v1\/integrations\/(kingdee|wms)\/([^/]+)$/);
    if (proxyMatch) {
      if (!checkService()) return;
      state.calls.proxy.push({ src: proxyMatch[1], entity: proxyMatch[2], query: url.search });
      json(200, { data: [{ id: 'KD-1', src: proxyMatch[1], entity: proxyMatch[2] }], nextCursor: null });
      return;
    }

    json(404, { bizCode: 'INTEG-2010', message: `not found ${url.pathname}` });
  });

  return {
    state,
    addProfile,
    issueServiceToken,
    issueTicket,
    async start() {
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      return `http://127.0.0.1:${server.address().port}`;
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('hub-adapter 三个必实接口 + 身份链路三件 + 每日全量端到端', async () => {
  const mock = startMockHub();
  const mockBase = await mock.start();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uw-pack-mes-hub-'));
  const stateFile = path.join(tmpDir, 'state.json');

  mock.addProfile({
    identityKey: 'ou_dev1',
    displayName: '易支健',
    globalRole: 'platform_developer',
    standing: { developer: true, grant: false },
    status: 'active',
    feishu: { dept: '信息化管理' },
  });
  mock.addProfile({
    identityKey: 'ou_super',
    displayName: '王乙雯',
    globalRole: 'platform_admin_super',
    standing: { developer: true, grant: true },
    status: 'active',
    feishu: { dept: '信息化管理' },
  });
  mock.addProfile({
    identityKey: 'ou_view',
    displayName: '楼厦',
    globalRole: 'platform_admin_onlyview',
    standing: { developer: false, grant: false },
    status: 'active',
    feishu: { dept: '总经办' },
  });
  mock.addProfile({
    identityKey: 'ou_grant',
    displayName: '生产主管',
    globalRole: 'member',
    standing: { developer: false, grant: true },
    status: 'active',
    feishu: { dept: '生产部', title: '生产主管' },
  });
  mock.addProfile({
    identityKey: 'ou_temp',
    displayName: '临时员工',
    globalRole: 'member',
    standing: { developer: false, grant: true },
    status: 'active',
    feishu: { dept: '超焊车间', title: '员工' },
  });
  mock.addProfile({
    identityKey: 'ou_disabled',
    displayName: '离职员工',
    globalRole: 'member',
    standing: { developer: false, grant: true },
    status: 'disabled',
    feishu: { dept: '板包车间', title: '员工' },
  });

  const adapter = createAdapter({
    hubBase: mockBase,
    systemId: 'uw-pack-mes',
    clientId: 'uw-pack-mes',
    clientSecret: 'test-secret',
    stateFile,
    disableScheduler: true,
    logger: quietLogger,
  });
  const { port } = await adapter.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  const serviceToken = mock.issueServiceToken();
  const request = async (pathname, { method = 'GET', headers = {}, body } = {}) => {
    const res = await fetch(`${base}${pathname}`, {
      method,
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* text */ }
    return { status: res.status, headers: res.headers, json, text };
  };
  const auth = { 'x-service-token': serviceToken };
  const cookieOf = (res) => {
    const set = res.headers.get('set-cookie') || '';
    return set.split(';')[0];
  };
  const login = async (ticket) =>
    request('/api/hub/ticket-login', { method: 'POST', body: { ticket } });

  try {
    // ---------- 1) healthz ----------
    const h = await request('/healthz');
    assert.equal(h.status, 200);
    assert.deepEqual(h.json, { ok: true });
    assert.equal(mock.state.calls.jwks, 0, 'healthz 不应访问 Hub/JWKS');
    assert.equal(mock.state.calls.token, 0, 'healthz 不应换票');

    // ---------- 2) 必实接口 GET/POST：探针直连不强制 token（鉴权在 hub 代理层） ----------
    const direct = await request('/integrations/uw-pack-mes/orders?since=0');
    assert.equal(direct.status, 200);
    assert.ok(Array.isArray(direct.json.data));
    assert.equal(mock.state.calls.jwks, 0, '直连管道接口不应访问 Hub/JWKS');
    assert.equal(mock.state.calls.token, 0, '直连管道接口不应换票');
    const wrongEntity = await request('/integrations/uw-pack-mes/bad%20entity?since=0', { headers: auth });
    assert.equal(wrongEntity.status, 400);

    // ---------- 3) 必实接口：游标增量，不返回全量 ----------
    // 平台探针两步断言：空页也必须返回非空 cursor，第二页 cursor 必须变化
    const empty = await request('/integrations/uw-pack-mes/orders?since=0&limit=50');
    assert.equal(empty.status, 200);
    assert.ok(Array.isArray(empty.json.data));
    assert.equal(empty.json.data.length, 0);
    assert.equal(typeof empty.json.cursor, 'string');
    assert.ok(empty.json.cursor.length > 0, '第一段必须返回非空 cursor');
    const emptyNext = await request(
      `/integrations/uw-pack-mes/orders?cursor=${encodeURIComponent(empty.json.cursor)}&limit=50`,
    );
    assert.equal(emptyNext.status, 200);
    assert.ok(emptyNext.json.cursor.length > 0);
    assert.notEqual(emptyNext.json.cursor, empty.json.cursor, '即使无更多数据也必须换新 cursor');

    const created = [];
    for (let i = 1; i <= 3; i += 1) {
      const r = await request('/integrations/uw-pack-mes/orders', {
        method: 'POST',
        body: { orderNo: `MO-00${i}`, qty: i, probe: `__probe_${i}`, marker: '__probe_' },
      });
      assert.equal(r.status, 200);
      assert.equal(typeof r.json.id, 'string');
      created.push(r.json);
    }
    const page1 = await request('/integrations/uw-pack-mes/orders?since=0&limit=2', { headers: auth });
    assert.equal(page1.status, 200);
    assert.equal(page1.json.data.length, 2);
    assert.equal(page1.json.total, 3);
    assert.equal(page1.json.hasMore, true);
    assert.equal(page1.json.data[0].id, created[0].id);
    assert.equal(page1.json.data[0].orderNo, 'MO-001');
    assert.ok(page1.json.cursor.length > 0);
    assert.equal(page1.json.cursor, page1.json.nextCursor);
    const page2 = await request(
      `/integrations/uw-pack-mes/orders?cursor=${encodeURIComponent(page1.json.cursor)}&limit=2`,
      { headers: auth },
    );
    assert.equal(page2.json.data.length, 1);
    assert.equal(page2.json.data[0].id, created[2].id);
    assert.equal(page2.json.hasMore, false);
    assert.notEqual(page2.json.cursor, page1.json.cursor);
    const emptyAfter = await request(
      `/integrations/uw-pack-mes/orders?since=${encodeURIComponent(page2.json.nextCursor)}&limit=2`,
      { headers: auth },
    );
    assert.equal(emptyAfter.json.data.length, 0, '游标推进后不能重发已同步数据');
    assert.ok(emptyAfter.json.cursor.length > 0);
    assert.notEqual(emptyAfter.json.cursor, page2.json.cursor);
    const entityOther = await request('/integrations/uw-pack-mes/other-entity?since=0', { headers: auth });
    assert.equal(entityOther.json.data.length, 0, '实体间数据隔离');

    // ---------- 4) 身份链路：验票 → profile 单拉 → 映射 → 角色回传 → 本地会话 ----------
    const tDev = mock.issueTicket('ou_dev1');
    const loginDev = await login(tDev.token);
    assert.equal(loginDev.status, 200, JSON.stringify(loginDev.json));
    assert.equal(loginDev.json.identityKey, 'ou_dev1');
    assert.equal(loginDev.json.identity.roleCode, 'admin');
    assert.deepEqual(loginDev.json.identity.roles, ['系统管理员']);
    assert.equal(loginDev.json.roleReport.ok, true);
    assert.equal(loginDev.json.roleReport.accepted, 1);
    assert.ok(mock.state.calls.redeem >= 1);
    assert.ok(mock.state.calls.profileKeys.includes('ou_dev1'));
    assert.equal(mock.state.calls.roleReport.length, 1);
    assert.deepEqual(mock.state.calls.roleReport[0].accounts, [
      { identityKey: 'ou_dev1', roles: ['系统管理员'], dept: '信息化管理' },
    ]);
    const devCookie = cookieOf(loginDev);
    assert.match(devCookie, /^uw_pack_sid=/);
    const meDev = await request('/api/hub/me', { headers: { cookie: devCookie } });
    assert.equal(meDev.status, 200);
    assert.equal(meDev.json.identity.identityKey, 'ou_dev1');

    // 角色映射：super→管理员，onlyview→只读，grant→按岗位细分（生产主管→主管）
    const loginSuper = await login(mock.issueTicket('ou_super').token);
    assert.equal(loginSuper.json.identity.roleCode, 'admin');
    const loginView = await login(mock.issueTicket('ou_view').token);
    assert.equal(loginView.json.identity.roleCode, 'viewer');
    assert.deepEqual(loginView.json.identity.roles, ['只读']);
    const loginGrant = await login(mock.issueTicket('ou_grant').token);
    assert.equal(loginGrant.json.identity.roleCode, 'manager');
    assert.deepEqual(loginGrant.json.identity.roles, ['主管']);

    // 签名无效 → 400 + P4，不调用 redeem
    const redeemBefore = mock.state.calls.redeem;
    const sigStart = tDev.token.lastIndexOf('.') + 1;
    // 改签名段第一个字符：整 6 位都参与解码，避免只改 base64url 末位填充位导致解码字节不变
    const tampered = `${tDev.token.slice(0, sigStart)}${tDev.token[sigStart] === 'A' ? 'B' : 'A'}${tDev.token.slice(sigStart + 1)}`;
    const badSig = await login(tampered);
    assert.equal(badSig.status, 400);
    assert.equal(badSig.json.p4, true);
    assert.equal(badSig.json.step, 'P4');
    assert.equal(mock.state.calls.redeem, redeemBefore, '离线验签失败不应调用 redeem');

    // 已兑换 → 409 + P4
    const replay = await login(tDev.token);
    assert.equal(replay.status, 409);
    assert.equal(replay.json.p4, true);

    // 离线过期 → 410 + P4
    const tExpired = mock.issueTicket('ou_dev1', { iat: Math.floor(Date.now() / 1000) - 120, exp: Math.floor(Date.now() / 1000) - 10 });
    const expired = await login(tExpired.token);
    assert.equal(expired.status, 410);
    assert.equal(expired.json.p4, true);

    // redeem 返回 410 / 400 → 原样拒绝并 P4
    const t410 = mock.issueTicket('ou_dev1');
    mock.state.ticketStatus.set(t410.payload.jti, 410);
    const r410 = await login(t410.token);
    assert.equal(r410.status, 410);
    assert.equal(r410.json.p4, true);
    const t400 = mock.issueTicket('ou_dev1');
    mock.state.ticketStatus.set(t400.payload.jti, 400);
    const r400 = await login(t400.token);
    assert.equal(r400.status, 400);
    assert.equal(r400.json.p4, true);

    // profile 403 / 404 → 拒绝并 P4
    const t403 = mock.issueTicket('ou_denied');
    const r403 = await login(t403.token);
    assert.equal(r403.status, 403);
    assert.equal(r403.json.p4, true);
    const t404 = mock.issueTicket('ou_missing');
    const r404 = await login(t404.token);
    assert.equal(r404.status, 404);
    assert.equal(r404.json.p4, true);

    // 停用账号不得登录
    const tDisabled = mock.issueTicket('ou_disabled');
    const rDisabled = await login(tDisabled.token);
    assert.equal(rDisabled.status, 403);
    assert.equal(rDisabled.json.p4, true);

    // 临时账号先登录（后续每日全量验证离职冻结）
    const loginTemp = await login(mock.issueTicket('ou_temp').token);
    assert.equal(loginTemp.status, 200);
    const tempCookie = cookieOf(loginTemp);
    assert.equal((await request('/api/hub/me', { headers: { cookie: tempCookie } })).status, 200);

    // ---------- 5) 每日全量：分页、覆盖式映射、角色回传、幂等 ----------
    const sync1 = await request('/api/hub/daily-sync', { method: 'POST', headers: auth });
    assert.equal(sync1.status, 200, JSON.stringify(sync1.json));
    assert.equal(sync1.json.fetched, 6);
    assert.ok(sync1.json.pages >= 3, '批量和应分页拉取');
    assert.equal(sync1.json.roleReport.ok, true);
    assert.equal(sync1.json.roleReport.accepted >= 1, true);
    const state1 = await request('/api/hub/state', { headers: auth });
    assert.equal(state1.status, 200);
    const ids1 = state1.json.identities.map((x) => x.identityKey).sort();
    assert.deepEqual(ids1, ['ou_dev1', 'ou_disabled', 'ou_grant', 'ou_super', 'ou_temp', 'ou_view']);
    const disabledRec = state1.json.identities.find((x) => x.identityKey === 'ou_disabled');
    assert.equal(disabledRec.frozen, true);
    assert.deepEqual(disabledRec.roles, []);
    const accepted1 = sync1.json.roleReport.accepted;
    const tokenCallsBefore = mock.state.calls.token;

    const sync2 = await request('/api/hub/daily-sync', { method: 'POST', headers: auth });
    assert.equal(sync2.status, 200);
    assert.equal(sync2.json.fetched, 6);
    assert.equal(sync2.json.roleReport.accepted, accepted1, '重跑幂等：回传条数一致');
    assert.equal(mock.state.calls.token, tokenCallsBefore, '服务令牌应缓存复用，不为每次请求重新换票');
    const state2 = await request('/api/hub/state', { headers: auth });
    assert.deepEqual(
      state2.json.identities.map((x) => `${x.identityKey}:${x.roleCode}:${x.frozen}`).sort(),
      state1.json.identities.map((x) => `${x.identityKey}:${x.roleCode}:${x.frozen}`).sort(),
      '重跑幂等：身份映射一致',
    );

    // 离职：从 Hub 批量清单移除后，每日全量后旧本地会话被冻结
    mock.state.profiles.delete('ou_temp');
    const sync3 = await request('/api/hub/daily-sync', { method: 'POST', headers: auth });
    assert.equal(sync3.status, 200);
    assert.equal(sync3.json.fetched, 5);
    assert.equal(sync3.json.removed, 1);
    assert.equal((await request('/api/hub/me', { headers: { cookie: tempCookie } })).status, 401);

    // ---------- 6) 本地角色变更 → 即时全量回传 ----------
    const roleChange = await request('/api/hub/role', {
      method: 'POST',
      headers: { cookie: devCookie },
      body: { identityKey: 'ou_grant', roleCode: 'warehouse' },
    });
    assert.equal(roleChange.status, 200, JSON.stringify(roleChange.json));
    assert.deepEqual(roleChange.json.identity.roles, ['仓储员']);
    assert.equal(roleChange.json.roleReport.ok, true);
    const lastReport = mock.state.calls.roleReport[mock.state.calls.roleReport.length - 1];
    assert.ok(lastReport.accounts.some((a) => a.identityKey === 'ou_grant' && a.roles[0] === '仓储员'));
    // 非管理员不能改本地角色
    const deniedRole = await request('/api/hub/role', {
      method: 'POST',
      headers: { cookie: cookieOf(loginView) },
      body: { identityKey: 'ou_grant', roleCode: 'admin' },
    });
    assert.equal(deniedRole.status, 403);

    // 覆盖式映射：本地手动改角色后再次登录，必须按最新 profile 重新推导，旧本地角色无残留
    const reloginGrant = await login(mock.issueTicket('ou_grant').token);
    assert.equal(reloginGrant.status, 200);
    assert.equal(reloginGrant.json.identity.roleCode, 'manager', '重登应按 profile 覆盖上一次本地手动角色（warehouse → manager）');
    assert.deepEqual(reloginGrant.json.identity.roles, ['主管']);

    // ---------- 7) 已勾源代理调用（经 Hub） ----------
    const proxy = await request('/api/hub/proxy/kingdee/orders?since=0', { headers: { cookie: devCookie } });
    assert.equal(proxy.status, 200);
    assert.equal(proxy.json.data[0].src, 'kingdee');
    assert.equal(mock.state.calls.proxy.length, 1);
    assert.equal(mock.state.calls.proxy[0].query, '?since=0');

    // ---------- 8) 首页 /#ticket= 验票页面 ----------
    const home = await request('/');
    assert.equal(home.status, 200);
    assert.match(home.headers.get('content-type') || '', /text\/html/);
    assert.match(home.text, /#ticket=/);
    assert.match(home.text, /P4/);
  } finally {
    await adapter.close();
    await mock.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('每日 02:00 定时计算（本地时区）', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-adapter-sched-'));
  const adapter = createAdapter({
    hubBase: 'http://127.0.0.1:1',
    systemId: 'uw-pack-mes',
    clientId: 'uw-pack-mes',
    clientSecret: 'x',
    stateFile: path.join(tmpDir, 'state.json'),
    dailySyncHour: 2,
    dailySyncMinute: 0,
    logger: quietLogger,
    disableScheduler: true,
  });
  try {
    const before = new Date(2026, 11, 25, 1, 30, 0, 0);
    assert.equal(adapter.msUntilNextDaily(before), 30 * 60 * 1000);
    const after = new Date(2026, 11, 25, 3, 0, 0, 0);
    assert.equal(adapter.msUntilNextDaily(after), 23 * 60 * 60 * 1000);
    const exact = new Date(2026, 11, 25, 2, 0, 0, 0);
    assert.equal(adapter.msUntilNextDaily(exact), 24 * 60 * 60 * 1000);
  } finally {
    await adapter.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});