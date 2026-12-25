import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const ROLE_LABELS = Object.freeze({
  admin: '系统管理员',
  manager: '主管',
  statistician: '统计员',
  warehouse: '仓储员',
  quality: '品质员',
  leader: '班组长',
  worker: '员工',
  viewer: '只读',
});
export const ROLE_CODES = Object.freeze(Object.keys(ROLE_LABELS));

/**
 * 身份 → 应用内角色映射规则（本地语义由本系统定义）：
 * - platform_admin_super → 系统管理员
 * - standing.developer=true → 系统管理员（应用内最高权限）
 * - platform_admin_onlyview → 只读
 * - standing.grant=true → 按本地角色表细分；未指定时按飞书岗位/部门关键词推断，默认员工
 * - 其他授权行账号 → 只读
 */
export function inferRoleCode(profile) {
  const globalRole = profile?.globalRole ?? '';
  const standing = profile?.standing ?? {};
  if (globalRole === 'platform_admin_onlyview') return 'viewer';
  if (globalRole === 'platform_admin_super' || standing.developer === true) return 'admin';
  if (standing.grant === true) {
    const hint = `${profile?.feishu?.title ?? ''} ${profile?.feishu?.dept ?? ''}`;
    if (/主管|经理|厂长/.test(hint)) return 'manager';
    if (/班长|组长|线长/.test(hint)) return 'leader';
    if (/品质|质检|质量/.test(hint)) return 'quality';
    if (/仓库|仓储|库房|物流/.test(hint)) return 'warehouse';
    if (/统计|计划|文员/.test(hint)) return 'statistician';
    return 'worker';
  }
  return 'viewer';
}

const nowIso = () => new Date().toISOString();

export class AdapterStore {
  constructor(filePath) {
    this.filePath = filePath;
    this.state = null;
  }

  _emptyState() {
    return {
      version: 1,
      identities: {},
      entities: {},
      meta: { lastSyncAt: null, lastRoleReport: null },
    };
  }

