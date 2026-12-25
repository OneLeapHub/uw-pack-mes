import crypto from 'node:crypto';

const b64urlJson = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');

export class JwtVerifyError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'JwtVerifyError';
    this.code = code;
  }
}

export class HubClient {
  /**
   * @param {ReturnType<import('./config.mjs').buildConfig>} config
   */
  constructor(config) {
    this.config = config;
    this.logger = config.logger ?? console;
    /** @type {{ token: string, expiresAt: number } | null} */
    this.tokenCache = null;
    this.tokenInFlight = null;
    this.jwksCache = null;
    this.jwksInFlight = null;
    this.stats = { tokenRequests: 0, jwksRequests: 0, hubRequests: 0 };
  }

  async fetchWithTimeout(url, init = {}) {
    this.stats.hubRequests += 1;
    const signal = AbortSignal.timeout(this.config.fetchTimeoutMs);
    return fetch(url, { ...init, signal });
  }

  async readBody(res) {
    const text = await res.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return { raw: text };
    }
  }

  /** 缓存复用服务令牌；并发请求合并为一次换票 */
  async getServiceToken(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && this.tokenCache && now < this.tokenCache.expiresAt - 30_000) {
      return this.tokenCache.token;
    }
    if (this.tokenInFlight) return this.tokenInFlight;
    this.tokenInFlight = (async () => {
      this.stats.tokenRequests += 1;
      const res = await this.fetchWithTimeout(`${this.config.hubBase}/api/v1/integrations/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
        }),
      });
      const body = await this.readBody(res);
      if (!res.ok || !body || typeof body.access_token !== 'string') {
        const err = new Error(`换取集成中心服务令牌失败：HTTP ${res.status}`);
        err.status = res.status;
        err.body = body;
        throw err;
      }
      const expiresIn = Number(body.expires_in ?? 0);
      const ttlMs = (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 900) * 1000;
      this.tokenCache = { token: body.access_token, expiresAt: Date.now() + ttlMs };
      return this.tokenCache.token;
    })().finally(() => {
      this.tokenInFlight = null;
    });
    return this.tokenInFlight;
  }

  /** 带 x-service-token 调用 Hub；401 时刷新一次令牌重试 */
  async callWithServiceToken(method, path, { query, body } = {}) {
    const url = new URL(`${this.config.hubBase}${path}`);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
      }
    }
    let token = await this.getServiceToken();
    const doRequest = async (tok) => {
      const init = {
        method,
        headers: { 'x-service-token': tok, accept: 'application/json' },
      };
      if (body !== undefined) {
        init.headers['content-type'] = 'application/json';
        init.body = JSON.stringify(body);
      }
      const res = await this.fetchWithTimeout(url, init);
      const parsed = await this.readBody(res);
      return { status: res.status, body: parsed };
    };
    let result = await doRequest(token);
    if (result.status === 401) {
      token = await this.getServiceToken(true);
      result = await doRequest(token);
    }
    return result;
  }

  async getJwks(forceRefresh = false) {
    if (!forceRefresh && this.jwksCache && Date.now() - this.jwksCache.fetchedAt < 5 * 60_000) {
      return this.jwksCache.keys;
    }
    if (this.jwksInFlight) return this.jwksInFlight;
    this.jwksInFlight = (async () => {
      this.stats.jwksRequests += 1;
      const res = await this.fetchWithTimeout(`${this.config.hubBase}/.well-known/jwks.json`, {
        headers: { accept: 'application/json' },
      });
      const body = await this.readBody(res);
      if (!res.ok || !body || !Array.isArray(body.keys)) {
        throw new JwtVerifyError('JWKS_UNAVAILABLE', `获取集成中心 JWKS 失败：HTTP ${res.status}`);
      }
      const keys = new Map();
      for (const jwk of body.keys) {
        if (!jwk || jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || typeof jwk.x !== 'string') continue;
        try {
          const keyObject = crypto.createPublicKey({ key: jwk, format: 'jwk' });
          if (jwk.kid) keys.set(String(jwk.kid), keyObject);
          // 无 kid 的单钥场景兜底
          if (!keys.has('')) keys.set('', keyObject);
        } catch {
          // 忽略不可解析的 key
        }
      }
      if (keys.size === 0) throw new JwtVerifyError('JWKS_UNAVAILABLE', 'JWKS 中没有可用的 Ed25519 公钥');
      this.jwksCache = { keys, fetchedAt: Date.now() };
      return keys;
    })().finally(() => {
      this.jwksInFlight = null;
    });
    return this.jwksInFlight;
  }

  /**
   * 离线验证 Hub 签发的 EdDSA JWT。
   * @param {string} token
   * @param {{ maxTtlSeconds?: number }} [opts] 票据传 60，服务令牌不限制 TTL
   */
  async verifyJwt(token, opts = {}) {
    if (typeof token !== 'string' || token.trim() === '') {
      throw new JwtVerifyError('MALFORMED', '令牌为空');
    }
    const parts = token.trim().split('.');
    if (parts.length !== 3) throw new JwtVerifyError('MALFORMED', '令牌格式不合法');
    const [headerB64, payloadB64, sigB64] = parts;
    let header;
    let payload;
    try {
      header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
      payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    } catch {
      throw new JwtVerifyError('MALFORMED', '令牌编码不合法');
    }
    if (!header || header.alg !== 'EdDSA') {
      throw new JwtVerifyError('BAD_SIGNATURE', '令牌签名算法不受支持');
    }
    const kid = header.kid ? String(header.kid) : '';
    let keys = await this.getJwks(false);
    let key = keys.get(kid) ?? (kid === '' ? keys.get('') : undefined);
    if (!key) {
      keys = await this.getJwks(true);
      key = keys.get(kid) ?? (kid === '' ? keys.get('') : undefined);
    }
    if (!key) throw new JwtVerifyError('BAD_SIGNATURE', '令牌签名公钥不存在');
    const signature = Buffer.from(sigB64, 'base64url');
    const valid = crypto.verify(null, Buffer.from(`${headerB64}.${payloadB64}`), key, signature);
    if (!valid) throw new JwtVerifyError('BAD_SIGNATURE', '令牌签名无效');

    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
      throw new JwtVerifyError('BAD_SIGNATURE', '令牌缺少有效期');
    }
    if (payload.exp <= nowSec) throw new JwtVerifyError('EXPIRED', '令牌已过期');
    const maxTtl = opts.maxTtlSeconds;
    if (maxTtl && maxTtl > 0) {
      const iat = typeof payload.iat === 'number' ? payload.iat : nowSec;
      if (payload.exp - iat > maxTtl + 5 || payload.exp - nowSec > maxTtl + 5) {
        throw new JwtVerifyError('BAD_TTL', '令牌有效期超过允许范围');
      }
    }
    return payload;
  }

  /** 校验外部调用的 x-service-token：Hub EdDSA 验签 + sub 必须是本系统 */
  async verifyServiceToken(token) {
    const payload = await this.verifyJwt(token);
    if (payload.sub !== this.config.systemId) {
      throw new JwtVerifyError('BAD_SUB', '服务令牌不属于本系统');
    }
    return payload;
  }

  async redeemTicket(ticket) {
    const res = await this.fetchWithTimeout(`${this.config.hubBase}/api/v1/tickets/redeem`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ ticket }),
    });
    return { status: res.status, body: await this.readBody(res) };
  }

  async fetchProfile(identityKey) {
    return this.callWithServiceToken(
      'GET',
      `/api/v1/integrations/${encodeURIComponent(this.config.systemId)}/accounts/${encodeURIComponent(identityKey)}/profile`,
    );
  }

  async fetchProfileBatch(cursor = '', limit = 200) {
    const safeLimit = Math.max(1, Math.min(500, Number(limit) || 200));
    return this.callWithServiceToken(
      'GET',
      `/api/v1/integrations/${encodeURIComponent(this.config.systemId)}/accounts/profile-batch`,
      { query: { cursor, limit: safeLimit } },
    );
  }

  async reportRoles(accounts) {
    const reportedAt = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const result = await this.callWithServiceToken(
      'POST',
      `/api/v1/integrations/${encodeURIComponent(this.config.systemId)}/role-report`,
      { body: { accounts, reportedAt } },
    );
    return { ...result, reportedAt };
  }

  /** 外部数据统一走 Hub 代理，禁止直连金蝶 / WMS */
  async proxyRequest(method, src, entity, { query, body } = {}) {
    return this.callWithServiceToken(
      method,
      `/api/v1/integrations/${encodeURIComponent(src)}/${encodeURIComponent(entity)}`,
      { query, body },
    );
  }
}

export function signTestJwt(privateKey, kid, payload) {
  const header = b64urlJson({ alg: 'EdDSA', typ: 'JWT', kid });
  const body = b64urlJson(payload);
  const sig = crypto.sign(null, Buffer.from(`${header}.${body}`), privateKey).toString('base64url');
  return `${header}.${body}.${sig}`;
}