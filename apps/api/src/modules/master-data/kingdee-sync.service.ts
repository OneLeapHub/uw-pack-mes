import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { ClockService } from '../../common/clock.service';
import { AuthUser } from '../../common/auth/auth-user';

type SyncTrigger = 'auto' | 'manual' | 'startup';

export const MES_WORKSHOP_NAMES = ['超声焊车间', '超焊车间', '焊接车间', '板包装车间', '板包车间'];
const PAGE_LIMIT = 500;
const MAX_PAGES_PER_SYNC = 12;

const DOC_STATUS_LABEL: Record<string, string> = {
  Z: '暂存',
  A: '创建',
  B: '审核中',
  C: '已审核',
  D: '重新审核',
};
const BIZ_STATUS_LABEL: Record<string, string> = {
  '1': '计划',
  '2': '计划确认',
  '3': '下达',
  '4': '开工',
  '5': '完工',
  '6': '结案',
  '7': '取消',
};
const TRIGGER_LABEL: Record<string, string> = {
  auto: '自动同步',
  manual: '手动同步',
  startup: '启动同步',
  scheduled: '定时同步',
};
const STATUS_LABEL: Record<string, string> = {
  running: '同步中',
  success: '成功',
  partial: '部分成功',
  failed: '失败',
};
const RESOURCE_LABEL: Record<string, string> = {
  work_order: '金蝶工单 + 物料',
  order: '销售订单',
  material: '物料',
};

interface HubWorkOrder {
  FID?: number | string;
  FBillNo?: string;
  FRowId?: string;
  FDate?: string | null;
  FDocumentStatus?: string | null;
  FStatus?: string | number | null;
  'FMaterialId.FNumber'?: string | null;
  'FMaterialId.FName'?: string | null;
  'FMaterialId.FSpecification'?: string | null;
  FQty?: number | string | null;
  'FUnitId.FName'?: string | null;
  FPlanStartDate?: string | null;
  FPlanFinishDate?: string | null;
  FConveyDate?: string | null;
  FRepQuaQty?: number | string | null;
  FSaleOrderNo?: string | null;
  FSrcBillNo?: string | null;
  'FWorkShopID.FName'?: string | null;
  FDescription?: string | null;
  FModifyDate?: string | null;
  FCreateDate?: string | null;
  [key: string]: unknown;
}

interface MappedWorkOrder {
  lineKey: string;
  billNo: string;
  rowId: string;
  bizDate: Date | null;
  materialCode: string;
  materialName: string;
  spec: string | null;
  unit: string;
  workshopName: string;
  workshopCode: string | null;
  plannedQty: number;
  completedQty: number;
  docStatus: string;
  bizStatus: string | null;
  dueDate: Date | null;
  planStartAt: Date | null;
  planFinishAt: Date | null;
  saleOrderNo: string | null;
  srcBillNo: string | null;
  modifyDate: Date | null;
  kingdeeCreateAt: Date | null;
  rawPayload: HubWorkOrder;
}

interface SyncStats {
  fetched: number;
  success: number;
  failed: number;
  bills: number;
  createdLines: number;
  updatedLines: number;
  createdProducts: number;
  updatedProducts: number;
  materialsSeen: number;
  cursorStart: number | null;
  cursorEnd: number | null;
  mode: 'hub' | 'mock';
}

