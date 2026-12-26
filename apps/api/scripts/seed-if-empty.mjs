#!/usr/bin/env node
/**
 * 沙箱容器启动引导：仅当 sys_user 为空时执行一次演示种子（不覆盖已有演示/试用数据）。
 * 运行前提：已完成 prisma migrate deploy，DATABASE_URL 指向 mes_v05。
 */
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';

const tsxCli = path.join(process.cwd(), 'node_modules/tsx/dist/cli.mjs');
const prisma = new PrismaClient();
try {
  const count = await prisma.sysUser.count();
  if (count > 0) {
    console.log(`[seed-if-empty] sys_user=${count}，已有数据，跳过演示种子`);
  } else {
    console.log('[seed-if-empty] sys_user=0，写入 v0.5 演示种子（仅沙箱/本地演示）');
    const r = spawnSync(process.execPath, [tsxCli, 'prisma/seed.ts'], {
      cwd: process.cwd(),
      stdio: 'inherit',
      env: { ...process.env, ALLOW_DEMO_SEED: process.env.ALLOW_DEMO_SEED || 'true' },
    });
    if (r.error) throw r.error;
    if (r.status !== 0) process.exit(r.status ?? 1);
  }
} catch (err) {
  console.error('[seed-if-empty] failed:', err?.message ?? err);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect().catch(() => {});
}