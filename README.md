# MES 生产执行系统 v0.5（干净重建工程）

> 项目目录：`D:\奇行种\mes-v05-clean`　目标库：`mes_v05`（开发）/ `mes_v05_test`（测试）
> 唯一视觉与业务基准：`reference/v0.5-原型与源文件/MES主链原型-v0.5.html` 与 `v0.5-src/`
> 基线契约：`docs/00-v0.5新基线文档/`（01 需求梳理、02 PRD、03 技术选型、04 总体架构、05 数据库表结构、06 开发进度与文档索引）

## 目录

```text
apps/api     NestJS 11 + Prisma 6 + MySQL 8（/api/v1，端口 3000）
apps/web     Vue 3.5 + Vite 6 + TS + Pinia，PC/H5 双入口（入口：pc.html、h5.html）
deploy       Dockerfile.api / Dockerfile.nginx / nginx.conf / docker-compose.yml
docs         00-v0.5新基线文档（契约）+ 02-视觉验收 + 05-API契约（Markdown + OpenAPI 3.0.3）
reference    只读 v0.5 原型与源文件（禁止改动）
```

## 本地启动

```bash
pnpm install
cp .env.example apps/api/.env          # 按需修改 DATABASE_URL
pnpm prisma:generate
pnpm prisma:migrate                    # 应用 0001_init 初始迁移
pnpm prisma:seed                       # 写入 v0.5 演示种子（仅开发/沙盒）
pnpm dev:api                           # http://127.0.0.1:3000/api/v1/health
pnpm dev:web                           # http://127.0.0.1:5173/ （PC）与 /h5.html （H5）
```

## 本地演示环境（产线体验）

需要一台 Windows 笔记本当服务端、手机同局域网访问 H5 时，使用一键脚本（自动构建并启动 API、固定演示时钟 2026-12-15 09:00、启动对局域网开放的 Web）：

```powershell
cd D:\奇行种\mes-v05-clean
pwsh -ExecutionPolicy Bypass -File scripts\reset-local-demo.ps1   # 备份当前库并重置到干净演示基线
pwsh -ExecutionPolicy Bypass -File scripts\start-local-demo.ps1   # 启动 MySQL（如未运行）+ API 3000 + Web 5173
pwsh -File scripts\stop-local-demo.ps1                            # 停止 API 与 Web，MySQL 保持运行
```

脚本会打印本机与局域网 PC/H5 地址；详细账号卡、推荐角色轮换路线、现场记录模板和常见问题见 `docs/03-本地体验/角色体验指南.md`。

## 演示账号（AUTH_MODE=mock）

| 角色 | 车间 | 工号 | 姓名 |
| --- | --- | --- | --- |
| 员工 worker | 超焊 | 1024 / 1026 / 1027 / 1028 | 李四 / 陈明 / 周强 / 黄伟 |
| 员工 worker | 板包 | 1025 / 1029 / 1030 / 1031 | 王五 / 刘洋 / 周敏 / 何军 |
| 班组长 leader | 超焊 / 板包 | 2001 / 2002 | 张三 / 郑十 |
| 品质 quality | 全车间 | 3001 | 孙七 |
| 仓储 warehouse | 全车间 | 3002 | 吴九 |
| 统计 statistician | 全车间 | 3003 | 赵六 |
| 主管 manager | 全车间 | 3004 | 周八 |
| 管理员 admin | 全局 | 9001 | 系统管理员 |

登录：`POST /api/v1/auth/mock-login` 传 `{ "employeeNo": "1024" }`（仅 AUTH_MODE=mock 可用）；登录态为 HttpOnly Cookie（`mes_v05_sid`），会话落 `sys_session`。

## API 契约与对接

