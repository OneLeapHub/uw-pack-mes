/**
 * 从集成中心（Hub）金蝶只读代理拉取指定日期范围的订单，并写入 MES 本地
 * `kingdee_order_cache` / `kingdee_sync_run`，用于本地演示验证。
 *
 * 用法（在 apps/api 下执行）：
 *   pnpm kingdee:sync-hub -- --from 2026-12-25 --to 2026-12-26
 *
 * 说明：
 * - 只读 Hub 代理，不直连金蝶，也不读写 WMS。
 * - Hub 订单是「单据明细行」粒度（同一 FBillNo 可能有多行物料）。
 *   `kingdee_order_cache.order_no` 唯一，因此按 FBillNo 汇总为一行缓存：
 *   materialCode 取首行物料、materialName 标记多物料行数、plannedQty 为各行数量合计，
 *   全部原始行保存在 rawPayload.lines，供后续补字段映射时使用。
 * - Hub 暂未提供车间字段，workshopCode 留空（MES 未映射），排产前需补映射。
 */
import { PrismaClient, Prisma } from '@prisma/client';
import dotenv from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: resolve(__dirname, '../.env') });
dotenv.config({ path: resolve(__dirname, '../../../.env') });

const prisma = new PrismaClient();

type HubOrder = {
  FID: number | string;
  FBillNo: string;
  FDate: string;
  FCustId_FNumber?: string;
  'FCustId.FNumber'?: string;
  'FCustId.FName'?: string;
  'FSaleOrgId.FNumber'?: string;
  FDocumentStatus?: string;
  'FMaterialId.FNumber'?: string;
  'FMaterialId.FName'?: string;
  FQty: number | string;
  FModifyDate?: string;
  FCreateDate?: string;
};

type HubPage = {
  data?: { items?: HubOrder[]; total?: number; cursor?: number | string | null };
  meta?: { traceId?: string };
};

