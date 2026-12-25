#!/usr/bin/env node
// check:hub — 契约三态自检（纯函数逻辑在 ./check-hub-core.mjs，本文件是 CLI 包装）
// 用法：node contracts/check-hub.mjs [--meta <meta.json 路径>]
// 退出码：0 = 锚点最新；1 = 落后 / 语义失效 / 取不到平台 meta / 读不到本地契约包
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { evaluateAnchor } from './check-hub-core.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const pkgPath = path.join(here, 'package.json');

function fail(msg) {
  console.error(`✗ check:hub：${msg}`);
  process.exit(1);
}

let anchor, metaArg = null;
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--meta') metaArg = argv[++i];
}
try {
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  anchor = pkg.contractVersion;
} catch {
  fail('读不到本地契约包 package.json 的 contractVersion');
}
if (!anchor || !/^contract-r\d+$/.test(anchor)) fail(`锚点不合法：${anchor}`);

const hubBase = process.env.HUB_BASE || '';
let meta;
if (metaArg) {
  try {
    meta = JSON.parse(readFileSync(metaArg, 'utf8'));
  } catch {
    fail(`读不到 --meta 指定的 meta 文件：${metaArg}`);
  }
} else if (hubBase) {
  try {
    const res = await fetch(`${hubBase.replace(/\/+$/, '')}/meta`);
    if (!res.ok) fail(`平台 meta 端点返回 HTTP ${res.status}`);
    meta = await res.json();
  } catch (e) {
    fail(`调不到平台 meta（HUB_BASE=${hubBase}）：${e.message}`);
  }
} else {
  fail('未设置 HUB_BASE，也未传 --meta');
}

const result = evaluateAnchor(anchor, meta);
if (result.state === 'latest') {
  console.log(`✓ check:hub：锚点 ${anchor} 已是最新（平台 ${meta.contractVersion}）`);
  process.exit(0);
}
if (result.state === 'behind') {
  console.error(
    `✗ 契约落后：锚点 ${anchor} < 平台 ${meta.contractVersion}（compatibleSince ${meta.compatibleSince}）。
  升级指令：把 package.json 的契约依赖改锁 ${meta.contractVersion}，重新安装后再次运行 check:hub。
  仍兼容：旧契约结果仍然正确，但新部署必须锚定最新版本。`
  );
  process.exit(1);
}
console.error(
  `✗ 契约语义失效：锚点 ${anchor} < compatibleSince ${meta.compatibleSince}（平台 ${meta.contractVersion}）。
  旧契约在跑结果不可信。请按 breakingChanges 清单升级代码并改锁 ${meta.contractVersion} 后重新部署。
  breakingChanges：${JSON.stringify(meta.breakingChanges ?? [])}`
);
process.exit(1);