- 契约文档：`docs/05-API契约/MES-v0.5-API接口契约.md`（接入方式、Cookie 鉴权、统一响应/错误码、107→118 条接口、DTO 字段、overview 结构与角色权限矩阵）。
- OpenAPI 3.0.3：`docs/05-API契约/openapi.json`；运行时公开端点 `GET http://127.0.0.1:3000/api/v1/openapi.json`（原始 OpenAPI JSON，不套统一响应包络，可直接导入 Apifox / Postman / Swagger UI）。
- 飞书文档：https://my.feishu.cn/docx/UBVQdDE2ooPlu2xVZWLcGYb1nFb
- 修改接口后重新生成：`python scripts/generate-api-contract.py`，再执行 `pnpm --filter @mes-v05/api typecheck && pnpm --filter @mes-v05/api build` 并重启 API。
- 当前仅支持 mock 登录获取 Cookie（`AUTH_MODE=mock`）；飞书 OAuth 回调仍为 501 占位，暂无独立 API Token/AppKey，正式外部机器对接前需另行设计认证。

## 集成中心适配器（uw-pack-mes）

独立、零依赖 Node 22 服务位于 `apps/hub-adapter/`，不连接 MES 数据库，不改 37 张业务表。提供 `GET /healthz`、`GET/POST /integrations/uw-pack-mes/{entity}` 与 `/#ticket=` 验票建本地会话、每日 `profile-batch` 全量同步 + `role-report` 回传、Hub 数据源代理。

```powershell
npm start                    # 默认 8080，读取根 .env 的 HUB_* 凭据
npm run test:hub-adapter     # 本地 mock Hub 端到端测试
```

详见 `apps/hub-adapter/README.md`；当前外部阻塞与真实验证结果见 `docs/01-开发进度/2026-12-25-集成中心适配器实现记录.md`。

## 里程碑进度

