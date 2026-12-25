# 集成中心契约包（contract-r{n}）

> 只读包：开发者按 tag 拉取装包、`check:hub` 读它校验；**写权只在平台 CI**。
> 三份标准文件：`ownership.json`（实体归属）、`error-codes.json`（错误码段）、`resources.json`（资源定义清单，契约同步唯一输入）。`meta.json` 是版本元数据。
>
> 仓库：<https://github.com/OneLeapHub/contracts>（私有仓）。每次发版在 `contractVersion` 对应 tag 打 tag，当前 `contract-r2`。
> 拉取（整目录覆盖到业务系统仓库的 `contracts/`，不要手改文件）：
> `git clone --depth 1 --branch contract-r2 https://github.com/OneLeapHub/contracts.git`
> 或在 GitHub 该 tag 页下载压缩包；**不要拉 main 上未发布的改动**。

## 发布纪律

1. 契约版本只有一种格式 `contract-r{n}`，`n` 单调递增；与业务系统版本 `v{major}.{minor}.{patch}` 命名空间不相交。
2. 每次契约发版 = 新增一条记录（`resources.json` / `ownership.json` / `meta.json` 同步 bump）。
3. **破坏性变更**（改实体归属语义 / 删字段 / 改错误码含义 / 收紧约束）必须把 `compatibleSince` 抬到本次 `contractVersion`，并随包发布 `breakingChanges` 清单；
   没有 `breakingChanges` 清单的 major 升版，CI **拒绝打 tag**。
4. 兼容变更（加字段、加资源、放宽约束）不动 `compatibleSince`。
5. 应用锚点 = 本地 `package.json` 锁定的契约包版本；`check:hub` 比对锚点与平台 `contractVersion` / `compatibleSince`：
   - 相等：最新，exit 0；
   - `compatibleSince` ≤ 锚点 < `contractVersion`：兼容落后，exit 1 并打印升级指令；
   - 锚点 < `compatibleSince`：语义失效，exit 1。

## 文件

- `ownership.json`：实体归属（`owner.kind = source | app`）。需求审批通过后由平台写入本应用 own 实体。
- `error-codes.json`：`AUTH-` / `INTEG-` / `RATE-` 三段码，代理与适配器统一使用，不自造。
- `resources.json`：`[{ code, entity, accessMode, ownerKind, owner, name, description, upstream }]`。
  `upstream` 唯一形状四种：`http {kind,path}`（恒 GET）、`db-readonly {kind,view}`、`db-write {kind,statement,params}`（写方向唯一允许形状，无 `method` 字段）、`app {kind,path}`。