  load() {
    if (this.state) return this.state;
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        this.state = {
          ...this._emptyState(),
          ...parsed,
          identities: parsed.identities && typeof parsed.identities === 'object' ? parsed.identities : {},
          entities: parsed.entities && typeof parsed.entities === 'object' ? parsed.entities : {},
          meta: { ...this._emptyState().meta, ...(parsed.meta ?? {}) },
        };
      } else {
        this.state = this._emptyState();
      }
    } catch {
      this.state = this._emptyState();
    }
    return this.state;
  }

  save() {
    const state = this.load();
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  /** 根据 Hub profile 构造/更新本地轻映射；仅存 identity_key ↔ 角色，不存账号密码会话 */
  _buildIdentity(profile, previous) {
    const identityKey = String(profile?.identityKey ?? '').trim();
    if (!identityKey) throw new Error('profile 缺少 identityKey');
    const status = typeof profile.status === 'string' && profile.status ? profile.status : 'unknown';
    const active = status === 'active';
    const previousLocalRole =
      previous?.localRoleCode && ROLE_CODES.includes(previous.localRoleCode) && active
        ? previous.localRoleCode
        : null;
    const roleCode = active ? previousLocalRole || inferRoleCode(profile) : null;
    return {
      identityKey,
      displayName: profile.displayName ?? identityKey,
      globalRole: profile.globalRole ?? '',
      standing: {
        developer: profile.standing?.developer === true,
        grant: profile.standing?.grant === true,
      },
      status,
      dept: profile.feishu?.dept ?? null,
      title: profile.feishu?.title ?? null,
      roleCode,
      roles: roleCode ? [ROLE_LABELS[roleCode]] : [],
      localRoleCode: previousLocalRole,
      frozen: !active,
      updatedAt: nowIso(),
    };
  }

  upsertProfile(profile) {
    const state = this.load();
    const key = String(profile?.identityKey ?? '').trim();
    if (!key) throw new Error('profile 缺少 identityKey');
    const record = this._buildIdentity(profile, state.identities[key]);
    state.identities[key] = record;
    this.save();
    return record;
  }

  /** 每日全量：按 profile-batch 结果覆盖式重写映射；未返回账号直接移出（本地会话随即失效） */
  replaceAllFromBatch(accounts) {
    const state = this.load();
    const previous = state.identities;
    const next = {};
    let frozen = 0;
    for (const profile of accounts) {
      const key = String(profile?.identityKey ?? '').trim();
      if (!key) continue;
      const record = this._buildIdentity(profile, previous[key]);
      if (record.frozen) frozen += 1;
      next[key] = record;
    }
    const removed = Object.keys(previous).filter((k) => !(k in next));
    state.identities = next;
    this.save();
    return {
      records: Object.values(next),
      active: Object.values(next).filter((r) => !r.frozen && r.roles.length > 0).length,
      frozen,
      removed,
    };
  }

  setLocalRole(identityKey, roleCode) {
    const state = this.load();
    const rec = state.identities[identityKey];
    if (!rec) {
      const err = new Error('本地无该 identityKey 映射');
      err.code = 'NOT_FOUND';
      throw err;
    }
    if (rec.frozen || rec.status !== 'active') {
      const err = new Error('账号已停用或已离职，禁止分配角色');
      err.code = 'FROZEN';
      throw err;
    }
    if (!ROLE_CODES.includes(roleCode)) {
      const err = new Error('roleCode 不合法');
      err.code = 'BAD_ROLE';
      throw err;
    }
    rec.localRoleCode = roleCode;
    rec.roleCode = roleCode;
    rec.roles = [ROLE_LABELS[roleCode]];
    rec.updatedAt = nowIso();
    this.save();
    return rec;
  }

  getIdentity(identityKey) {
    return this.load().identities[identityKey] ?? null;
  }

  listIdentities() {
    return Object.values(this.load().identities).sort((a, b) =>
      a.identityKey.localeCompare(b.identityKey),
    );
  }

  /** 回传快照只包含在职有角色的账号；停用/离职不进入新快照（全量覆盖即清空） */
  reportAccounts() {
    return this.listIdentities()
      .filter((r) => r.status === 'active' && !r.frozen && r.roles.length > 0)
      .map((r) => ({
        identityKey: r.identityKey,
        roles: [...r.roles],
        dept: r.dept ?? '',
      }));
  }

  setLastSync(summary) {
    const state = this.load();
    state.meta.lastSyncAt = nowIso();
    state.meta.lastSync = summary;
    this.save();
  }

  setLastRoleReport(info) {
    const state = this.load();
    state.meta.lastRoleReport = { ...info, at: nowIso() };
    this.save();
  }

  // ---------- 通用实体游标存储（适配器自带，不依赖 MES 数据库） ----------

  _entityBucket(entity) {
    const state = this.load();
    if (!state.entities[entity] || !Array.isArray(state.entities[entity].rows)) {
      state.entities[entity] = { seq: 0, rows: [] };
    }
    return state.entities[entity];
  }

  appendEntity(entity, payload) {
    const bucket = this._entityBucket(entity);
    const now = nowIso();
    const providedId =
      payload && typeof payload.id === 'string' && payload.id.trim() ? payload.id.trim() : null;
    const id = providedId || `${entity}-${crypto.randomUUID()}`;
    const existing = providedId ? bucket.rows.find((r) => r.id === id) : null;
    bucket.seq += 1;
    if (existing) {
      existing.seq = bucket.seq;
      existing.payload = payload;
      existing.updatedAt = now;
      this.save();
      return { ...existing, bucketSeq: bucket.seq };
    }
    const row = {
      id,
      seq: bucket.seq,
      payload,
      createdAt: now,
      updatedAt: now,
    };
    bucket.rows.push(row);
    this.save();
    return { ...row, bucketSeq: bucket.seq };
  }

  queryEntity(entity, sinceRaw, limitRaw) {
    const bucket = this._entityBucket(entity);
    const limit = Math.max(1, Math.min(500, Number.isFinite(limitRaw) ? Math.floor(limitRaw) : 50));
    let sinceSeq = -Infinity;
    let sinceDate = null;
    let incomingStamp = 0;
    const since = sinceRaw === null || sinceRaw === undefined ? '' : String(sinceRaw).trim();
    if (since === '' || since === '0') {
      sinceSeq = 0;
    } else if (/^v\d+:/.test(since)) {
      // 探针/平台游标形如 v1:<seq>:<stamp>；stamp 只用于保证“每页都换一个新 cursor”
      const parts = since.split(':');
      if (parts.length < 3 || !/^\d+$/.test(parts[1]) || !/^\d+$/.test(parts[2])) {
        const err = new Error('cursor 游标不合法');
        err.code = 'BAD_SINCE';
        throw err;
      }
      sinceSeq = Number(parts[1]);
      incomingStamp = Number(parts[2]);
    } else if (/^-?\d+$/.test(since)) {
      sinceSeq = Number(since);
    } else {
      const t = Date.parse(since);
      if (Number.isNaN(t)) {
        const err = new Error('since 游标不合法');
        err.code = 'BAD_SINCE';
        throw err;
      }
      sinceDate = t;
    }
    const matched = bucket.rows
      .filter((row) =>
        sinceDate === null ? row.seq > sinceSeq : Date.parse(row.updatedAt) > sinceDate,
      )
      .sort((a, b) => a.seq - b.seq);
    const page = matched.slice(0, limit);
    const hasMore = matched.length > limit;
    const lastSeq = page.length > 0 ? page[page.length - 1].seq : null;
    const nextSeq = lastSeq !== null ? lastSeq : bucket.seq;
    // 即使没有更多数据，也要推进 cursor 的 stamp，保证与上一页 cursor 不相等
    const stamp = Math.max(Date.now(), incomingStamp + 1, (this._lastCursorStamp ?? 0) + 1);
    this._lastCursorStamp = stamp;
    const nextCursor = `v1:${nextSeq}:${stamp}`;
    const items = page.map((row) => {
      const base =
        row.payload && typeof row.payload === 'object' && !Array.isArray(row.payload)
          ? row.payload
          : { value: row.payload };
      return {
        ...base,
        id: row.id,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        cursor: String(row.seq),
      };
    });
    return {
      data: items,
      total: matched.length,
      nextCursor,
      hasMore,
    };
  }

  updateMetaRoleReport(roleReport) {
    this.setLastRoleReport({
      accepted: roleReport.accepted ?? 0,
      ok: roleReport.ok !== false,
      error: roleReport.error ?? null,
    });
  }
}