| 里程碑 | 状态 | 说明 |
| --- | --- | --- |
| M0 文档基线 | 已完成 | 6 份基线文档落盘 `docs/00-v0.5新基线文档/`，`reference/` 存放只读原型 |
| M1 工程骨架 | 已完成 | 单仓（pnpm workspace）、NestJS 11 API + Vue 3.5/Vite 6 双入口（pc.html / h5.html）、健康检查、演示登录、Docker 基础、typecheck/build |
| M2 数据库与主数据 | 已完成 | `mes_v05` / `mes_v05_test` 单一 `0001_init`（37 表 + 30 CHECK）、v0.5 演示 seed、管理员 PC 6 页签（产品/工序/机台线体/仓库/不良代码/变更记录）、金蝶缓存接口（mock 手动刷新） |
| M1/M2 风格返工 | 已完成 | PC 登录、`PcShell` 顶栏、管理员主数据控制台（Hero/5 KPI/6 页签/CSV 导入/修改记录/启停确认）、PC 首页壳、H5 登录与共享 `LoginPanel` 按 v0.5 原型重做；1440×900 并排对比与红框标注见 `docs/02-视觉验收/M1M2-PC/` |
| M3 员工 H5 | 已完成 | 出勤+今日任务、小时报工+次品、总报+退回重提、物料物流+返工+任务详情；后端 `worker` 模块 15 接口；H5 390×844 视觉对齐 v0.5 原型；`test:worker` 81 项断言通过 |
| M4 班组长 PC | 已完成 | 蓝主题班组长 PC（工作台/车间考勤）：排产接收、4 KPI、当前排产单工序进度、派工（板包小工序必填/最近常用词/重名拦截/紧急插单）、撤回、待确认报工确认/退回（必填原因）、本班组人员与考勤、完工结单；后端 `leader` 模块 7 接口；1440×900 对比原型；`test:leader` 145 项断言通过；37 表未改 |
| M4 车间主链（主管/统计） | 已完成 | 班组长 PC、统计 PC、主管 PC、主管 H5 均已完成（统计见 M5 统计 PC，主管见 M6/M11） |
| M5 统计 PC（车间主链第二批） | 已完成 | 统计复核（通过/退回必填原因/改数留痕/批量复核）+ 报工台账/车间考勤/台账中心 5 页签；纯 TS 多 Sheet XLSX 导出并写 `export_log`；后端 `stats` 模块 6 接口；1440×900 对比原型、红框标注与流程截图见 `docs/02-视觉验收/M5-STATS-PC/`；`test:stats` 97 项断言通过；37 表未改 |
| M6 主管 PC（车间主链第三批） | 已完成 | 主管 PC 四页签（工作台/工单池/排产单/异常处理）：排产草稿建改删、绑定工单/手动排产、下发/撤回（必填原因）、主管强制完工（必填原因/任务保护）、补绑工单（差异原因）、关闭异常、金蝶手动刷新；后端 `manager` 模块 9 接口；1440×900 对比原型、红框标注与流程截图见 `docs/02-视觉验收/M6-MANAGER-PC/`；`test:manager` 111 项断言通过；37 表未改；主管 H5 见 M11 |
| M7 仓储 PC + H5 | 已完成 | 仓储待确认（确认/驳回）、WMS 录入表批次生成与切换、差异/标已录入/批量/作废、当日与历史 6-Sheet XLSX 导出（保留 MES 原仓名、导出后 dirty 重导）、本日 8 仓流水与作废只读核对；后端 `warehouse` 模块 8 接口 + `test:warehouse` 138 项断言；H5 390×844 / PC 1440×900 对比原型、红框标注与流程拼版见 `docs/02-视觉验收/M7-WAREHOUSE/`；37 表未改；退货单属品质闭环本轮不做 |
| M8 品质 PC + H5 | 已完成 | 品质待办/首样检测双端：待接收核对（差异必填）、判定返修/报废/退回（去向/报废仓/飞书单，封存报工禁止退回）、首样检测与第 N 次复检（复检 attempts 写 `operation_log`）、记录搜索/折叠/空态；后端 `quality` 模块 4 接口 + `test:quality` 73 项断言；H5 390×844 / PC 1440×900 对比原型、红框标注、流程拼版与 walkthrough 见 `docs/02-视觉验收/M8-QUALITY/`；37 表未改；退货返工/异常闭环本轮不做 |
| M9 退货返工 / 异常闭环 | 已完成 | 品质创建退货单（同步品质异常）+ 仓储 PC/H5 确认（原物流已入 WMS 必填线下冲减结果与备注）+ 班组长返工派工 + 员工 H5 返工 + 主管关闭异常；后端 `returns` 模块 4 接口 + `test:returns` 84 项断言；全链与线下冲减边界 Playwright 走查、截图 23 张见 `docs/02-视觉验收/M9-RETURNS/`；修复主管关闭异常弹层打不开缺陷；37 表未改 |
| M10 管理员后续 | 已完成 | 管理员 PC 新增“异常代码”“人员权限”页签（7 类角色权限 + 账号新增/编辑调岗/停用启用/筛选）；变更记录新增异常代码筛选与真实 XLSX 导出 `MES_主数据变更记录.xlsx`（写 `export_log` 与 `operation_log`）；后端 master-data 新增 admin-only `/roles`、`/users`、`/change-logs/export`、`/change-logs/export-log`（工号唯一不可改、员工/班组长必选车间、管理员保护、停用/权限变更即撤销会话）；`test:admin` 61 项断言；16 张截图 + 5 张红框标注见 `docs/02-视觉验收/M10-ADMIN/`；37 表未改 |
| M11 主管 H5 | 已完成 | 主管 H5 四页签（工作台/工单池/排产单/异常处理）+ 2×2 KPI/待办分类/交期风险/车间快照 + 新建修改排产/撤回/强制完工/补绑/关闭异常底部弹层 + 二次确认；`/h5/manager` 路由与角色守卫；抽取 `useManagerWorkbench` 供 PC/H5 共用；390×844 五组原型对比差异 ≤0.5%，Playwright 走查 63/63 通过，全量 E2E 817 项全绿；对比图/流程截图/红框标注见 `docs/02-视觉验收/M11-MANAGER-H5/`；37 表未改 |
| M12 退货纠错闭环 | 已完成 | 方案 A：品质撤回/仓储驳回待确认退货单（原因必填、释放可退数量）、班组长取消待接收返工并重派、原物流选择与数量校验、不良代码启用校验、事务锁防并发超退、主管关闭异常前置校验；37 表未改；`test:returns` 扩至 132 项，全量 9 套 E2E 865 项全绿；Playwright 走查 26/26；15 张截图 + 5 张红框标注见 `docs/02-视觉验收/M12-RETURN-FIX/` |
| 管理员角色增强（产线实测前） | 已完成 | 管理员 PC 12 页签（新增系统概览、金蝶工单、金蝶同步、操作日志；默认系统概览 20 秒轮询）；6 类字典与人员账号物理删除（未引用可删、被引用或删后无启用项 409 只能停用、当前登录/最后启用管理员保护）；产品导入改真实 XLSX（`parseXlsxFirstSheet`，模板下载/导入弹层/.xlsx 5MB/200 行）；金蝶工单明细只读缓存 `kingdee_work_order_cache`（38 表）+ 每 120 秒自动同步（启动 1500 行/增量 600 行，MES 相关车间物料合并产品主数据，不覆盖手工名称/启用状态）；迁移 `0002`/`0003`；`test:admin-plus` 64 项 + 全量 10 套 E2E 929 项全绿 + 管理员 Playwright 61/61；真实 Hub 联调 1500 行/255 单/244 物料、增量 600 行 4 秒；见 `docs/01-开发进度/2026-12-26-管理员角色增强记录.md` |
| M5 仓储品质与闭环 | 已完成 | 仓储 WMS（M7）、品质次品/首样（M8）、退货返工与异常闭环（M9）均已完成 |
| API 契约与公开 OpenAPI | 已完成 | 新增 `docs/05-API契约/`（107 条路由、50 个 Schema）、公开端点 `GET /api/v1/openapi.json` 与生成脚本；typecheck/build、运行时端点、mock 登录与 401/403 实测通过；37 表未改 |
| M6 全量验收与部署 | 未开始（全角色回归已完成，沙盒部署待做） | E2E、视觉验收、Compose 沙盒 |

## 演示业务时钟

默认使用**实时北京时间**（`Asia/Shanghai`，业务日期按该时区计算）；沙箱/标准 Docker 部署已移除固定演示时钟（`docker-compose.yml` 中 `APP_FAKE_NOW` 留空，PC 顶栏时钟按服务器时间实时跳动）。

seed 写入的是原型业务日 **2026-12-15**（演示时钟 09:00，Asia/Shanghai）。自动化测试或本地固定演示（`scripts/start-local-demo.ps1` / `reset-local-demo.ps1`）才会显式设置 `APP_FAKE_NOW=2026-12-15T09:00:00+08:00`，使“今日”接口命中演示数据；不要在实时环境设置该变量。

## 验证命令

```bash
pnpm typecheck
pnpm build
# 启动 API 后（测试需设 APP_FAKE_NOW=2026-12-15T09:00:00+08:00、NODE_ENV=test）：
pnpm --filter @mes-v05/api test:e2e     # 冒烟 27 项断言（健康检查/演示登录/主数据/金蝶缓存）
pnpm --filter @mes-v05/api test:worker  # 员工 H5 81 项断言（需先 prisma:seed）
pnpm --filter @mes-v05/api test:leader  # 班组长 PC 145 项断言（需先 prisma:seed）
pnpm --filter @mes-v05/api test:stats   # 统计 PC 97 项断言（需先 prisma:seed）
pnpm --filter @mes-v05/api test:manager # 主管 PC 111 项断言（需先 prisma:seed）
pnpm --filter @mes-v05/api test:warehouse # 仓储 PC + H5 138 项断言（需先 prisma:seed）
pnpm --filter @mes-v05/api test:quality   # 品质 PC + H5 73 项断言（需先 prisma:seed）
pnpm --filter @mes-v05/api test:returns   # 退货返工 / 纠错闭环 132 项断言（需先 prisma:seed）
pnpm --filter @mes-v05/api test:admin     # 管理员后续：异常代码/人员权限/变更记录导出 61 项断言（需先 prisma:seed）
pnpm --filter @mes-v05/api test:admin-plus # 管理员增强：概览/金蝶工单与同步/删除/XLSX/操作日志 64 项断言（需先 prisma:seed）
```

员工 H5：`http://127.0.0.1:5173/h5.html`（`/h5/login` 演示账号登录，登录后进入 `/h5`；仓储员进入 `/h5/warehouse`，品质员进入 `/h5/quality`，主管进入 `/h5/manager`）。PC：`http://127.0.0.1:5173/pc.html`（`/login` 演示账号登录：管理员 → `/admin`，班组长 → `/leader`，统计员 → `/stats`，主管 → `/manager`，仓储员 → `/warehouse`，品质员 → `/quality`）。