const STATUS_LABEL: Record<string, string> = {
  Z: '暂存',
  A: '创建',
  B: '审核中',
  C: '已审核',
  D: '重新审核',
};

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function ymd(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function shDate(value: string | undefined): string {
  if (!value) return '';
  const s = String(value);
  // Hub 返回形如 2026-12-25T00:00:00 或 2026-12-25T16:50:29.82（无时区，按金蝶业务本地时间处理）
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : '';
}

function inRange(value: string | undefined, from: string, to: string): boolean {
  const d = shDate(value);
  return !!d && d >= from && d <= to;
}

async function getToken(base: string, clientId: string, clientSecret: string): Promise<string> {
  const res = await fetch(`${base}/api/v1/integrations/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ client_id: clientId, client_secret: clientSecret }),
  });
  if (!res.ok) throw new Error(`token 请求失败: HTTP ${res.status} ${await res.text()}`);
  const json = (await res.json()) as { access_token?: string };
  if (!json.access_token) throw new Error('token 响应缺少 access_token');
  return json.access_token;
}

async function fetchPage(base: string, token: string, cursor: number, limit: number): Promise<HubOrder[]> {
  const url = `${base}/api/v1/integrations/kingdee/orders?limit=${limit}&cursor=${cursor}`;
  const res = await fetch(url, {
    headers: { 'x-service-token': token, accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`拉取订单失败(HTTP ${res.status}, cursor=${cursor}): ${await res.text()}`);
  const json = (await res.json()) as HubPage;
  return Array.isArray(json.data?.items) ? json.data!.items! : [];
}

/** 用二分查找定位最后一条记录的游标（cursor 是 0 基偏移，limit 后返回 next cursor）。 */
async function findLastCursor(base: string, token: string, limit: number): Promise<number> {
  let low = 0;
  let high = 1000;
  while ((await fetchPage(base, token, 0, 1)).length > 0 && (await fetchPage(base, token, high - 1, 1)).length > 0) {
    low = high - 1;
    high *= 2;
    if (high > 2_000_000) throw new Error('订单总量超出预期，停止查找');
  }
  while (low < high) {
    const mid = Math.floor((low + high + 1) / 2);
    const items = await fetchPage(base, token, mid, 1);
    if (items.length > 0) low = mid;
    else high = mid - 1;
  }
  return low;
}

async function main(): Promise<void> {
  const today = ymd(new Date());
  const from = arg('--from') ?? today;
  const to = arg('--to') ?? today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
    throw new Error('日期参数格式应为 --from YYYY-MM-DD --to YYYY-MM-DD');
  }

  const base = process.env.HUB_BASE;
  const clientId = process.env.HUB_CLIENT_ID;
  const clientSecret = process.env.HUB_CLIENT_SECRET;
  if (!base || !clientId || !clientSecret) throw new Error('缺少 HUB_BASE / HUB_CLIENT_ID / HUB_CLIENT_SECRET');

  const pageSize = 500;
  const token = await getToken(base, clientId, clientSecret);
  const last = await findLastCursor(base, token, pageSize);
  console.log(`[hub] 订单游标上限=${last}，目标日期=${from} ~ ${to}`);

  const startPage = Math.floor(last / pageSize) * pageSize;
  const all: HubOrder[] = [];
  let scannedPages = 0;
  for (let cursor = startPage; cursor >= 0; cursor -= pageSize) {
    const items = await fetchPage(base, token, cursor, pageSize);
    scannedPages += 1;
    all.push(...items);
    const maxBizDate = items.reduce((max, it) => {
      const d = [shDate(it.FDate), shDate(it.FCreateDate), shDate(it.FModifyDate)].filter(Boolean).sort().pop() ?? '';
      return d > max ? d : max;
    }, '');
    console.log(`[hub] cursor=${cursor} 条数=${items.length} 本页最大日期=${maxBizDate}`);
    if (items.length === 0) break;
    if (maxBizDate && maxBizDate < from) break;
  }

  const unique = new Map<string, HubOrder>();
  for (const it of all) {
    const key = `${it.FID}|${it['FMaterialId.FNumber'] ?? ''}`;
    if (!unique.has(key)) unique.set(key, it);
  }
  const rows = [...unique.values()].filter(
    (it) => inRange(it.FDate, from, to) || inRange(it.FCreateDate, from, to) || inRange(it.FModifyDate, from, to),
  );

  const byBill = new Map<string, HubOrder[]>();
  for (const row of rows) {
    const list = byBill.get(row.FBillNo) ?? [];
    list.push(row);
    byBill.set(row.FBillNo, list);
  }
  console.log(`[hub] 扫描 ${scannedPages} 页 / ${all.length} 行，去重后命中 ${rows.length} 行，归并为 ${byBill.size} 张订单`);

  const now = new Date();
  const syncedAt = now;
  const billEntries = [...byBill.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  for (const [billNo, lines] of billEntries) {
    const main = lines[0];
    const materialCode = String(main['FMaterialId.FNumber'] ?? 'UNKNOWN').slice(0, 64);
    const materialName =
      lines.length > 1
        ? `多物料（${lines.length} 行：${lines.map((l) => l['FMaterialId.FNumber']).slice(0, 3).join('、')}${lines.length > 3 ? ' 等' : ''}）`.slice(0, 128)
        : String(main['FMaterialId.FName'] || main['FMaterialId.FNumber'] || materialCode).slice(0, 128);
    const plannedQty = lines.reduce((sum, l) => sum + Math.max(0, Math.trunc(Number(l.FQty) || 0)), 0);
    const status = String(main.FDocumentStatus ?? '').toUpperCase();
    const protoStatus = STATUS_LABEL[status] ?? (status || '未知');
    // @db.Date 按 UTC 日期落库，必须用 Z 午夜，避免东八区日期被减一天
    const dueDate = new Date(`${shDate(main.FDate) || from}T00:00:00.000Z`);
    const rawPayload: Prisma.InputJsonValue = {
      source: 'hub-kingdee-orders',
      billNo,
      protoStatus,
      lineCount: lines.length,
      lines: lines.map((l) => ({
        fid: l.FID,
        billNo: l.FBillNo,
        fdate: l.FDate,
        createDate: l.FCreateDate,
        modifyDate: l.FModifyDate,
        customerNumber: l['FCustId.FNumber'],
        customerName: l['FCustId.FName'],
        saleOrgNumber: l['FSaleOrgId.FNumber'],
        documentStatus: l.FDocumentStatus,
        materialCode: l['FMaterialId.FNumber'],
        materialName: l['FMaterialId.FName'] ?? null,
        qty: Number(l.FQty),
      })),
    };

    await prisma.kingdeeOrderCache.upsert({
      where: { orderNo: billNo },
      create: {
        orderNo: billNo,
        materialCode,
        materialName,
        workshopCode: '',
        plannedQty,
        completedQty: 0,
        remainingQty: plannedQty,
        orderStatus: 'open',
        dueDate,
        rawPayload,
        syncedAt,
      },
      update: {
        materialCode,
        materialName,
        plannedQty,
        remainingQty: plannedQty,
        orderStatus: 'open',
        dueDate,
        rawPayload,
        syncedAt,
      },
    });
  }

  const day = today.replace(/-/g, '');
  const dayStart = new Date(`${today}T00:00:00+08:00`);
  const seq = (await prisma.kingdeeSyncRun.count({ where: { createdAt: { gte: dayStart } } })) + 1;
  const todayBills = billEntries.filter(([no]) => shDate(byBill.get(no)![0].FCreateDate) === today).length;
  const run = await prisma.kingdeeSyncRun.create({
    data: {
      runNo: `KS-${day}-${String(seq).padStart(3, '0')}`,
      triggerType: 'manual',
      resource: 'order',
      status: 'success',
      totalCount: billEntries.length,
      successCount: billEntries.length,
      failedCount: 0,
      errorSummary: `Hub金蝶只读代理：${from}~${to} 拉取 ${billEntries.length} 单/${rows.length} 行（今日 ${todayBills} 单）`,
      startedAt: now,
      finishedAt: new Date(),
      createdAt: now,
    },
  });

  console.log(`[mes] 已写入 kingdee_order_cache ${billEntries.length} 张订单（${rows.length} 行），同步批次=${run.runNo}`);
  for (const [billNo, lines] of billEntries.slice(-8)) {
    const first = lines[0];
    console.log(
      `  ${billNo} | FDate=${shDate(first.FDate)} | create=${first.FCreateDate ?? ''} | 行=${lines.length} | 首料号=${first['FMaterialId.FNumber']} | 合计=${lines.reduce((s, l) => s + Number(l.FQty || 0), 0)} | 客户=${first['FCustId.FName'] ?? ''}`,
    );
  }
}

main()
  .catch((err) => {
    console.error('[sync-kingdee-from-hub] 失败：', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });