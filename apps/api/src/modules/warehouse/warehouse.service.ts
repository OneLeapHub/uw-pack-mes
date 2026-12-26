import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  MaterialLogistics,
  Prisma,
  WmsEntryBatch,
  WmsEntryLine,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { ClockService } from '../../common/clock.service';
import { AuthUser } from '../../common/auth/auth-user';
import {
  BulkEnteredDto,
  CreateWarehouseExportDto,
  ReasonDto,
} from './dto/warehouse.dto';

type Tx = Prisma.TransactionClient;

const TZ_OFFSET_MS = 8 * 3600_000;
const WS_LABEL: Record<string, string> = { CHAO_HAN: '超焊', BAN_BAO: '板包' };

const DIR_LABEL: Record<string, string> = {
  picking: '领料',
  return_material: '退料',
  finish_inbound: '成品入库',
  finish_inbound_bb: '完工入库',
  transfer: '移库',
};
const COMPLETION_CODES = new Set(['finish_inbound', 'finish_inbound_bb']);
const WMS_STATUS_LABEL: Record<string, string> = {
  pending_generate: '待生成',
  pending_entry: '待录入',
  entered: '已录入',
  difference: '差异',
};
const BATCH_STATUS_LABEL: Record<string, string> = {
  pending_entry: '待录入',
  entered: '已录入',
  difference: '差异',
};
const LOG_STATUS_LABEL: Record<string, string> = {
  draft: '草稿',
  pending_confirm: '待确认',
  confirmed: '已确认',
  rejected: '已驳回',
  withdrawn: '已撤回',
  voided: '已作废',
};

const WIP_WH: Record<string, string> = { 超焊: '超焊线边仓', 板包: '板包线边仓' };
const FG_WH: Record<string, string> = { 超焊: '超焊成品仓', 板包: '板包成品仓' };

const WMS_MASTER_HEAD = [
  '业务日期',
  '时间',
  'MES单号',
  '方向',
  '产品',
  '调出仓(MES原仓名)',
  '调入仓(MES原仓名)',
  '数量',
  '任务',
  '发起人',
  '仓储确认',
  '录入批次',
  '录入状态',
  '备注',
];

const WMS_MASTER_SHEETS = [
  { name: '超焊来料', ws: '超焊', type: '来料' },
  { name: '超焊成品', ws: '超焊', type: '成品' },
  { name: '超焊出库', ws: '超焊', type: '出库' },
  { name: '板包来料', ws: '板包', type: '来料' },
  { name: '板包成品', ws: '板包', type: '成品' },
  { name: '板包出库', ws: '板包', type: '出库' },
];

const ACTIVE_LOG_STATUSES = ['pending_confirm', 'confirmed', 'rejected', 'voided', 'withdrawn'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function shDate(d: Date): Date {
  return new Date(d.getTime() + TZ_OFFSET_MS);
}

function fmtHM(d: Date | null | undefined): string {
  if (!d) return '';
  const sh = shDate(d);
  return `${pad2(sh.getUTCHours())}:${pad2(sh.getUTCMinutes())}`;
}

function fmtDateFull(d: Date | null | undefined): string {
  if (!d) return '';
  return shDate(d).toISOString().slice(0, 10);
}

function fmtDateShort(d: Date | null | undefined): string {
  if (!d) return '';
  return fmtDateFull(d).slice(5);
}

function bigId(v: string, label: string): bigint {
  try {
    const id = BigInt(v);
    if (id <= 0n) throw new Error('bad');
    return id;
  } catch {
    throw new NotFoundException(`${label}不存在`);
  }
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function cleanReason(raw: string | undefined, emptyMsg: string): string {
  const r = String(raw ?? '').trim();
  if (!r) throw new BadRequestException(emptyMsg);
  if (r.length > 255) throw new BadRequestException('原因不能超过 255 字');
  return r;
}

interface BatchSnap {
  row: WmsEntryBatch;
  total: number;
  entered: number;
  diff: number;
  pending: number;
  statusCode: string;
  statusLabel: string;
}

interface WarehouseLogView {
  id: string;
  no: string;
  direction: string;
  dir: string;
  product: string;
  productName: string;
  from: string;
  to: string;
  fromCode: string;
  toCode: string;
  qty: number;
  task: string;
  orderNo: string;
  ws: string;
  taskShort: string;
  taskFull: string;
  owner: string;
  status: string;
  statusCode: string;
  createdAt: string;
  submittedAt: string;
  confirmBy: string;
  confirmAt: string;
  rejectReason: string;
  rejectedBy: string;
  rejectedAt: string;
  voidReason: string;
  voidBy: string;
  voidAt: string;
  wms: string;
  wmsStatus: string;
  wmsNote: string;
  batch: string;
  batchId: string | null;
  batchDate: string;
  batchBizDate: string;
  note: string;
  workshopCode: string;
}

interface Ctx {
  userNames: Map<string, string>;
  taskMap: Map<
    string,
    { id: bigint; taskNo: string; workshopCode: string; scheduleId: bigint }
  >;
  scheduleOrderMap: Map<string, string>;
  productMap: Map<string, { materialCode: string; name: string }>;
  batchSnaps: BatchSnap[];
  batchById: Map<string, BatchSnap>;
  batchByNo: Map<string, BatchSnap>;
  lines: WmsEntryLine[];
  lineByLogId: Map<string, WmsEntryLine>;
  notes: Map<string, string>;
}

interface ExportSheet {
  name: string;
  head: string[];
  rows: (string | number)[][];
}

interface ExportInfo {
  has: boolean;
  dirty: boolean;
  at: string;
  by: string;
  count: number;
  batches: number;
  filename: string;
}

@Injectable()
export class WarehouseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  // ---------------------------------------------------------------------------
  // 审计与数据装配
  // ---------------------------------------------------------------------------
  private async audit(
    tx: Tx,
    user: AuthUser,
    action: string,
    entityType: string,
    entityId: bigint | null,
    entityNo: string | null,
    summary: string,
    detail?: unknown,
  ): Promise<void> {
    await tx.operationLog.create({
      data: {
        userId: user.id,
        userName: user.name,
        roleCode: user.roleCode,
        workshopCode: user.workshopCode,
        module: 'warehouse',
        action,
        entityType,
        entityId,
        entityNo,
        summary,
        detail: detail === undefined ? undefined : (detail as Prisma.InputJsonValue),
      },
    });
  }

  private dbOf(client: Tx | PrismaService): Tx {
    return client as unknown as Tx;
  }

  private async loadCtx(client: Tx | PrismaService, rawLogs: MaterialLogistics[]): Promise<Ctx> {
    const db = this.dbOf(client);
    const taskIds = Array.from(
      new Set(rawLogs.map((l) => l.taskId).filter((x): x is bigint => x !== null)),
    );
    const logNos = rawLogs.map((l) => l.logNo);

    const [users, tasks, batches, lines, products, opLogs] = await Promise.all([
      db.sysUser.findMany({ select: { id: true, name: true } }),
      taskIds.length
        ? db.productionTask.findMany({
            where: { id: { in: taskIds } },
            select: { id: true, taskNo: true, workshopCode: true, scheduleId: true },
          })
        : Promise.resolve([]),
      db.wmsEntryBatch.findMany({ orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
      db.wmsEntryLine.findMany({ orderBy: [{ id: 'asc' }] }),
      db.product.findMany({ select: { id: true, materialCode: true, name: true } }),
      logNos.length
        ? db.operationLog.findMany({
            where: {
              entityType: 'material_logistics',
              action: { in: ['logistics_submit', 'logistics_resubmit'] },
              entityNo: { in: logNos },
            },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            select: { entityNo: true, detail: true },
          })
        : Promise.resolve([]),
    ]);

    const scheduleIds = Array.from(new Set(tasks.map((t) => t.scheduleId)));
    const schedules = scheduleIds.length
      ? await db.productionSchedule.findMany({
          where: { id: { in: scheduleIds } },
          select: { id: true, kingdeeOrderNo: true },
        })
      : [];

    const userNames = new Map<string, string>();
    users.forEach((u) => userNames.set(u.id.toString(), u.name));

    const taskMap = new Map<string, { id: bigint; taskNo: string; workshopCode: string; scheduleId: bigint }>();
    tasks.forEach((t) => taskMap.set(t.id.toString(), t));

    const scheduleOrderMap = new Map<string, string>();
    schedules.forEach((s) => scheduleOrderMap.set(s.id.toString(), s.kingdeeOrderNo ?? ''));

    const productMap = new Map<string, { materialCode: string; name: string }>();
    products.forEach((p) => productMap.set(p.id.toString(), p));

    const linesByBatch = new Map<string, WmsEntryLine[]>();
    lines.forEach((l) => {
      const key = l.batchId.toString();
      const arr = linesByBatch.get(key) ?? [];
      arr.push(l);
      linesByBatch.set(key, arr);
    });

    const batchSnaps: BatchSnap[] = [];
    const batchById = new Map<string, BatchSnap>();
    const batchByNo = new Map<string, BatchSnap>();
    batches.forEach((row) => {
      const bl = linesByBatch.get(row.id.toString()) ?? [];
      const active = bl.filter((l) => l.status !== 'voided');
      const total = active.length;
      const entered = active.filter((l) => l.status === 'entered').length;
      const diff = active.filter((l) => l.status === 'difference').length;
      const pending = active.filter((l) => l.status === 'pending_entry').length;
      const statusCode =
        total === 0
          ? 'pending_entry'
          : entered === total
            ? 'entered'
            : diff > 0
              ? 'difference'
              : 'pending_entry';
      const snap: BatchSnap = {
        row,
        total,
        entered,
        diff,
        pending,
        statusCode,
        statusLabel: BATCH_STATUS_LABEL[statusCode] ?? statusCode,
      };
      batchSnaps.push(snap);
      batchById.set(row.id.toString(), snap);
      batchByNo.set(row.batchNo, snap);
    });

    const lineByLogId = new Map<string, WmsEntryLine>();
    lines.forEach((l) => lineByLogId.set(l.logisticsId.toString(), l));

    const notes = new Map<string, string>();
    opLogs.forEach((o) => {
      const detail = asRecord(o.detail);
      const note = typeof detail.note === 'string' ? detail.note.trim() : '';
      if (note) notes.set(o.entityNo ?? '', note);
    });

    return {
      userNames,
      taskMap,
      scheduleOrderMap,
      productMap,
      batchSnaps,
      batchById,
      batchByNo,
      lines,
      lineByLogId,
      notes,
    };
  }

  private logWs(log: MaterialLogistics, ctx: Ctx, taskWs: string | null): string {
    const raw = taskWs ?? log.workshopCode;
    const mapped = WS_LABEL[raw] ?? '';
    if (mapped) return mapped;
    const route = `${log.fromWarehouseName ?? ''}→${log.toWarehouseName ?? ''}`;
    if (/超焊/.test(route)) return '超焊';
    if (/板包/.test(route)) return '板包';
    return '仓储';
  }

  private buildLogViews(rawLogs: MaterialLogistics[], ctx: Ctx): WarehouseLogView[] {
    return rawLogs.map((log) => {
      const task = log.taskId ? ctx.taskMap.get(log.taskId.toString()) : undefined;
      const orderNo = task ? (ctx.scheduleOrderMap.get(task.scheduleId.toString()) ?? '') : '';
      const ws = this.logWs(log, ctx, task?.workshopCode ?? null);
      const productRow = log.productId ? ctx.productMap.get(log.productId.toString()) : undefined;
      const code = productRow?.materialCode ?? '';
      const productName =
        code && productRow
          ? `${code} ${productRow.name}`
          : code
            ? `${code}（未建档）`
            : (log.productName ?? '未指定产品');
      const line = ctx.lineByLogId.get(log.id.toString());
      const batchSnap = log.wmsBatchId ? ctx.batchById.get(log.wmsBatchId.toString()) : undefined;
      const batchNo = batchSnap?.row.batchNo ?? '';
      const taskShort = task
        ? `关联任务 ${task.taskNo} · 工单 ${orderNo || '—'}`
        : '未关联任务 · 仅记录流水';
      const taskFull = task
        ? `关联任务 ${task.taskNo} · 工单 ${orderNo || '—'} · ${ws}`
        : '未关联任务 · 仅记录流水';
      return {
        id: log.id.toString(),
        no: log.logNo,
        direction: log.direction,
        dir: DIR_LABEL[log.direction] ?? log.logTypeName ?? log.direction,
        product: code,
        productName,
        from: log.fromWarehouseName ?? '',
        to: log.toWarehouseName ?? '',
        fromCode: log.fromWarehouseCode ?? '',
        toCode: log.toWarehouseCode ?? '',
        qty: log.qty,
        task: task?.taskNo ?? '',
        orderNo,
        ws,
        taskShort,
        taskFull,
        owner: ctx.userNames.get(log.submitterId.toString()) ?? '',
        status: LOG_STATUS_LABEL[log.status] ?? log.status,
        statusCode: log.status,
        createdAt: fmtHM(log.submittedAt),
        submittedAt: log.submittedAt.toISOString(),
        confirmBy: log.confirmedBy ? (ctx.userNames.get(log.confirmedBy.toString()) ?? '') : '',
        confirmAt: fmtHM(log.confirmedAt),
        rejectReason: log.rejectReason ?? '',
        rejectedBy: log.rejectedBy ? (ctx.userNames.get(log.rejectedBy.toString()) ?? '') : '',
        rejectedAt: fmtHM(log.rejectedAt),
        voidReason: log.voidReason ?? '',
        voidBy: log.voidedBy ? (ctx.userNames.get(log.voidedBy.toString()) ?? '') : '',
        voidAt: fmtHM(log.voidedAt),
        wms: WMS_STATUS_LABEL[log.wmsStatus] ?? log.wmsStatus,
        wmsStatus: log.wmsStatus,
        wmsNote: line?.differenceNote ?? '',
        batch: batchNo,
        batchId: log.wmsBatchId ? log.wmsBatchId.toString() : null,
        batchDate: batchSnap
          ? fmtDateShort(batchSnap.row.createdAt)
          : fmtDateShort(log.submittedAt),
        batchBizDate: batchSnap
          ? fmtDateFull(batchSnap.row.createdAt)
          : fmtDateFull(log.submittedAt),
        note: ctx.notes.get(log.logNo) ?? '',
        workshopCode: log.workshopCode,
      };
    });
  }

  private dailyBatchSet(batchSnaps: BatchSnap[], bizDate: string): Set<string> {
    return new Set(
      batchSnaps
        .filter((s) => s.total > 0 && fmtDateFull(s.row.createdAt) === bizDate)
        .map((s) => s.row.batchNo),
    );
  }

  private dailyRowsFrom(views: WarehouseLogView[], batchSet: Set<string>): WarehouseLogView[] {
    return views
      .filter((v) => v.statusCode === 'confirmed' && v.batch && batchSet.has(v.batch))
      .slice()
      .sort(
        (a, b) =>
          a.submittedAt.localeCompare(b.submittedAt) || a.no.localeCompare(b.no),
      );
  }

  private dailySignature(rows: WarehouseLogView[], bizDate: string): string {
    return [bizDate]
      .concat(
        rows.map((d) =>
          [d.no, d.batch || '', d.wms || '', d.wmsNote || '', d.qty || '', d.status || ''].join('~'),
        ),
      )
      .join('|');
  }

  private nextBatchNo(existingNos: string[], bizDate: string): string {
    const prefix = `WMS-${bizDate.replace(/-/g, '')}-`;
    let max = 0;
    existingNos.forEach((no) => {
      if (!no.startsWith(prefix)) return;
      const seq = Number(no.slice(prefix.length));
      if (Number.isFinite(seq) && seq > max) max = seq;
    });
    return `${prefix}${pad2(max + 1)}`;
  }

  private async loadDailyExportInfo(
    client: Tx | PrismaService,
    ctx: Ctx,
    rows: WarehouseLogView[],
    bizDate: string,
  ): Promise<ExportInfo> {
    const db = this.dbOf(client);
    const rec = await db.wmsExportRecord.findFirst({
      where: { exportType: 'daily' },
      orderBy: [{ exportedAt: 'desc' }, { id: 'desc' }],
    });
    const base: ExportInfo = {
      has: false,
      dirty: false,
      at: '',
      by: '',
      count: rows.length,
      batches: new Set(rows.map((r) => r.batch).filter(Boolean)).size,
      filename: '',
    };
    if (!rec) return base;
    const filter = asRecord(rec.filterJson);
    if (filter.bizDate !== bizDate) return base;
    const sig = this.dailySignature(rows, bizDate);
    return {
      ...base,
      has: true,
      dirty: String(filter.signature ?? '') !== sig,
      at: fmtHM(rec.exportedAt),
      by: rec.exportedBy ? (ctx.userNames.get(rec.exportedBy.toString()) ?? '') : '',
      filename: rec.fileName,
    };
  }

  // ---------------------------------------------------------------------------
  // 总览
  // ---------------------------------------------------------------------------
  async overview(user: AuthUser, client: Tx | PrismaService = this.prisma): Promise<Record<string, unknown>> {
    const db = this.dbOf(client);
    const now = this.clock.now();
    const bizDate = this.clock.bizDate(now);

    const rawLogs = await db.materialLogistics.findMany({
      where: { status: { in: ACTIVE_LOG_STATUSES } },
      orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
    });
    const ctx = await this.loadCtx(db, rawLogs);
    const logs = this.buildLogViews(rawLogs, ctx);

    const validSnaps = ctx.batchSnaps.filter((s) => s.total > 0);
    const currentSnap =
      validSnaps.find((s) => s.row.isCurrent) ?? validSnaps[0] ?? null;
    const batches = validSnaps.map((s) => ({
      id: s.row.id.toString(),
      no: s.row.batchNo,
      date: fmtDateShort(s.row.createdAt),
      bizDate: fmtDateFull(s.row.createdAt),
      createdAt: fmtHM(s.row.generatedAt ?? s.row.createdAt),
      createdBy: s.row.generatedBy
        ? (ctx.userNames.get(s.row.generatedBy.toString()) ?? '')
        : '',
      status: s.statusCode,
      statusLabel: s.statusLabel,
      total: s.total,
      entered: s.entered,
      diff: s.diff,
      pending: s.pending,
      isCurrent: s.row.isCurrent,
      exportState: s.row.exportState,
      exportedAt: fmtHM(s.row.exportedAt),
    }));

    const dailySet = this.dailyBatchSet(ctx.batchSnaps, bizDate);
    const dailyRows = this.dailyRowsFrom(logs, dailySet);
    const dailyExport = await this.loadDailyExportInfo(db, ctx, dailyRows, bizDate);

    const { start, end } = (() => {
      const s = new Date(`${bizDate}T00:00:00+08:00`);
      return { start: s, end: new Date(s.getTime() + 24 * 3600_000) };
    })();
    const effective = rawLogs.filter(
      (l) =>
        ['pending_confirm', 'confirmed'].includes(l.status) &&
        l.submittedAt.getTime() >= start.getTime() &&
        l.submittedAt.getTime() < end.getTime(),
    );
    const warehouses = await db.warehouse.findMany({
      where: { enabled: true },
      orderBy: [{ sortNo: 'asc' }, { id: 'asc' }],
    });
    const flows = warehouses.map((w) => {
      let flowIn = 0;
      let flowOut = 0;
      effective.forEach((l) => {
        if (l.toWarehouseName === w.name) flowIn += l.qty;
        if (l.fromWarehouseName === w.name) flowOut += l.qty;
      });
      return {
        code: w.code,
        name: w.name,
        type: w.type,
        in: flowIn,
        out: flowOut,
        net: flowIn - flowOut,
      };
    });

    const nextBatchNo = this.nextBatchNo(
      ctx.batchSnaps.map((s) => s.row.batchNo),
      bizDate,
    );

    return {
      user: {
        id: user.id.toString(),
        name: user.name,
        employeeNo: user.employeeNo,
        roleCode: user.roleCode,
      },
      date: fmtDateShort(now),
      bizDate,
      now: now.toISOString(),
      logs,
      batches,
      currentBatchNo: currentSnap?.row.batchNo ?? '',
      nextBatchNo,
      dailyExport,
      dailyRowsCount: dailyRows.length,
      masterCount: logs.filter((l) => l.statusCode === 'confirmed').length,
      flows,
    };
  }

  // ---------------------------------------------------------------------------
  // 待确认物流单：确认 / 驳回
  // ---------------------------------------------------------------------------
  async confirm(user: AuthUser, idStr: string): Promise<Record<string, unknown>> {
    const id = bigId(idStr, '物流单');
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const log = await tx.materialLogistics.findUnique({ where: { id } });
      if (!log) throw new NotFoundException('物流单不存在');
      if (log.status !== 'pending_confirm') throw new BadRequestException('该单不在待确认状态');
      await tx.materialLogistics.update({
        where: { id: log.id },
        data: {
          status: 'confirmed',
          confirmedBy: user.id,
          confirmedAt: now,
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      await this.audit(
        tx,
        user,
        'warehouse_confirm',
        'material_logistics',
        log.id,
        log.logNo,
        `仓储确认物流单 ${log.logNo}（仅记录确认人/时间）`,
        {
          direction: log.direction,
          qty: log.qty,
          from: log.fromWarehouseName,
          to: log.toWarehouseName,
        },
      );
    });
    return this.overview(user);
  }

  async reject(user: AuthUser, idStr: string, dto: ReasonDto): Promise<Record<string, unknown>> {
    const id = bigId(idStr, '物流单');
    const reason = cleanReason(dto.reason, '请填写驳回原因');
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const log = await tx.materialLogistics.findUnique({ where: { id } });
      if (!log) throw new NotFoundException('物流单不存在');
      if (log.status !== 'pending_confirm') throw new BadRequestException('该单不在待确认状态');
      await tx.materialLogistics.update({
        where: { id: log.id },
        data: {
          status: 'rejected',
          rejectedBy: user.id,
          rejectedAt: now,
          rejectReason: reason,
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      await this.audit(
        tx,
        user,
        'warehouse_reject',
        'material_logistics',
        log.id,
        log.logNo,
        `仓储驳回物流单 ${log.logNo}：${reason}`,
        { direction: log.direction, qty: log.qty, reason },
      );
    });
    return this.overview(user);
  }

  // ---------------------------------------------------------------------------
  // 录入表：作废 / 差异 / 标已录入 / 批量 / 生成批次
  // ---------------------------------------------------------------------------
  private async recomputeBatch(
    tx: Tx,
    batchId: bigint,
    now: Date,
    markDirty: boolean,
  ): Promise<void> {
    const batch = await tx.wmsEntryBatch.findUnique({ where: { id: batchId } });
    if (!batch) return;
    const lines = await tx.wmsEntryLine.findMany({ where: { batchId } });
    const active = lines.filter((l) => l.status !== 'voided');
    const total = active.length;
    const entered = active.filter((l) => l.status === 'entered').length;
    const diff = active.filter((l) => l.status === 'difference').length;
    const pending = active.filter((l) => l.status === 'pending_entry').length;
    const status =
      total === 0
        ? 'pending_entry'
        : entered === total
          ? 'entered'
          : diff > 0
            ? 'difference'
            : 'pending_entry';
    const dirtyAllowed =
      markDirty &&
      ['current', 'expired'].includes(batch.exportState) &&
      batch.exportedAt !== null;
    const exportState = dirtyAllowed ? 'dirty' : batch.exportState;
    await tx.wmsEntryBatch.update({
      where: { id: batchId },
      data: {
        totalRows: total,
        enteredRows: entered,
        diffRows: diff,
        status,
        exportState,
        updatedAt: now,
      },
    });
    void pending;
  }

  async voidLog(user: AuthUser, idStr: string, dto: ReasonDto): Promise<Record<string, unknown>> {
    const id = bigId(idStr, '流水');
    const reason = cleanReason(dto.reason, '请填写作废原因');
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const log = await tx.materialLogistics.findUnique({ where: { id } });
      if (!log) throw new NotFoundException('流水不存在');
      if (log.status !== 'confirmed') throw new BadRequestException('只有已确认的流水能作废');
      if (log.wmsStatus === 'entered') {
        throw new BadRequestException('已录入 WMS，不能作废；请线下处理');
      }
      await tx.materialLogistics.update({
        where: { id: log.id },
        data: {
          status: 'voided',
          voidedBy: user.id,
          voidedAt: now,
          voidReason: reason,
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      let batchNo: string | null = null;
      if (log.wmsBatchId) {
        const batch = await tx.wmsEntryBatch.findUnique({ where: { id: log.wmsBatchId } });
        batchNo = batch?.batchNo ?? null;
        const line = await tx.wmsEntryLine.findUnique({
          where: { batchId_logisticsId: { batchId: log.wmsBatchId, logisticsId: log.id } },
        });
        if (line && line.status !== 'voided') {
          await tx.wmsEntryLine.update({
            where: { id: line.id },
            data: {
              status: 'voided',
              voidedBy: user.id,
              voidedAt: now,
              voidReason: reason,
              updatedAt: now,
            },
          });
        }
        await this.recomputeBatch(tx, log.wmsBatchId, now, true);
      }
      await this.audit(
        tx,
        user,
        'warehouse_void',
        'material_logistics',
        log.id,
        log.logNo,
        `作废物流流水 ${log.logNo}：${reason}`,
        { reason, batchNo, wmsStatus: log.wmsStatus, qty: log.qty },
      );
    });
    return this.overview(user);
  }

  async difference(user: AuthUser, idStr: string, dto: ReasonDto): Promise<Record<string, unknown>> {
    const id = bigId(idStr, '流水');
    const note = cleanReason(dto.reason, '标差异必须写说明');
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const log = await tx.materialLogistics.findUnique({ where: { id } });
      if (!log) throw new NotFoundException('流水不存在');
      if (log.status !== 'confirmed') throw new BadRequestException('该流水不在已确认状态');
      if (log.wmsStatus === 'entered') throw new BadRequestException('已录入，不可改');
      if (log.wmsStatus === 'pending_generate' || !log.wmsBatchId) {
        throw new BadRequestException('先生成录入表，再标差异');
      }
      const batchId = log.wmsBatchId;
      const line = await tx.wmsEntryLine.findUnique({
        where: { batchId_logisticsId: { batchId, logisticsId: log.id } },
      });
      if (!line) throw new BadRequestException('该流水尚未生成录入表，请先生成录入表');
      if (line.status === 'voided') throw new BadRequestException('该流水已作废，不可修改');
      const fromStatus = log.wmsStatus;
      await tx.materialLogistics.update({
        where: { id: log.id },
        data: {
          wmsStatus: 'difference',
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      await tx.wmsEntryLine.update({
        where: { id: line.id },
        data: {
          status: 'difference',
          differenceNote: note,
          updatedAt: now,
        },
      });
      await this.recomputeBatch(tx, batchId, now, true);
      await this.audit(
        tx,
        user,
        'warehouse_mark_difference',
        'material_logistics',
        log.id,
        log.logNo,
        `标记 WMS 差异 ${log.logNo}：${note}`,
        { note, fromStatus },
      );
    });
    return this.overview(user);
  }

  async markEntered(user: AuthUser, idStr: string): Promise<Record<string, unknown>> {
    const id = bigId(idStr, '流水');
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const log = await tx.materialLogistics.findUnique({ where: { id } });
      if (!log) throw new NotFoundException('流水不存在');
      if (log.status !== 'confirmed') throw new BadRequestException('该流水不在已确认状态');
      if (log.wmsStatus === 'entered') throw new BadRequestException('已录入，不可改');
      if (log.wmsStatus === 'pending_generate' || !log.wmsBatchId) {
        throw new BadRequestException('先生成录入表，再标已录入');
      }
      const batchId = log.wmsBatchId;
      const line = await tx.wmsEntryLine.findUnique({
        where: { batchId_logisticsId: { batchId, logisticsId: log.id } },
      });
      if (!line) throw new BadRequestException('该流水尚未生成录入表，请先生成录入表');
      if (line.status === 'voided') throw new BadRequestException('该流水已作废，不可修改');
      const fromStatus = log.wmsStatus;
      await tx.materialLogistics.update({
        where: { id: log.id },
        data: {
          wmsStatus: 'entered',
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      await tx.wmsEntryLine.update({
        where: { id: line.id },
        data: {
          status: 'entered',
          enteredBy: user.id,
          enteredAt: now,
          updatedAt: now,
        },
      });
      await this.recomputeBatch(tx, batchId, now, true);
      await this.audit(
        tx,
        user,
        'warehouse_mark_entered',
        'material_logistics',
        log.id,
        log.logNo,
        `标记已录入 WMS ${log.logNo}`,
        { fromStatus },
      );
    });
    return this.overview(user);
  }

  async markEnteredBulk(user: AuthUser, dto: BulkEnteredDto): Promise<Record<string, unknown>> {
    const uniqueIds = Array.from(new Set(dto.ids.map((x) => bigId(x, '流水'))));
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const logs = await tx.materialLogistics.findMany({ where: { id: { in: uniqueIds } } });
      if (logs.length !== uniqueIds.length) {
        throw new NotFoundException('部分流水不存在，请刷新后重试');
      }
      const byId = new Map(logs.map((l) => [l.id.toString(), l]));
      const batchIds = new Set<bigint>();
      const picked: MaterialLogistics[] = [];
      for (const id of uniqueIds) {
        const log = byId.get(id.toString());
        if (!log) throw new NotFoundException('部分流水不存在，请刷新后重试');
        if (log.status !== 'confirmed') throw new BadRequestException('只能批量标记已确认流水');
        if (log.wmsStatus === 'pending_generate' || !log.wmsBatchId) {
          throw new BadRequestException('先生成录入表，再标已录入');
        }
        if (log.wmsStatus === 'entered') throw new BadRequestException('已录入，不可改');
        if (log.wmsStatus !== 'pending_entry') {
          throw new BadRequestException('只能批量标记待录入流水');
        }
        const batchId = log.wmsBatchId;
        const line = await tx.wmsEntryLine.findUnique({
          where: { batchId_logisticsId: { batchId, logisticsId: log.id } },
        });
        if (!line) throw new BadRequestException('该流水尚未生成录入表，请先生成录入表');
        if (line.status === 'voided') throw new BadRequestException('该流水已作废，不可修改');
        if (line.status !== 'pending_entry') {
          throw new BadRequestException('只能批量标记待录入流水');
        }
        batchIds.add(batchId);
        picked.push(log);
      }
      for (const log of picked) {
        const batchId = log.wmsBatchId as bigint;
        const line = await tx.wmsEntryLine.findUnique({
          where: { batchId_logisticsId: { batchId, logisticsId: log.id } },
        });
        if (!line) continue;
        await tx.materialLogistics.update({
          where: { id: log.id },
          data: {
            wmsStatus: 'entered',
            version: { increment: 1 },
            updatedAt: now,
          },
        });
        await tx.wmsEntryLine.update({
          where: { id: line.id },
          data: {
            status: 'entered',
            enteredBy: user.id,
            enteredAt: now,
            updatedAt: now,
          },
        });
      }
      for (const batchId of batchIds) {
        await this.recomputeBatch(tx, batchId, now, true);
      }
      await this.audit(
        tx,
        user,
        'warehouse_bulk_entered',
        'material_logistics',
        null,
        null,
        `批量标记 ${picked.length} 条流水已录入 WMS`,
        { logNos: picked.map((l) => l.logNo), count: picked.length },
      );
    });
    return this.overview(user);
  }

  async generateBatch(user: AuthUser): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const bizDate = this.clock.bizDate(now);
    await this.prisma.$transaction(async (tx) => {
      const pending = await tx.materialLogistics.findMany({
        where: { status: 'confirmed', wmsStatus: 'pending_generate' },
        orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
      });
      if (!pending.length) throw new BadRequestException('没有待生成录入表的新单');
      const prefix = `WMS-${bizDate.replace(/-/g, '')}-`;
      const existing = await tx.wmsEntryBatch.findMany({
        where: { batchNo: { startsWith: prefix } },
        select: { batchNo: true },
      });
      const batchNo = this.nextBatchNo(
        existing.map((b) => b.batchNo),
        bizDate,
      );
      await tx.wmsEntryBatch.updateMany({
        where: { isCurrent: true },
        data: { isCurrent: false, updatedAt: now },
      });
      const productIds = Array.from(
        new Set(pending.map((l) => l.productId).filter((x): x is bigint => x !== null)),
      );
      const products = productIds.length
        ? await tx.product.findMany({
            where: { id: { in: productIds } },
            select: { id: true, materialCode: true, name: true },
          })
        : [];
      const productMap = new Map(products.map((p) => [p.id.toString(), p]));
      const batch = await tx.wmsEntryBatch.create({
        data: {
          batchNo,
          status: 'pending_entry',
          isCurrent: true,
          totalRows: pending.length,
          enteredRows: 0,
          diffRows: 0,
          generatedBy: user.id,
          generatedAt: now,
          exportState: 'not_exported',
          createdAt: now,
          updatedAt: now,
        },
      });
      const bizDateValue = this.clock.bizDateValue(now);
      for (const log of pending) {
        const product = log.productId ? productMap.get(log.productId.toString()) : undefined;
        const productCode = product?.materialCode ?? '';
        const productName = product ? `${product.materialCode} ${product.name}` : (log.productName ?? '—');
        await tx.materialLogistics.update({
          where: { id: log.id },
          data: {
            wmsBatchId: batch.id,
            wmsStatus: 'pending_entry',
            version: { increment: 1 },
            updatedAt: now,
          },
        });
        await tx.wmsEntryLine.create({
          data: {
            batchId: batch.id,
            logisticsId: log.id,
            logNo: log.logNo,
            bizDate: bizDateValue,
            workshopCode: log.workshopCode,
            direction: log.direction,
            fromWarehouseName: log.fromWarehouseName,
            toWarehouseName: log.toWarehouseName,
            productCode,
            productName,
            qty: log.qty,
            status: 'pending_entry',
            createdAt: now,
            updatedAt: now,
          },
        });
      }
      await this.audit(
        tx,
        user,
        'warehouse_generate_batch',
        'wms_entry_batch',
        batch.id,
        batchNo,
        `生成 WMS 手工录入表 ${batchNo}，共 ${pending.length} 条`,
        { batchNo, count: pending.length, logNos: pending.map((l) => l.logNo) },
      );
    });
    return this.overview(user);
  }

  // ---------------------------------------------------------------------------
  // 导出：当日总表 / 历史总表（6 Sheet，MES 原仓名）
  // ---------------------------------------------------------------------------
  private wsOfWarehouse(w: string | null | undefined): string {
    if (!w) return '';
    for (const ws of ['超焊', '板包']) {
      if (w === WIP_WH[ws] || w === FG_WH[ws]) return ws;
    }
    return '';
  }

  private wsInScope(ws: string | null | undefined): string {
    return ws === '超焊' || ws === '板包' ? ws : '';
  }

  private buildMasterSheets(rows: WarehouseLogView[]): ExportSheet[] {
    const map = new Map<string, (string | number)[][]>();
    const seen = new Map<string, Set<string>>();
    WMS_MASTER_SHEETS.forEach((s) => {
      map.set(s.name, []);
      seen.set(s.name, new Set());
    });
    const put = (sheet: string, d: WarehouseLogView) => {
      const target = map.get(sheet);
      const set = seen.get(sheet);
      if (!target || !set || set.has(d.no)) return;
      set.add(d.no);
      target.push([
        d.batchDate,
        d.createdAt,
        d.no,
        d.dir,
        d.productName,
        d.from,
        d.to,
        d.qty,
        d.task || '',
        d.owner,
        d.confirmBy || '',
        d.batch || '',
        d.wms,
        d.wmsNote || d.note || '',
      ]);
    };
    rows.forEach((d) => {
      if (d.dir === '领料') {
        const toWs = this.wsOfWarehouse(d.to);
        const fromWs = this.wsOfWarehouse(d.from);
        if (toWs) put(`${toWs}来料`, d);
        if (fromWs) put(`${fromWs}出库`, d);
      } else if (d.dir === '退料') {
        const ws = this.wsOfWarehouse(d.from);
        if (ws) put(`${ws}出库`, d);
      } else if (COMPLETION_CODES.has(d.direction)) {
        const ws =
          this.wsOfWarehouse(d.to) || this.wsInScope(d.ws) || this.wsInScope(WS_LABEL[d.workshopCode]);
        if (ws) put(`${ws}成品`, d);
      }
    });
    return WMS_MASTER_SHEETS.map((s) => ({
      name: s.name,
      head: WMS_MASTER_HEAD.slice(),
      rows: map.get(s.name) ?? [],
    }));
  }

  async exportXlsx(
    user: AuthUser,
    dto: CreateWarehouseExportDto,
  ): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const bizDate = this.clock.bizDate(now);
    const type = dto.exportType;
    const result = await this.prisma.$transaction(async (tx) => {
      const confirmedLogs = await tx.materialLogistics.findMany({
        where: { status: 'confirmed' },
        orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
      });
      const ctx = await this.loadCtx(tx, confirmedLogs);
      const views = this.buildLogViews(confirmedLogs, ctx);

      let sourceViews: WarehouseLogView[];
      let batchNos: string[] = [];
      let batchIds: bigint[] = [];
      if (type === 'daily') {
        const batchSet = this.dailyBatchSet(ctx.batchSnaps, bizDate);
        sourceViews = this.dailyRowsFrom(views, batchSet);
        if (!sourceViews.length) {
          throw new BadRequestException('当日还没有已生成批次的已确认流水，先生成录入表再导出');
        }
        batchIds = ctx.batchSnaps
          .filter((s) => s.total > 0 && batchSet.has(s.row.batchNo))
          .map((s) => s.row.id);
        batchNos = Array.from(new Set(sourceViews.map((v) => v.batch).filter(Boolean)));
      } else {
        sourceViews = views
          .slice()
          .sort(
            (a, b) =>
              a.batchBizDate.localeCompare(b.batchBizDate) ||
              a.submittedAt.localeCompare(b.submittedAt) ||
              a.no.localeCompare(b.no),
          );
        if (!sourceViews.length) throw new BadRequestException('暂无已确认流水可导出');
        batchNos = Array.from(new Set(sourceViews.map((v) => v.batch).filter(Boolean)));
      }
      const sheets = this.buildMasterSheets(sourceViews);
      const sheetRows = sheets.reduce((acc, s) => acc + s.rows.length, 0);
      const fileName =
        type === 'daily'
          ? `MES-WMS当日总表-${bizDate.replace(/-/g, '')}.xlsx`
          : `MES-WMS历史总表-${bizDate.replace(/-/g, '')}.xlsx`;
      const sourceRows = sourceViews.length;
      const batchCount = new Set(sourceViews.map((v) => v.batch).filter(Boolean)).size;
      const signature = type === 'daily' ? this.dailySignature(sourceViews, bizDate) : '';
      const recordBatchId =
        type === 'daily'
          ? (batchIds[0] ?? 0n)
          : (sourceViews.find((v) => v.batchId)?.batchId
              ? BigInt(sourceViews.find((v) => v.batchId)!.batchId as string)
              : 0n);

      await tx.wmsExportRecord.updateMany({
        where: { exportType: type, isCurrent: true },
        data: { isCurrent: false },
      });
      const record = await tx.wmsExportRecord.create({
        data: {
          batchId: recordBatchId,
          exportType: type,
          fileName,
          sheetCount: sheets.length,
          rowCount: type === 'daily' ? sourceRows : sheetRows,
          filterJson: {
            bizDate,
            batchNos,
            batches: batchCount,
            sheetNames: sheets.map((s) => s.name),
            sheetRows,
            sourceRows,
            exportedByName: user.name,
            ...(type === 'daily' ? { signature } : {}),
          } as Prisma.InputJsonValue,
          exportedBy: user.id,
          exportedAt: now,
          isCurrent: true,
        },
      });
      if (type === 'daily' && batchIds.length) {
        await tx.wmsEntryBatch.updateMany({
          where: { id: { in: batchIds } },
          data: { exportState: 'current', exportedAt: now, updatedAt: now },
        });
      }
      await this.audit(
        tx,
        user,
        type === 'daily' ? 'warehouse_export_daily' : 'warehouse_export_history',
        'wms_export_record',
        record.id,
        fileName,
        type === 'daily'
          ? `导出 WMS 当日总表：${batchCount} 个批次共 ${sourceRows} 行`
          : `导出 WMS 历史总表：${sheets.length} 个 Sheet 共 ${sheetRows} 行`,
        { fileName, sheetNames: sheets.map((s) => s.name), sourceRows, sheetRows, batchCount },
      );
      return {
        exportType: type,
        fileName,
        sheets,
        sheetCount: sheets.length,
        sourceRows,
        sheetRows,
        batchCount,
        exportedAt: fmtHM(now),
        exportedBy: user.name,
      };
    });
    const overview = await this.overview(user);
    return { ...result, overview };
  }
}