## 开发记录

- `docs/01-开发进度/2026-12-24-M0-M2完成记录.md`：工程结构、数据库模型、API 清单与验收结果
- `docs/01-开发进度/2026-12-24-M1M2风格返工记录.md`：M1/M2 风格审计、重做内容、走查问题清单与验收截图
- `docs/01-开发进度/2026-12-24-M3-员工H5完成记录.md`：员工 H5 接口、视觉走查问题清单与验收结果
- `docs/01-开发进度/2026-12-24-M4-班组长PC完成记录.md`：班组长 PC 接口、业务规则、视觉走查问题清单与验收结果
- `docs/01-开发进度/2026-12-24-M5-统计PC完成记录.md`：统计 PC 接口、改数/退回/批量复核规则、XLSX 导出与视觉走查问题清单
- `docs/01-开发进度/2026-12-25-M6-主管PC完成记录.md`：主管 PC 接口、排产/撤回/强制完工/补绑/异常关闭规则、37 表约束映射与视觉走查问题清单
- `docs/01-开发进度/2026-12-25-M7-仓储PC与H5完成记录.md`：仓储 PC + H5 接口、批次/差异/作废/导出规则、视觉走查问题清单与验证结果
- `docs/01-开发进度/2026-12-25-M8-品质PC与H5完成记录.md`：品质 PC + H5 接口、接收判定/复检规则、视觉走查问题清单与验证结果
- `docs/01-开发进度/2026-12-25-M9-退货返工与异常闭环记录.md`：退货返工/异常闭环接口、线下冲减边界、走查修复与验证结果
- `docs/01-开发进度/2026-12-25-M10-管理员后续完成记录.md`：管理员异常代码/人员权限/变更记录导出接口、人员规则、走查修复与全量验证结果
- `docs/01-开发进度/2026-12-25-API契约文档完成记录.md`：API 契约文档、OpenAPI 3.0.3、公开 `/api/v1/openapi.json` 端点与验证记录
- `docs/01-开发进度/2026-12-25-M11-主管H5完成记录.md`：主管 H5 页面/路由/共享 composable、视觉对齐修复与 Playwright/全量回归结果
- `docs/01-开发进度/2026-12-25-M12-退货纠错闭环完成记录.md`：M12 方案 A 退货撤回/驳回、返工取消重派、原物流校验、并发防超退、异常关闭前置校验与验证结果
- `docs/02-视觉验收/M12-RETURN-FIX/`：M12 退货纠错闭环 15 张走查截图 + 5 张红框标注与说明
- `docs/02-视觉验收/M1M2-PC/`：PC 1440×900 原型对比、红框标注与管理员流程截图
- `docs/02-视觉验收/M3-H5/`：H5 390×844 验收截图与红框标注图
- `docs/02-视觉验收/M4-LEADER-PC/`：班组长 PC 1440×900 原型对比、红框标注与流程走查截图
- `docs/02-视觉验收/M5-STATS-PC/`：统计 PC 1440×900 原型对比、红框标注、流程走查与 XLSX 导出样例
- `docs/02-视觉验收/M6-MANAGER-PC/`：主管 PC 1440×900 原型对比、红框标注与排产/撤回流程走查截图
- `docs/02-视觉验收/M7-WAREHOUSE/`：仓储 H5 390×844 / PC 1440×900 原型对比、红框标注、流程拼版与 walkthrough 归档
- `docs/02-视觉验收/M8-QUALITY/`：品质 H5 390×844 / PC 1440×900 原型对比、红框标注、流程拼版与 walkthrough 归档
- `docs/02-视觉验收/M11-MANAGER-H5/`：主管 H5 390×844 五组原型并排对比、走查截图/红框标注与 `flow-result.txt`
- `docs/02-视觉验收/M9-RETURNS/`：退货返工/异常闭环全链与线下冲减边界走查截图 23 张及说明（原型无独立入口，按既有壳/主题补充）
- `docs/02-视觉验收/M10-ADMIN/`：管理员后续 1440×900 走查截图 16 张 + 红框标注 5 张及说明（原型无异常代码/人员权限独立视觉稿，按控制台既有主题补充）