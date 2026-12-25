# uw-pack-mes 集成中心适配器

独立、零第三方依赖的 Node 22 ESM 服务，供集成中心沙箱探活、游标增量拉取、写入，以及验证平台身份链路。不连接 MES 数据库，不改 MES 业务表（37 张表保持不变）。

## 启动

```powershell
# 仓库根目录（读取根 .env 中的 HUB_* 凭据；.env 已被 gitignore）
npm start
# 或指定端口 / 关闭每日定时器
$env:PORT='3188'; $env:HUB_DAILY_SYNC_ENABLED='false'; node apps/hub-adapter/server.mjs
```

本机默认监听 `0.0.0.0:8080`；容器部署按平台口径固定监听 `3000`（`docker-compose.yml` 的 `PORT=3000` 写死）。健康检查 `GET /healthz` → `200 {"ok":true}`（不查库、不访问 Hub/JWKS）。

## 接口清单

| 接口 | 说明 |
| --- | --- |
| `GET /healthz` | 探活，原始 200 `{"ok":true}` |
| `GET /integrations/uw-pack-mes/{entity}?since=&limit=` | 游标增量（同时兼容 `cursor=` / `lastModifiedAtFrom=` / `createdAtFrom=`）；返回 `{data:[...], total, entity, cursor, nextCursor, hasMore}`；`cursor` 始终非空且每页推进（即使无更多数据也换新值）；`limit` 默认 50、上限 500 |
| `POST /integrations/uw-pack-mes/{entity}` | 写入任意 JSON 对象（容忍任意未知字段），返回 `{id, entity, cursor, createdAt, updatedAt}` |
| `GET /#ticket=<ticket>` | 验票页：先 Hub JWKS Ed25519 离线验签（60 秒内有效），再 POST `{HUB_BASE}/api/v1/tickets/redeem` 核对 `sub/sys/appCount`，然后单拉 `accounts/{key}/profile`，落本地映射、即时 `role-report`、签发 HMAC 签名 HttpOnly Cookie `uw_pack_sid`；失败跳 `/#p4` |
| `GET /api/hub/me` | 当前本地会话身份（Cookie） |
| `POST /api/hub/logout` | 清除本地 Cookie 会话 |
| `POST /api/hub/role` | 管理员会话或服务令牌：修改本地角色并立即全量回传 `role-report` |
| `POST /api/hub/daily-sync` | 管理员会话或服务令牌：`profile-batch` 分页全量覆盖本地映射后全量 `role-report`（每日 02:00 自动执行） |
| `GET /api/hub/state` | 管理员会话或服务令牌：查看本地映射与最近同步结果（不含令牌） |
| `GET/POST /api/hub/proxy/{src}/{entity}` | 只经 Hub 数据源代理（不直连金蝶/WMS）；当前应用仅授权并启用 `kingdee`（读），WMS 读/写不勾选、不启用 |

### 管道接口鉴权口径

按平台 `docs/adapter-spec.md` §3.1（探针 runner 直连应用、不带 hub token），`/integrations/uw-pack-mes/{entity}` 对直连不强制 `x-service-token`；负路径 401/403（无 token、未勾方向等）由 Hub 代理层验证。这样 PRD A 块旧自检里的“应用侧无 token 期望 401”与探针实际实现存在差异，**以探针实现为准**（若应用侧加 token 校验，探针会失败）。

## 身份与角色映射

- 全局角色 `onlyview` → 本地 `viewer`（只读）。
- `super` 或 `standing.developer=true` → 本地 `admin`（系统管理员）。
- `standing.grant=true` → 按 profile 的 title/dept 关键词推断主管/班组长/品质/仓储/统计员，未命中为员工；`title` 当前 Hub profile 可能为 null，可在本地页面管理员调整。
- 其他 → `viewer`。
- 账号停用/离职：`profile-batch` 不再返回则从映射移除；返回但非 `active` 则标记冻结并清空角色，旧会话立即失效。

## 错误码

`AUTH-1001` 服务令牌缺失/无效；`AUTH-1003` profile 403；`AUTH-1004` 账号不存在/冻结；`AUTH-1400` 票据 claims 或签名无效；`AUTH-1410` 票据离线过期；`AUTH-1409` 票据重放；`INTEG-2013` 请求体校验失败；`INTEG-2010` 未找到。

## 环境变量

见根 `.env.example` 的「集成中心」段。凭据只放本地 `.env`，不要写入代码、README 或提交。

## 测试

```powershell
npm run test:hub-adapter
# 等价于：node --test apps/hub-adapter/test/mock-hub-e2e.mjs
```

测试使用本地 mock Hub，覆盖：healthz、管道直连无 token 可访问、游标分页 / `cursor=` 别名 / cursor 每页推进与实体隔离、正常验票/登录/映射/回传/Cookie、super/onlyview/grant 映射、篡改签名、重放 409、离线过期 410、redeem 410/400、profile 403/404、停用账号、每日分页/幂等/令牌缓存、离职冻结会话、本地角色变更即时回传、非管理员 403、kingdee 代理、页面含 `#ticket=` 与 `P4`。

## 部署

- 根目录 `Dockerfile`：仅打包 `apps/hub-adapter`（零依赖、无需构建），容器固定监听 3000。
- 根目录 `docker-compose.yml`：`app` 服务、固定容器名 `${HUB_SYSTEM_ID}`、不写 `ports:`、`env_file: .env`、`HUB_STATE_FILE=/app/data/state.json`、数据卷 `./data:/app/data`。
- `scripts/deploy.sh`：按集成中心部署机五步骨架（`git fetch/reset → npm run check:hub → build → docker compose up -d --build → deploy-report`，成败都回调）。`package.json` 新增 `check:hub` / `build:server` / `deploy`；`build:server` 为零依赖适配器空构建，供脚本在 monorepo `build` 不可用时兜底。
- 轻状态文件默认在 `apps/hub-adapter/data/state.json`（已 gitignore）；容器内由 `HUB_STATE_FILE` 指向持久卷 `/app/data/state.json`。

## 当前未完成的外部依赖（需平台管理员处理）

1. **契约包版本不一致**：平台 `GET {HUB_BASE}/meta` 当前 `contractVersion=contract-r7`（`compatibleSince=contract-r7`，WMS 拆源破坏性变更），开工包 rev3 仍锚 `contract-r6`，而 GitHub `OneLeapHub/contracts` 当前只有 `main`（r3）与 tag `contract-r2`/`contract-r3`，没有 r6/r7。平台审计里 `contract_git_sync` 报 `contracts 目录不是 git 仓库`；需管理员在集成中心「契约版本」页修复并点「同步契约仓（commit + tag + push）」到 r7，之后才能把 `contracts/` 装包并运行 `npm run check:hub`。**禁止自造或手改 `contracts/` 三个标准文件。**
2. **部署仓库/分支未提供**：`OneLeapHub` 组织当前只有 `zhisu-prod`、`scaffold`、`contracts` 三个仓库，`uw-pack-mes` 仓库不存在；当前 GitHub 账号 `yzjdjj114` 在组织内没有建仓入口，本地仓库也尚无 remote。需管理员提供部署仓库地址与部署分支名（或创建仓库并授权），并确认部署机 checkout 目录/回调。
3. **数据源授权（已确认）**：集成中心应用详情 `appSources` 只勾选 `kingdee`（`can_read=true`）；`wms-read`、`wms-write` 均为 `can_read=false, can_write=false`，按用户要求**不勾选、不进行 WMS 读写**。