interface SyncOptions {
  windowLines?: number;
  initial?: boolean;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function trim(v: unknown): string {
  return String(v ?? '').trim();
}

function textOrNull(v: unknown, max: number): string | null {
  const s = trim(v);
  if (!s || s === '/') return null;
  return s.slice(0, max);
}

function intQty(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(4_000_000_000, Math.trunc(n));
}

function parseDateTime(v: unknown): Date | null {
  const s = trim(v);
  if (!s) return null;
  const normalized = s.includes('T') ? s : s.replace(' ', 'T');
  const hasZone = /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(normalized);
  const d = new Date(hasZone ? normalized : `${normalized}+08:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function parseDateOnly(v: unknown, fallback?: Date | null): Date | null {
  const s = trim(v);
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (m) return new Date(`${m[1]}T00:00:00.000Z`);
  if (fallback) {
    const cn = new Date(fallback.getTime() + 8 * 3600 * 1000);
    return new Date(`${cn.toISOString().slice(0, 10)}T00:00:00.000Z`);
  }
  return null;
}

function dateOnlyString(d: Date | null | undefined): string | null {
  if (!d) return null;
  return d.toISOString().slice(0, 10);
}

function mapWorkshopCode(name: string): string | null {
  if (/超声焊|超焊/.test(name)) return 'CHAO_HAN';
  if (/板包/.test(name)) return 'BAN_BAO';
  if (/焊接/.test(name)) return 'WELD';
  return null;
}

export function isMesWorkshop(name: string): boolean {
  return /超声焊|超焊|板包|焊接/.test(name || '');
}

function mapWorkOrder(raw: HubWorkOrder, idx: number): MappedWorkOrder {
  const billNo = trim(raw.FBillNo).slice(0, 32) || `UNKNOWN-${idx}`;
  const materialCode = trim(raw['FMaterialId.FNumber']).slice(0, 64);
  const materialName = (trim(raw['FMaterialId.FName']) || materialCode || '未命名物料').slice(0, 128);
  const rowId = (trim(raw.FRowId) || `${materialCode || 'row'}-${idx}`).slice(0, 64);
  const workshopName = (trim(raw['FWorkShopID.FName']) || '未指定车间').slice(0, 64);
  const planStartAt = parseDateTime(raw.FPlanStartDate);
  const planFinishAt = parseDateTime(raw.FPlanFinishDate);
  const modifyDate = parseDateTime(raw.FModifyDate);
  return {
    lineKey: `${billNo}::${rowId}`.slice(0, 128),
    billNo,
    rowId,
    bizDate: parseDateOnly(raw.FDate, modifyDate),
    materialCode,
    materialName,
    spec: textOrNull(raw['FMaterialId.FSpecification'], 128),
    unit: (trim(raw['FUnitId.FName']) || '件').slice(0, 16),
    workshopName,
    workshopCode: mapWorkshopCode(workshopName),
    plannedQty: intQty(raw.FQty),
    completedQty: intQty(raw.FRepQuaQty),
    docStatus: (trim(raw.FDocumentStatus) || 'A').toUpperCase().slice(0, 8),
    bizStatus: textOrNull(raw.FStatus, 16),
    dueDate: parseDateOnly(raw.FConveyDate, planFinishAt),
    planStartAt,
    planFinishAt,
    saleOrderNo: textOrNull(raw.FSaleOrderNo, 64),
    srcBillNo: textOrNull(raw.FSrcBillNo, 64),
    modifyDate,
    kingdeeCreateAt: parseDateTime(raw.FCreateDate),
    rawPayload: raw,
  };
}

@Injectable()
export class KingdeeSyncService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(KingdeeSyncService.name);
  private syncing = false;
  private intervalTimer: ReturnType<typeof setInterval> | null = null;
  private startupTimer: ReturnType<typeof setTimeout> | null = null;
  private hubToken: string | null = null;
  private hubTokenCachedAt = 0;
  private totalHint: number | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  onModuleInit(): void {
    const cfg = this.runtimeConfig();
    if (!cfg.autoSyncEnabled) return;
    this.startupTimer = setTimeout(() => {
      void this.runSync('startup', null, { windowLines: 1500, initial: true }).catch((err) => {
        this.logger.warn(`启动金蝶同步失败：${this.errorMessage(err)}`);
      });
    }, 2500);
    this.startupTimer.unref?.();
    this.intervalTimer = setInterval(() => {
      if (this.syncing) return;
      void this.runSync('auto', null, { windowLines: 600 }).catch((err) => {
        this.logger.warn(`定时金蝶同步失败：${this.errorMessage(err)}`);
      });
    }, cfg.intervalMs);
    this.intervalTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.startupTimer) clearTimeout(this.startupTimer);
    if (this.intervalTimer) clearInterval(this.intervalTimer);
  }

  runtimeConfig(): {
    mode: 'hub' | 'mock';
    hasHub: boolean;
    autoSyncEnabled: boolean;
    intervalMs: number;
    intervalSeconds: number;
  } {
    const base = trim(process.env.HUB_BASE).replace(/\/+$/, '');
    const clientId = trim(process.env.HUB_CLIENT_ID);
    const clientSecret = trim(process.env.HUB_CLIENT_SECRET);
    const hasHub = Boolean(base && clientId && clientSecret);
    const autoDisabled = ['false', '0', 'off', 'no'].includes(trim(process.env.KINGDEE_AUTO_SYNC).toLowerCase());
    const rawInterval = Number(process.env.KINGDEE_SYNC_INTERVAL_MS || 120000);
    const intervalMs = Number.isFinite(rawInterval) ? Math.max(60000, Math.trunc(rawInterval)) : 120000;
    return {
      mode: hasHub ? 'hub' : 'mock',
      hasHub,
      autoSyncEnabled: hasHub && !autoDisabled,
      intervalMs,
      intervalSeconds: Math.round(intervalMs / 1000),
    };
  }

  // ---------- 对外：手动同步 / 状态 / 工单查询 / 同步批次 ----------
  async manualSync(user: AuthUser): Promise<Record<string, unknown>> {
    if (this.syncing) throw new ConflictException('金蝶同步正在进行中，请稍后再试');
    const run = await this.runSync('manual', user, { windowLines: 1000 });
    return this.mapSyncRun(run);
  }

  async listSyncRuns(limit = 30): Promise<Record<string, unknown>[]> {
    const runs = await this.prisma.kingdeeSyncRun.findMany({
      where: { resource: 'work_order' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: Math.min(100, Math.max(1, limit)),
    });
    return runs.map((r) => this.mapSyncRun(r));
  }

  async getSyncStatus(): Promise<Record<string, unknown>> {
    const cfg = this.runtimeConfig();
    const [runs, lineCount, billGroups, mesLineCount, syncProductCount, latestLine] = await Promise.all([
      this.prisma.kingdeeSyncRun.findMany({
        where: { resource: 'work_order' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 30,
      }),
      this.prisma.kingdeeWorkOrderCache.count(),
      this.prisma.kingdeeWorkOrderCache.groupBy({ by: ['billNo'] }),
      this.prisma.kingdeeWorkOrderCache.count({ where: { workshopName: { in: MES_WORKSHOP_NAMES } } }),
      this.prisma.product.count({ where: { source: 'kingdee' } }),
      this.prisma.kingdeeWorkOrderCache.findFirst({ orderBy: { syncedAt: 'desc' }, select: { syncedAt: true } }),
    ]);
    const lastRun = runs[0] ?? null;
    return {
      mode: cfg.mode,
      hubConfigured: cfg.hasHub,
      autoSyncEnabled: cfg.autoSyncEnabled,
      intervalSeconds: cfg.intervalSeconds,
      running: this.syncing,
      lastRun: lastRun ? this.mapSyncRun(lastRun) : null,
      lastSyncedAt: latestLine?.syncedAt ?? lastRun?.finishedAt ?? null,
      stats: {
        workOrderLines: lineCount,
        workOrderBills: billGroups.length,
        mesLines: mesLineCount,
        kingdeeProducts: syncProductCount,
      },
      runs: runs.map((r) => this.mapSyncRun(r)),
    };
  }

  async listWorkOrders(q: {
    query?: string;
    workshop?: string;
    status?: string;
    scope?: string;
    page?: number;
    pageSize?: number;
  }): Promise<Record<string, unknown>> {
    const page = Math.max(1, q.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, q.pageSize ?? 15));
    const where: Prisma.KingdeeWorkOrderCacheWhereInput = {};
    if (q.scope !== 'all') where.workshopName = { in: MES_WORKSHOP_NAMES };
    if (q.workshop?.trim()) where.workshopName = q.workshop.trim();
    if (q.status?.trim()) where.docStatus = q.status.trim().toUpperCase();
    const kw = q.query?.trim();
    if (kw) {
      where.OR = [
        { billNo: { contains: kw } },
        { materialCode: { contains: kw } },
        { materialName: { contains: kw } },
        { saleOrderNo: { contains: kw } },
      ];
    }
    const [total, rows, allCount, mesCount, billGroups, workshopGroups, latest, statusGroups] = await Promise.all([
      this.prisma.kingdeeWorkOrderCache.count({ where }),
      this.prisma.kingdeeWorkOrderCache.findMany({
        where,
        orderBy: [{ modifyDate: 'desc' }, { billNo: 'desc' }, { id: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.kingdeeWorkOrderCache.count(),
      this.prisma.kingdeeWorkOrderCache.count({ where: { workshopName: { in: MES_WORKSHOP_NAMES } } }),
      this.prisma.kingdeeWorkOrderCache.groupBy({ by: ['billNo'] }),
      this.prisma.kingdeeWorkOrderCache.groupBy({ by: ['workshopName'], _count: { _all: true } }),
      this.prisma.kingdeeWorkOrderCache.findFirst({ orderBy: { syncedAt: 'desc' }, select: { syncedAt: true } }),
      this.prisma.kingdeeWorkOrderCache.groupBy({ by: ['docStatus'], _count: { _all: true } }),
    ]);
    return {
      total,
      page,
      pageSize,
      list: rows.map((r) => ({
        id: r.id.toString(),
        billNo: r.billNo,
        rowId: r.rowId,
        bizDate: dateOnlyString(r.bizDate),
        materialCode: r.materialCode,
        materialName: r.materialName,
        spec: r.spec,
        unit: r.unit,
        workshopName: r.workshopName,
        workshopCode: r.workshopCode,
        plannedQty: r.plannedQty,
        completedQty: r.completedQty,
        docStatus: r.docStatus,
        docStatusLabel: DOC_STATUS_LABEL[r.docStatus] ?? r.docStatus,
        bizStatus: r.bizStatus,
        bizStatusLabel: r.bizStatus ? BIZ_STATUS_LABEL[r.bizStatus] ?? r.bizStatus : '',
        dueDate: dateOnlyString(r.dueDate),
        planStartAt: r.planStartAt,
        planFinishAt: r.planFinishAt,
        saleOrderNo: r.saleOrderNo,
        srcBillNo: r.srcBillNo,
        modifyDate: r.modifyDate,
        syncedAt: r.syncedAt,
      })),
      summary: {
        totalAll: allCount,
        totalMes: mesCount,
        bills: billGroups.length,
        latestSyncedAt: latest?.syncedAt ?? null,
        workshops: workshopGroups
          .map((g) => ({ name: g.workshopName || '未指定车间', count: g._count._all }))
          .sort((a, b) => b.count - a.count),
        statuses: statusGroups.map((g) => ({ code: g.docStatus, label: DOC_STATUS_LABEL[g.docStatus] ?? g.docStatus, count: g._count._all })),
      },
    };
  }

  mapSyncRun(run: {
    id: bigint;
    runNo: string;
    triggerType: string;
    resource: string;
    status: string;
    totalCount: number;
    successCount: number;
    failedCount: number;
    errorSummary: string | null;
    errors: Prisma.JsonValue | null;
    startedAt: Date;
    finishedAt: Date | null;
    operatorId: bigint | null;
    createdAt: Date;
  }): Record<string, unknown> {
    return {
      id: run.id.toString(),
      runNo: run.runNo,
      triggerType: run.triggerType,
      triggerLabel: TRIGGER_LABEL[run.triggerType] ?? run.triggerType,
      resource: run.resource,
      resourceLabel: RESOURCE_LABEL[run.resource] ?? run.resource,
      status: run.status,
      statusLabel: STATUS_LABEL[run.status] ?? run.status,
      totalCount: run.totalCount,
      successCount: run.successCount,
      failedCount: run.failedCount,
      errorSummary: run.errorSummary,
      errors: run.errors,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      operatorId: run.operatorId?.toString() ?? null,
      createdAt: run.createdAt,
    };
  }

  // ---------- 同步核心 ----------
  private async runSync(trigger: SyncTrigger, user: AuthUser | null, opts: SyncOptions): Promise<{
    id: bigint;
    runNo: string;
    triggerType: string;
    resource: string;
    status: string;
    totalCount: number;
    successCount: number;
    failedCount: number;
    errorSummary: string | null;
    errors: Prisma.JsonValue | null;
    startedAt: Date;
    finishedAt: Date | null;
    operatorId: bigint | null;
    createdAt: Date;
  }> {
    if (this.syncing) throw new ConflictException('金蝶同步正在进行中，请稍后再试');
    this.syncing = true;
    const now = this.clock.now();
    const cfg = this.runtimeConfig();
    let run: Awaited<ReturnType<PrismaService['kingdeeSyncRun']['create']>> | null = null;
    try {
      const runNo = await this.nextRunNo(now);
      run = await this.prisma.kingdeeSyncRun.create({
        data: {
          runNo,
          triggerType: trigger,
          resource: 'work_order',
          status: 'running',
          totalCount: 0,
          successCount: 0,
          failedCount: 0,
          errorSummary: null,
          startedAt: now,
          operatorId: user?.id ?? null,
          createdAt: now,
        },
      });
      const stats =
        cfg.mode === 'hub'
          ? await this.syncFromHub(opts.windowLines ?? 600, !!opts.initial)
          : await this.syncMock();
      const summary = this.buildSummary(stats);
      const finishedAt = this.clock.now();
      const updated = await this.prisma.kingdeeSyncRun.update({
        where: { id: run.id },
        data: {
          status: stats.failed > 0 ? 'partial' : 'success',
          totalCount: stats.fetched,
          successCount: stats.success,
          failedCount: stats.failed,
          errorSummary: summary.slice(0, 255),
          errors: stats as unknown as Prisma.InputJsonValue,
          finishedAt,
        },
      });
      await this.writeSyncAudit(trigger, user, updated.runNo, 'success', summary, stats, finishedAt);
      return updated;
    } catch (error) {
      const message = this.errorMessage(error);
      const finishedAt = this.clock.now();
      let failedRun = run;
      if (run) {
        failedRun = await this.prisma.kingdeeSyncRun
          .update({
            where: { id: run.id },
            data: {
              status: 'failed',
              failedCount: 1,
              errorSummary: message.slice(0, 255),
              finishedAt,
            },
          })
          .catch(() => run);
        await this.writeSyncAudit(trigger, user, run.runNo, 'fail', message, null, finishedAt).catch(() => undefined);
      }
      if (trigger === 'manual') {
        throw error instanceof HttpException ? error : new BadRequestException(`金蝶同步失败：${message}`);
      }
      this.logger.warn(`${TRIGGER_LABEL[trigger]}失败：${message}`);
      if (failedRun) return failedRun;
      throw error;
    } finally {
      this.syncing = false;
    }
  }

  private buildSummary(s: SyncStats): string {
    if (s.mode === 'mock') {
      return `mock 模式：模拟同步金蝶工单明细 ${s.fetched} 行（仅演示工单缓存，不写入产品主数据）`;
    }
    return `金蝶工单 ${s.bills} 张 / 明细 ${s.fetched} 行（新增 ${s.createdLines} / 更新 ${s.updatedLines}）；产品主数据新增 ${s.createdProducts} / 更新 ${s.updatedProducts}（MES 相关物料 ${s.materialsSeen} 个）`;
  }

  private async writeSyncAudit(
    trigger: SyncTrigger,
    user: AuthUser | null,
    runNo: string,
    result: 'success' | 'fail',
    summary: string,
    stats: SyncStats | null,
    at: Date,
  ): Promise<void> {
    await this.prisma.operationLog.create({
      data: {
        userId: user?.id ?? null,
        userName: user?.name ?? '系统',
        roleCode: user?.roleCode ?? null,
        workshopCode: user?.workshopCode ?? null,
        module: 'kingdee',
        action: 'sync',
        entityType: 'kingdee_work_order_cache',
        entityId: null,
        entityNo: runNo,
        summary: `${TRIGGER_LABEL[trigger]}${result === 'success' ? '完成' : '失败'}：${summary}`.slice(0, 255),
        detail: (stats ?? { error: summary }) as unknown as Prisma.InputJsonValue,
        result,
        createdAt: at,
      },
    });
  }

  private async nextRunNo(now: Date): Promise<string> {
    const bizDate = this.clock.bizDate(now);
    const compact = bizDate.replace(/-/g, '');
    const dayStart = new Date(`${bizDate}T00:00:00+08:00`);
    const seq = (await this.prisma.kingdeeSyncRun.count({ where: { createdAt: { gte: dayStart } } })) + 1;
    return `KS-${compact}-${String(seq).padStart(3, '0')}`;
  }

  private async syncMock(): Promise<SyncStats> {
    const now = this.clock.now();
    const today = this.clock.bizDate(now);
    const mockRaw: HubWorkOrder[] = [
      {
        FID: 1,
        FBillNo: 'MO-MOCK-0001',
        FRowId: 'mock-line-001',
        FDate: `${today}T00:00:00`,
        FDocumentStatus: 'C',
        FStatus: '3',
        'FMaterialId.FNumber': '11.MOCK.001',
        'FMaterialId.FName': '演示水路板总成',
        'FMaterialId.FSpecification': '演示规格',
        FQty: 120,
        'FUnitId.FName': '件',
        FPlanStartDate: `${today}T00:00:00`,
        FPlanFinishDate: `${today}T00:00:00`,
        FRepQuaQty: 0,
        FSaleOrderNo: 'SO-MOCK-001',
        FSrcBillNo: 'MRP-MOCK-001',
        'FWorkShopID.FName': '超声焊车间',
        FModifyDate: now.toISOString(),
        FCreateDate: now.toISOString(),
      },
      {
        FID: 1,
        FBillNo: 'MO-MOCK-0001',
        FRowId: 'mock-line-002',
        FDate: `${today}T00:00:00`,
        FDocumentStatus: 'C',
        FStatus: '3',
        'FMaterialId.FNumber': '11.MOCK.002',
        'FMaterialId.FName': '演示水路板盖板',
        'FMaterialId.FSpecification': '演示规格',
        FQty: 80,
        'FUnitId.FName': '件',
        FPlanStartDate: `${today}T00:00:00`,
        FPlanFinishDate: `${today}T00:00:00`,
        FRepQuaQty: 20,
        FSaleOrderNo: 'SO-MOCK-001',
        FSrcBillNo: 'MRP-MOCK-001',
        'FWorkShopID.FName': '板包装车间',
        FModifyDate: now.toISOString(),
        FCreateDate: now.toISOString(),
      },
    ];
    const mapped = this.dedupeMapped(mockRaw.map((r, i) => mapWorkOrder(r, i)));
    const orderStats = await this.upsertWorkOrders(mapped, now);
    return {
      fetched: mapped.length,
      success: mapped.length,
      failed: 0,
      bills: new Set(mapped.map((m) => m.billNo)).size,
      createdLines: orderStats.created,
      updatedLines: orderStats.updated,
      createdProducts: 0,
      updatedProducts: 0,
      materialsSeen: 0,
      cursorStart: null,
      cursorEnd: null,
      mode: 'mock',
    };
  }

  private async syncFromHub(windowLines: number, initial: boolean): Promise<SyncStats> {
    const cfg = this.runtimeConfig();
    if (!cfg.hasHub) throw new Error('未配置 HUB_BASE / HUB_CLIENT_ID / HUB_CLIENT_SECRET，无法连接集成中心金蝶接口');
    const isFirstWindow = this.totalHint == null;
    const tail = isFirstWindow ? await this.findTailCursor() : this.totalHint!;
    if (tail <= 0) {
      this.totalHint = 0;
      return {
        fetched: 0,
        success: 0,
        failed: 0,
        bills: 0,
        createdLines: 0,
        updatedLines: 0,
        createdProducts: 0,
        updatedProducts: 0,
        materialsSeen: 0,
        cursorStart: 0,
        cursorEnd: 0,
        mode: 'hub',
      };
    }
    const effectiveWindow = isFirstWindow || initial ? Math.max(windowLines, 1500) : windowLines;
    const cursorStart = Math.max(0, tail - effectiveWindow);
    let cursor = cursorStart;
    const rawItems: HubWorkOrder[] = [];
    let pages = 0;
    while (pages < MAX_PAGES_PER_SYNC) {
      const page = await this.fetchWorkOrderPage(cursor, PAGE_LIMIT);
      if (!page.items.length) break;
      rawItems.push(...page.items);
      cursor += page.items.length;
      pages += 1;
      if (page.items.length < PAGE_LIMIT) break;
    }
    this.totalHint = cursor;
    const deduped = new Map<string, HubWorkOrder>();
    rawItems.forEach((r, i) => {
      const mapped = mapWorkOrder(r, i);
      deduped.set(mapped.lineKey, r);
    });
    const mapped = Array.from(deduped.values()).map((r, i) => mapWorkOrder(r, i));
    const now = this.clock.now();
    const orderStats = await this.upsertWorkOrders(mapped, now);
    const materialStats = await this.mergeProducts(mapped, now);
    return {
      fetched: mapped.length,
      success: orderStats.created + orderStats.updated + orderStats.unchanged,
      failed: 0,
      bills: new Set(mapped.map((m) => m.billNo)).size,
      createdLines: orderStats.created,
      updatedLines: orderStats.updated,
      createdProducts: materialStats.created,
      updatedProducts: materialStats.updated,
      materialsSeen: materialStats.seen,
      cursorStart,
      cursorEnd: cursor,
      mode: 'hub',
    };
  }

  private dedupeMapped(rows: MappedWorkOrder[]): MappedWorkOrder[] {
    const map = new Map<string, MappedWorkOrder>();
    for (const r of rows) map.set(r.lineKey, r);
    return Array.from(map.values());
  }

  private async upsertWorkOrders(
    rows: MappedWorkOrder[],
    now: Date,
  ): Promise<{ created: number; updated: number; unchanged: number }> {
    if (!rows.length) return { created: 0, updated: 0, unchanged: 0 };
    const keys = rows.map((r) => r.lineKey);
    const existing = await this.prisma.kingdeeWorkOrderCache.findMany({ where: { lineKey: { in: keys } } });
    const existingMap = new Map(existing.map((e) => [e.lineKey, e]));
    const toCreate: MappedWorkOrder[] = [];
    const toUpdate: Array<{ id: bigint; row: MappedWorkOrder }> = [];
    let unchanged = 0;
    for (const row of rows) {
      const old = existingMap.get(row.lineKey);
      if (!old) {
        toCreate.push(row);
      } else if (this.workOrderChanged(old, row)) {
        toUpdate.push({ id: old.id, row });
      } else {
        unchanged += 1;
      }
    }
    for (let i = 0; i < toCreate.length; i += 100) {
      const chunk = toCreate.slice(i, i + 100);
      await this.prisma.kingdeeWorkOrderCache.createMany({
        data: chunk.map((r) => ({
          lineKey: r.lineKey,
          billNo: r.billNo,
          rowId: r.rowId,
          bizDate: r.bizDate,
          materialCode: r.materialCode,
          materialName: r.materialName,
          spec: r.spec,
          unit: r.unit,
          workshopName: r.workshopName,
          workshopCode: r.workshopCode,
          plannedQty: r.plannedQty,
          completedQty: r.completedQty,
          docStatus: r.docStatus,
          bizStatus: r.bizStatus,
          dueDate: r.dueDate,
          planStartAt: r.planStartAt,
          planFinishAt: r.planFinishAt,
          saleOrderNo: r.saleOrderNo,
          srcBillNo: r.srcBillNo,
          modifyDate: r.modifyDate,
          kingdeeCreateAt: r.kingdeeCreateAt,
          rawPayload: r.rawPayload as Prisma.InputJsonValue,
          syncedAt: now,
          updatedAt: now,
        })),
        skipDuplicates: true,
      });
    }
    for (let i = 0; i < toUpdate.length; i += 50) {
      const chunk = toUpdate.slice(i, i + 50);
      await this.prisma.$transaction(
        chunk.map(({ id, row: r }) =>
          this.prisma.kingdeeWorkOrderCache.update({
            where: { id },
            data: {
              bizDate: r.bizDate,
              materialCode: r.materialCode,
              materialName: r.materialName,
              spec: r.spec,
              unit: r.unit,
              workshopName: r.workshopName,
              workshopCode: r.workshopCode,
              plannedQty: r.plannedQty,
              completedQty: r.completedQty,
              docStatus: r.docStatus,
              bizStatus: r.bizStatus,
              dueDate: r.dueDate,
              planStartAt: r.planStartAt,
              planFinishAt: r.planFinishAt,
              saleOrderNo: r.saleOrderNo,
              srcBillNo: r.srcBillNo,
              modifyDate: r.modifyDate,
              kingdeeCreateAt: r.kingdeeCreateAt,
              rawPayload: r.rawPayload as Prisma.InputJsonValue,
              syncedAt: now,
              updatedAt: now,
            },
          }),
        ),
      );
    }
    return { created: toCreate.length, updated: toUpdate.length, unchanged };
  }

  private workOrderChanged(
    old: {
      materialCode: string;
      materialName: string;
      spec: string | null;
      unit: string;
      workshopName: string;
      plannedQty: number;
      completedQty: number;
      docStatus: string;
      bizStatus: string | null;
      dueDate: Date | null;
      planStartAt: Date | null;
      planFinishAt: Date | null;
      saleOrderNo: string | null;
      srcBillNo: string | null;
      modifyDate: Date | null;
    },
    row: MappedWorkOrder,
  ): boolean {
    const sameDate = (a: Date | null, b: Date | null) => (a?.getTime() ?? 0) === (b?.getTime() ?? 0);
    return (
      old.materialCode !== row.materialCode ||
      old.materialName !== row.materialName ||
      old.spec !== row.spec ||
      old.unit !== row.unit ||
      old.workshopName !== row.workshopName ||
      old.plannedQty !== row.plannedQty ||
      old.completedQty !== row.completedQty ||
      old.docStatus !== row.docStatus ||
      old.bizStatus !== row.bizStatus ||
      old.saleOrderNo !== row.saleOrderNo ||
      old.srcBillNo !== row.srcBillNo ||
      !sameDate(old.dueDate, row.dueDate) ||
      !sameDate(old.planStartAt, row.planStartAt) ||
      !sameDate(old.planFinishAt, row.planFinishAt) ||
      !sameDate(old.modifyDate, row.modifyDate)
    );
  }

  private async mergeProducts(
    rows: MappedWorkOrder[],
    now: Date,
  ): Promise<{ created: number; updated: number; seen: number }> {
    const materialMap = new Map<string, MappedWorkOrder>();
    for (const row of rows) {
      if (!row.materialCode || !row.materialName) continue;
      if (!isMesWorkshop(row.workshopName)) continue;
      const prev = materialMap.get(row.materialCode);
      if (!prev || (row.modifyDate?.getTime() ?? 0) >= (prev.modifyDate?.getTime() ?? 0)) {
        materialMap.set(row.materialCode, row);
      }
    }
    const materials = Array.from(materialMap.values());
    if (!materials.length) return { created: 0, updated: 0, seen: 0 };
    const codes = materials.map((m) => m.materialCode);
    const existing = await this.prisma.product.findMany({ where: { materialCode: { in: codes } } });
    const existingMap = new Map(existing.map((p) => [p.materialCode, p]));
    const toCreate: Prisma.ProductCreateManyInput[] = [];
    const toUpdate: Array<{ id: bigint; name: string; spec: string | null; unit: string }> = [];
    for (const m of materials) {
      const old = existingMap.get(m.materialCode);
      if (!old) {
        toCreate.push({
          materialCode: m.materialCode,
          name: m.materialName,
          spec: m.spec,
          unit: m.unit,
          source: 'kingdee',
          enabled: true,
          kingdeeUpdatedAt: now,
          createdBy: null,
          createdAt: now,
          updatedAt: now,
        });
        continue;
      }
      // 手工维护的产品不覆盖名称；金蝶来源产品随工单物料名称 / 规格 / 单位更新
      if (old.source.toLowerCase() !== 'kingdee') continue;
      if (old.name !== m.materialName || (old.spec ?? null) !== (m.spec ?? null) || old.unit !== m.unit) {
        toUpdate.push({ id: old.id, name: m.materialName, spec: m.spec, unit: m.unit });
      }
    }
    let created = 0;
    for (let i = 0; i < toCreate.length; i += 100) {
      const res = await this.prisma.product.createMany({ data: toCreate.slice(i, i + 100), skipDuplicates: true });
      created += res.count;
    }
    for (let i = 0; i < toUpdate.length; i += 50) {
      const chunk = toUpdate.slice(i, i + 50);
      await this.prisma.$transaction(
        chunk.map((u) =>
          this.prisma.product.update({
            where: { id: u.id },
            data: { name: u.name, spec: u.spec, unit: u.unit, kingdeeUpdatedAt: now, updatedAt: now },
          }),
        ),
      );
    }
    return { created, updated: toUpdate.length, seen: materials.length };
  }

  // ---------- Hub 集成中心客户端 ----------
  private async findTailCursor(): Promise<number> {
    const hasAt = async (cursor: number): Promise<boolean> => {
      const page = await this.fetchWorkOrderPage(cursor, 1);
      return page.items.length > 0;
    };
    if (!(await hasAt(0))) return 0;
    let low = 0;
    let high = 1024;
    while (high <= 262144) {
      if (await hasAt(high)) {
        low = high;
        high *= 2;
      } else {
        break;
      }
    }
    if (high > 262144) throw new Error('金蝶工单分页游标超过上限（262144），请联系集成中心确认数据量');
    while (low + 1 < high) {
      const mid = Math.floor((low + high) / 2);
      if (await hasAt(mid)) low = mid;
      else high = mid;
    }
    return low + 1;
  }

  private async fetchWorkOrderPage(cursor: number, limit: number): Promise<{ items: HubWorkOrder[]; nextCursor: string }> {
    const cfg = this.runtimeConfig();
    if (!cfg.hasHub) throw new Error('未配置集成中心金蝶凭据');
    const base = trim(process.env.HUB_BASE).replace(/\/+$/, '');
    const url = `${base}/api/v1/integrations/kingdee/work-orders?limit=${limit}&cursor=${cursor}`;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const token = await this.getHubToken(base);
      const { status, json } = await this.fetchJson(url, {
        method: 'GET',
        headers: { 'x-service-token': token, accept: 'application/json' },
      });
      if (status === 401 && attempt === 0) {
        this.hubToken = null;
        this.hubTokenCachedAt = 0;
        continue;
      }
      if (status < 200 || status >= 300) {
        throw new Error(`集成中心金蝶工单接口异常（HTTP ${status}${status === 404 ? '，kingdee.work-orders 未开放' : ''}）`);
      }
      const data = (json as { data?: { items?: unknown; cursor?: unknown } } | null)?.data;
      const items = Array.isArray(data?.items) ? (data.items as HubWorkOrder[]) : [];
      return { items, nextCursor: String(data?.cursor ?? cursor + items.length) };
    }
    throw new Error('集成中心金蝶工单接口鉴权失败（HTTP 401）');
  }

  private async getHubToken(base: string): Promise<string> {
    if (this.hubToken && Date.now() - this.hubTokenCachedAt < 10 * 60 * 1000) return this.hubToken;
    const { status, json } = await this.fetchJson(`${base}/api/v1/integrations/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: trim(process.env.HUB_CLIENT_ID),
        client_secret: trim(process.env.HUB_CLIENT_SECRET),
      }),
    });
    if (status < 200 || status >= 300) {
      throw new Error(`集成中心鉴权失败（HTTP ${status}）`);
    }
    const token = trim((json as { access_token?: unknown } | null)?.access_token);
    if (!token) throw new Error('集成中心鉴权响应缺少 access_token');
    this.hubToken = token;
    this.hubTokenCachedAt = Date.now();
    return token;
  }

  private async fetchJson(
    url: string,
    init: RequestInit,
  ): Promise<{ status: number; json: unknown }> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const res = await fetch(url, { ...init, signal: AbortSignal.timeout(30000) });
        if ((res.status >= 500 || res.status === 429) && attempt === 0) {
          await sleep(600);
          continue;
        }
        const text = await res.text();
        let json: unknown = null;
        if (text) {
          try {
            json = JSON.parse(text);
          } catch {
            json = null;
          }
        }
        return { status: res.status, json };
      } catch (error) {
        if (attempt === 0) {
          await sleep(600);
          continue;
        }
        throw new Error(`连接集成中心失败：${this.errorMessage(error)}`);
      }
    }
    throw new Error('连接集成中心失败');
  }

  private errorMessage(error: unknown): string {
    if (error instanceof Error) {
      const cause = (error as Error & { cause?: unknown }).cause;
      const detail = cause instanceof Error ? `（${cause.message}）` : '';
      return `${error.message}${detail}`.slice(0, 240);
    }
    return String(error).slice(0, 240);
  }
}