import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  ExceptionRecord,
  KingdeeSyncRun,
  KingdeeWorkOrderCache,
  Process,
  ProductionSchedule,
  ProductionTask,
  SysUser,
  WorkReport,
  WorkReportHourly,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { ClockService } from '../../common/clock.service';
import { AuthUser } from '../../common/auth/auth-user';
import {
  CloseExceptionDto,
  CreateScheduleDto,
  ForceCompleteScheduleDto,
  RebindScheduleDto,
  UpdateScheduleDto,
  WithdrawScheduleDto,
} from './dto/manager.dto';

type Tx = import('@prisma/client').Prisma.TransactionClient;

const WS_NAME: Record<string, string> = { CHAO_HAN: '超焊', BAN_BAO: '板包' };
const WS_CODES = ['CHAO_HAN', 'BAN_BAO'] as const;
const WORK_ORDER_WS_CODES = ['CHAO_HAN', 'BAN_BAO', 'WELD'] as const;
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
const TZ_OFFSET_MS = 8 * 3600_000;
const SCHEDULED_STATUSES = ['pending_receive', 'received', 'in_progress', 'completed'];
const OPEN_TASK_STATUSES = ['pending_receive', 'in_progress', 'pending_report', 'returned_todo'];
const INVALID_TASK_STATUSES = ['cancelled', 'withdrawn'];

const SCHEDULE_STATUS_LABEL: Record<string, string> = {
  draft: '草稿',
  pending_receive: '待接收',
  received: '已接收',
  in_progress: '执行中',
  completed: '已完成',
  withdrawn: '已撤回',
  returned: '已退回',
};

const TASK_STATUS_LABEL: Record<string, string> = {
  pending_receive: '待接收',
  in_progress: '进行中',
  pending_report: '待总报',
  returned_todo: '已退回待改',
  completed: '已完成',
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function shDate(d: Date): Date {
  return new Date(d.getTime() + TZ_OFFSET_MS);
}

function fmtHM(d: Date | null | undefined): string {
  if (!d) return '—';
  const sh = shDate(d);
  return `${pad2(sh.getUTCHours())}:${pad2(sh.getUTCMinutes())}`;
}

/** 交期展示 MM-DD（数据库 @db.Date 为 UTC 零点） */
function fmtDateShort(d: Date | null | undefined): string {
  if (!d) return '—';
  const sh = shDate(d);
  return `${pad2(sh.getUTCMonth() + 1)}-${pad2(sh.getUTCDate())}`;
}

function fmtDateIso(d: Date | null | undefined): string {
  if (!d) return '';
  return d.toISOString().slice(0, 10);
}

function todayMmDd(bizDate: string): string {
  return bizDate.slice(5);
}

/** 与原型一致：MM-DD 按月*31+日 比较天数差 */
function dayNo(md: string): number | null {
  const m = String(md || '').match(/(\d{1,2})-(\d{1,2})$/);
  return m ? Number(m[1]) * 31 + Number(m[2]) : null;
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

function priorityLabel(p: number): string {
  return p <= 0 ? '普通' : '急';
}

function priorityValue(raw: string | undefined): number {
  return raw === 'urgent' || raw === '急' ? 1 : 0;
}

/** 金蝶工单明细行（kingdee_work_order_cache）展示状态：演示行保留 protoStatus，真实同步用业务状态优先、单据状态兜底 */
function workOrderStatusLabel(o: KingdeeWorkOrderCache): string {
  const raw = asRecord(o.rawPayload);
  if (typeof raw.protoStatus === 'string' && raw.protoStatus) return raw.protoStatus;
  if (o.bizStatus && BIZ_STATUS_LABEL[o.bizStatus]) return BIZ_STATUS_LABEL[o.bizStatus];
  return DOC_STATUS_LABEL[o.docStatus] ?? o.docStatus ?? '未知';
}

function isWorkOrderClosed(o: KingdeeWorkOrderCache): boolean {
  const label = workOrderStatusLabel(o);
  if (['已关闭', '已取消', '取消', '已结案', '结案'].includes(label)) return true;
  return o.bizStatus === '6' || o.bizStatus === '7';
}

/** 主管排产可用的金蝶工单明细行：优先 lineKey（推荐），兼容仅传单号且单号只有一条 MES 明细的旧调用 */
async function resolveManagerWorkOrder(
  tx: Tx | PrismaService,
  input: { kingdeeLineKey?: string; kingdeeOrderNo?: string },
): Promise<{ line: KingdeeWorkOrderCache | null; ambiguousBillNo?: string }> {
  const lineKey = String(input.kingdeeLineKey ?? '').trim();
  if (lineKey) {
    const line = await tx.kingdeeWorkOrderCache.findUnique({ where: { lineKey } });
    return { line };
  }
  const billNo = String(input.kingdeeOrderNo ?? '').trim();
  if (!billNo) return { line: null };
  const lines = await tx.kingdeeWorkOrderCache.findMany({
    where: { billNo, workshopCode: { in: [...WORK_ORDER_WS_CODES] } },
    orderBy: { id: 'asc' },
  });
  const mesLines = lines.filter((l) => (WS_CODES as readonly string[]).includes(l.workshopCode ?? ''));
  if (mesLines.length === 1) return { line: mesLines[0] };
  if (mesLines.length > 1) return { line: null, ambiguousBillNo: billNo };
  return { line: null };
}

function parseDue(input: string, bizDate: string): Date {
  const raw = String(input || '').trim();
  let m = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  let y: number;
  let mo: number;
  let d: number;
  if (m) {
    y = Number(m[1]);
    mo = Number(m[2]);
    d = Number(m[3]);
  } else {
    m = raw.match(/^(\d{1,2})-(\d{1,2})$/);
    if (!m) throw new BadRequestException('交期格式应为 MM-DD 或 YYYY-MM-DD');
    y = Number(bizDate.slice(0, 4));
    mo = Number(m[1]);
    d = Number(m[2]);
  }
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== mo - 1 ||
    dt.getUTCDate() !== d
  ) {
    throw new BadRequestException('交期日期不正确，请按 MM-DD 填写');
  }
  return dt;
}

@Injectable()
export class ManagerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  // ---------------------------------------------------------------------------
  // 审计与公共工具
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
        module: 'manager',
        action,
        entityType,
        entityId,
        entityNo,
        summary,
        detail: detail === undefined ? undefined : (detail as import('@prisma/client').Prisma.InputJsonValue),
      },
    });
  }

  private async nextScheduleNo(tx: Tx, bizDate: string): Promise<string> {
    const prefix = `PS-${bizDate.replace(/-/g, '')}-`;
    const rows = await tx.productionSchedule.findMany({
      where: { scheduleNo: { startsWith: prefix } },
      select: { scheduleNo: true },
    });
    let max = 0;
    for (const r of rows) {
      const n = Number(r.scheduleNo.slice(prefix.length));
      if (Number.isFinite(n) && n > max) max = n;
    }
    return `${prefix}${String(max + 1).padStart(2, '0')}`;
  }

  private async validTasksOf(tx: Tx | PrismaService, scheduleId: bigint): Promise<ProductionTask[]> {
    const all = await tx.productionTask.findMany({ where: { scheduleId }, orderBy: { id: 'asc' } });
    return all.filter((t) => !INVALID_TASK_STATUSES.includes(t.status));
  }

  /** 工单明细行已排量：按 lineKey 精确统计，待接收/已接收/执行中/已完成（不含草稿、已撤回、已退回） */
  private async occupiedForOrder(
    tx: Tx,
    lineKey: string,
    excludeScheduleId?: bigint,
  ): Promise<{ scheduled: number; draft: number }> {
    const rows = await tx.productionSchedule.findMany({
      where: {
        kingdeeLineKey: lineKey,
        status: { in: [...SCHEDULED_STATUSES, 'draft'] },
        ...(excludeScheduleId ? { id: { not: excludeScheduleId } } : {}),
      },
      select: { status: true, qty: true },
    });
    let scheduled = 0;
    let draft = 0;
    for (const r of rows) {
      if (SCHEDULED_STATUSES.includes(r.status)) scheduled += r.qty;
      else if (r.status === 'draft') draft += r.qty;
    }
    return { scheduled, draft };
  }

  /**
   * 新建/修改排产单公共校验，返回解析后的字段。
   * 绑定金蝶工单时：车间必须与工单车间一致；产品料号仅自动带出，允许改选其他启用产品。
   */
  private async validateScheduleInput(
    tx: Tx,
    dto: CreateScheduleDto | UpdateScheduleDto,
    bizDate: string,
    editing?: ProductionSchedule,
  ): Promise<{
    order: KingdeeWorkOrderCache | null;
    product: { id: bigint; materialCode: string; name: string; spec: string | null };
    workshopCode: string;
    qty: number;
    dueDate: Date;
    priority: number;
    noOrderReason: string;
    remark: string;
  }> {
    const resolved = await resolveManagerWorkOrder(tx, dto);
    if (resolved.ambiguousBillNo) {
      throw new BadRequestException(`工单 ${resolved.ambiguousBillNo} 有多个车间/物料明细，请从工单池重新选择具体工单`);
    }
    const order = resolved.line;
    if (!order && (String(dto.kingdeeLineKey ?? '').trim() || String(dto.kingdeeOrderNo ?? '').trim())) {
      throw new BadRequestException('所选工单不存在，请刷新工单池或改为手动排产');
    }
    if (order) {
      if (!(WS_CODES as readonly string[]).includes(order.workshopCode ?? '')) {
        throw new BadRequestException('该工单不属于超焊/板包车间，不能在 MES 排产');
      }
      if (isWorkOrderClosed(order)) {
        throw new BadRequestException(`工单 ${order.billNo} 已关闭，不能排产`);
      }
    }

    const workshopCode = String(dto.workshopCode ?? '').trim();
    if (!(WS_CODES as readonly string[]).includes(workshopCode)) {
      throw new BadRequestException('请选择排产车间');
    }

    const materialCode = String(dto.materialCode ?? '').trim();
    if (!materialCode) {
      throw new BadRequestException('请选择产品料号（输入关键字后从列表选择）');
    }
    const product = await tx.product.findUnique({ where: { materialCode } });
    if (!product) {
      throw new BadRequestException('料号未建档，请管理员先维护产品主数据');
    }
    if (!product.enabled) {
      throw new BadRequestException(`产品“${product.materialCode} ${product.name}”已停用，不能用于新排产`);
    }

    if (order && order.workshopCode && workshopCode !== order.workshopCode) {
      throw new BadRequestException(
        `排产车间必须与工单车间一致（${WS_NAME[order.workshopCode] ?? order.workshopCode}）`,
      );
    }

    const qty = Number(dto.qty);
    if (!Number.isInteger(qty) || qty <= 0) {
      throw new BadRequestException('排产数量必须大于 0');
    }

    const dueRaw = String(dto.due ?? '').trim();
    if (!dueRaw) throw new BadRequestException('交期不能为空');
    const dueDate = parseDue(dueRaw, bizDate);

    const reason = String(dto.noOrderReason ?? '').trim();
    if (!order && !reason) {
      throw new BadRequestException('不绑工单时必须填写原因，例如金蝶工单尚未同步');
    }

    if (order) {
      const occupied = await this.occupiedForOrder(tx, order.lineKey);
      const selfQty = editing && editing.kingdeeLineKey === order.lineKey ? editing.qty : 0;
      const rawRemain = order.plannedQty - occupied.scheduled - occupied.draft + selfQty;
      if (qty > Math.max(0, rawRemain)) {
        throw new BadRequestException(
          `超出工单剩余可排 ${rawRemain}（含草稿）；如金蝶数量未更新，请改走不绑工单并填原因`,
        );
      }
    }

    return {
      order,
      product,
      workshopCode,
      qty,
      dueDate,
      priority: priorityValue(dto.priority),
      noOrderReason: order ? '' : reason,
      remark: String(dto.remark ?? '').trim(),
    };
  }

  private async loadLeaders(tx: Tx | PrismaService): Promise<Record<string, string>> {
    const users = await tx.sysUser.findMany({
      where: { roleCode: 'leader' },
      orderBy: { id: 'asc' },
    });
    const map: Record<string, string> = {};
    for (const u of users) {
      if (u.workshopCode && !map[u.workshopCode]) map[u.workshopCode] = u.name;
    }
    map.CHAO_HAN = map.CHAO_HAN ?? '—';
    map.BAN_BAO = map.BAN_BAO ?? '—';
    return map;
  }

  // ---------------------------------------------------------------------------
  // 总览
  // ---------------------------------------------------------------------------
  async overview(user: AuthUser): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const bizDate = this.clock.bizDate(now);

    const [
      products,
      processes,
      processProducts,
      schedules,
      tasks,
      reports,
      hourlies,
      orders,
      manualRuns,
      exceptions,
      users,
      scheduleLogs,
      closeLogs,
    ] = await Promise.all([
      this.prisma.product.findMany({ orderBy: { id: 'asc' } }),
      this.prisma.process.findMany({ orderBy: [{ sortNo: 'asc' }, { id: 'asc' }] }),
      this.prisma.processProduct.findMany(),
      this.prisma.productionSchedule.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
      this.prisma.productionTask.findMany({ orderBy: { id: 'asc' } }),
      this.prisma.workReport.findMany({ orderBy: { id: 'asc' } }),
      this.prisma.workReportHourly.findMany({ orderBy: { id: 'asc' } }),
      this.prisma.kingdeeWorkOrderCache.findMany({
        where: { workshopCode: { in: [...WS_CODES] } },
        orderBy: [{ dueDate: 'asc' }, { billNo: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.kingdeeSyncRun.findMany({
        where: { triggerType: 'manual' },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 10,
      }),
      this.prisma.exceptionRecord.findMany({ orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }] }),
      this.prisma.sysUser.findMany({ orderBy: { id: 'asc' } }),
      this.prisma.scheduleLog.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
      this.prisma.operationLog.findMany({
        where: { module: 'manager', action: 'close_exception', entityType: 'exception_record' },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    ]);

    const userById = new Map<string, SysUser>();
    for (const u of users) userById.set(u.id.toString(), u);
    const userName = (id: bigint | null | undefined): string =>
      id == null ? '—' : (userById.get(id.toString())?.name ?? '—');

    const leaders: Record<string, string> = { CHAO_HAN: '—', BAN_BAO: '—' };
    for (const u of users) {
      if (u.roleCode === 'leader' && u.workshopCode && leaders[u.workshopCode] === '—') {
        leaders[u.workshopCode] = u.name;
      }
    }

    const productByCode = new Map<string, (typeof products)[number]>();
    for (const p of products) productByCode.set(p.materialCode, p);
    const productLabel = (code: string | null | undefined, fallbackName?: string | null): string => {
      const c = code ?? '';
      const p = productByCode.get(c);
      if (p) return `${p.materialCode} ${p.name}`;
      if (c) return fallbackName ? `${c} ${fallbackName}` : `${c}（未建档）`;
      return '未指定产品';
    };

    // 工序路线：启用工序 + 适用全部产品或挂接当前产品
    const productsByProc = new Map<string, Set<string>>();
    for (const pp of processProducts) {
      const key = pp.processId.toString();
      const set = productsByProc.get(key) ?? new Set<string>();
      set.add(pp.productId.toString());
      productsByProc.set(key, set);
    }
    const routeOf = (workshopCode: string, productId: bigint): Process[] =>
      processes
        .filter((p) => p.workshopCode === workshopCode && p.enabled)
        .filter((p) => p.allProducts || (productsByProc.get(p.id.toString())?.has(productId.toString()) ?? false))
        .sort((a, b) => a.sortNo - b.sortNo || Number(a.id - b.id));

    // 报工/任务口径：合格 = 已报 - 次品 - 退回暂扣；在制仅在 进行中/待总报 计算
    const reportByTask = new Map<string, WorkReport>();
    for (const r of reports) reportByTask.set(r.taskId.toString(), r);
    const validTasks = tasks.filter((t) => !INVALID_TASK_STATUSES.includes(t.status));
    const qualifiedOf = (t: ProductionTask): number => {
      const hold = reportByTask.get(t.id.toString())?.returnedHoldQty ?? 0;
      return Math.max(0, t.reportedQty - t.defectQty - hold);
    };
    const wipOf = (t: ProductionTask): number =>
      t.status === 'in_progress' || t.status === 'pending_report'
        ? Math.max(0, t.plannedQty - qualifiedOf(t))
        : 0;

    const tasksBySchedule = new Map<string, ProductionTask[]>();
    for (const t of validTasks) {
      const key = t.scheduleId.toString();
      const list = tasksBySchedule.get(key) ?? [];
      list.push(t);
      tasksBySchedule.set(key, list);
    }

    const procStd = new Map<string, number>();
    for (const p of processes) {
      procStd.set(p.id.toString(), p.standardCapacity);
      procStd.set(`name:${p.workshopCode}:${p.name}`, p.standardCapacity);
    }
    const taskStd = (t: ProductionTask): number =>
      procStd.get(t.processId.toString()) ??
      procStd.get(`name:${t.workshopCode}:${t.processName}`) ??
      120;

    // 排产日志归集（退回原因）
    const logsBySchedule = new Map<string, typeof scheduleLogs>();
    for (const l of scheduleLogs) {
      const key = l.scheduleId.toString();
      const list = logsBySchedule.get(key) ?? [];
      list.push(l);
      logsBySchedule.set(key, list);
    }

    const scheduleViews = schedules.map((s) => {
      const schedTasks = tasksBySchedule.get(s.id.toString()) ?? [];
      const qualified = schedTasks.reduce((a, t) => a + qualifiedOf(t), 0);
      const logs = logsBySchedule.get(s.id.toString()) ?? [];
      let returnReason = '';
      let bindDifferenceReason = '';
      let completeLogReason = '';
      // 37 表冻结：source 只能 manual/kingdee，complete_type 只能 manual/force；展示口径从日志推导/映射
      let orderSource = s.kingdeeOrderNo ? '金蝶工单' : '手动排产';
      for (const l of logs) {
        const d = asRecord(l.detail);
        if (l.action === 'return') {
          returnReason = l.reason ?? (typeof d.returnReason === 'string' ? d.returnReason : '') ?? '';
        }
        if (l.action === 'rebind') {
          orderSource = '金蝶后补绑';
          if (typeof d.bindDifferenceReason === 'string') bindDifferenceReason = d.bindDifferenceReason;
          else if (typeof d.diffReason === 'string') bindDifferenceReason = d.diffReason;
        }
        if (l.action === 'update' && typeof d.orderSource === 'string') {
          orderSource = d.orderSource;
          if (orderSource !== '金蝶后补绑') bindDifferenceReason = '';
        }
        if (l.action === 'complete' || l.action === 'force_complete') {
          if (typeof d.reason === 'string') completeLogReason = d.reason;
          else if (l.reason) completeLogReason = l.reason;
        }
      }
      const routeSteps = [];
      const route = routeOf(s.workshopCode, s.productId);
      for (let i = 0; i < route.length; i += 1) {
        const p = route[i];
        const ptasks = schedTasks.filter((t) => t.processId === p.id || t.processName === p.name);
        const dispatched = ptasks.reduce((a, t) => a + t.plannedQty, 0);
        const pQualified = ptasks.reduce((a, t) => a + qualifiedOf(t), 0);
        const returned = ptasks.some((t) => t.status === 'returned_todo');
        const open = ptasks.some((t) => OPEN_TASK_STATUSES.includes(t.status));
        const isBp = s.workshopCode === 'BAN_BAO';
        const done = !isBp && ptasks.length > 0 && ptasks.every((t) => t.status === 'completed');
        let state = '未派工';
        if (done) state = '已完成';
        else if (returned && dispatched > 0) state = '进行中';
        else if (dispatched > 0 && open) state = '进行中';
        else if (dispatched > 0) state = pQualified > 0 ? '部分报工' : '已派工';
        const smalls: string[] = [];
        for (const t of ptasks) {
          const sp = String(t.smallProc ?? '').trim();
          if (sp && !smalls.includes(sp)) smalls.push(sp);
        }
        routeSteps.push({
          i,
          process: p.name,
          processCode: p.processCode,
          dispatched,
          qualified: pQualified,
          tasks: ptasks.length,
          open,
          state,
          smalls,
        });
      }
      return {
        id: s.id.toString(),
        no: s.scheduleNo,
        order: s.kingdeeOrderNo ?? '',
        orderKey: s.kingdeeLineKey ?? '',
        wsCode: s.workshopCode,
        ws: WS_NAME[s.workshopCode] ?? s.workshopCode,
        product: s.materialCode,
        productName: productLabel(s.materialCode, s.productName),
        qty: s.qty,
        due: fmtDateShort(s.dueDate),
        dueIso: fmtDateIso(s.dueDate),
        priority: priorityLabel(s.priority),
        status: SCHEDULE_STATUS_LABEL[s.status] ?? s.status,
        statusCode: s.status,
        receiver: leaders[s.workshopCode] ?? '—',
        receivedBy: s.receivedBy ? userName(s.receivedBy) : '',
        receivedAt: s.receivedAt ? fmtHM(s.receivedAt) : '',
        completedBy: s.completedBy ? userName(s.completedBy) : '',
        completedAt: s.completedAt ? fmtHM(s.completedAt) : '',
        completeType: s.completeType === 'force' ? '主管强制完工' : s.completeType === 'manual' ? '班组长完工' : '',
        completeReason: s.forceReason ?? completeLogReason ?? '',
        orderSource,
        noOrderReason: s.noOrderReason ?? '',
        remark: s.remark ?? '',
        withdrawReason: s.withdrawReason ?? '',
        returnReason,
        bindDifferenceReason: orderSource === '金蝶后补绑' ? bindDifferenceReason : '',
        changed: false,
        taskCount: schedTasks.length,
        qualified,
        hasTasks: schedTasks.length > 0,
        hasOpenTasks: schedTasks.some((t) => OPEN_TASK_STATUSES.includes(t.status)),
        routeSteps,
        createdAt: fmtHM(s.createdAt),
        issuedAt: s.issuedAt ? fmtHM(s.issuedAt) : '',
      };
    });

    // 工单占用与视图（按金蝶工单明细行 lineKey 精确占用，同单多行互不混淆）
    const scheduledQtyByOrder = new Map<string, number>();
    const draftQtyByOrder = new Map<string, number>();
    for (const s of schedules) {
      if (!s.kingdeeLineKey) continue;
      if (SCHEDULED_STATUSES.includes(s.status)) {
        scheduledQtyByOrder.set(s.kingdeeLineKey, (scheduledQtyByOrder.get(s.kingdeeLineKey) ?? 0) + s.qty);
      } else if (s.status === 'draft') {
        draftQtyByOrder.set(s.kingdeeLineKey, (draftQtyByOrder.get(s.kingdeeLineKey) ?? 0) + s.qty);
      }
    }
    const orderViews = orders.map((o) => {
      const wsCode = o.workshopCode ?? '';
      const scheduledQty = scheduledQtyByOrder.get(o.lineKey) ?? 0;
      const draftQty = draftQtyByOrder.get(o.lineKey) ?? 0;
      const remain = Math.max(0, o.plannedQty - scheduledQty - draftQty);
      return {
        id: o.id.toString(),
        key: o.lineKey,
        no: o.billNo,
        rowId: o.rowId,
        product: o.materialCode,
        productName: productLabel(o.materialCode, o.materialName),
        wsCode,
        ws: WS_NAME[wsCode] ?? (o.workshopName || wsCode),
        workshopName: o.workshopName,
        qty: o.plannedQty,
        completedQty: o.completedQty,
        remainingQty: Math.max(0, o.plannedQty - o.completedQty),
        due: fmtDateShort(o.dueDate),
        dueIso: fmtDateIso(o.dueDate),
        status: workOrderStatusLabel(o),
        closed: isWorkOrderClosed(o),
        source: '金蝶',
        syncedAt: fmtHM(o.syncedAt),
        scheduledQty,
        draftQty,
        remain,
      };
    });

    // 同步记录（仅手动刷新批次，初始与原型一致为空）
    const syncLogs = manualRuns.map((r: KingdeeSyncRun) => ({
      at: fmtHM(r.finishedAt ?? r.createdAt),
      result: r.status === 'success' ? '成功' : '失败',
      message:
        r.errorSummary ??
        (r.status === 'success' ? '手动刷新完成（演示数据）' : '同步失败，可稍后重试，不影响无工单手动排产。'),
    }));
    const latestRun = manualRuns[0];
    const sync = latestRun
      ? {
          status: latestRun.status === 'success' ? 'success' : 'failed',
          at: syncLogs[0].at,
          message: syncLogs[0].message,
          logs: syncLogs,
        }
      : { status: 'idle', at: '', message: '', logs: [] as typeof syncLogs };

    // 异常视图（关闭处理说明取操作日志）
    const closeNoteByNo = new Map<string, string>();
    for (const l of closeLogs) {
      const d = asRecord(l.detail);
      const note = typeof d.closeNote === 'string' ? d.closeNote : '';
      if (l.entityNo && note) closeNoteByNo.set(l.entityNo, note);
    }
    const scheduleById = new Map<string, ProductionSchedule>();
    for (const s of schedules) scheduleById.set(s.id.toString(), s);
    const taskById = new Map<string, ProductionTask>();
    for (const t of tasks) taskById.set(t.id.toString(), t);
    const exceptionViews = exceptions.map((e: ExceptionRecord) => {
      const sched = e.scheduleId ? scheduleById.get(e.scheduleId.toString()) : undefined;
      const task = e.taskId ? taskById.get(e.taskId.toString()) : undefined;
      const closed = e.status === 'closed';
      return {
        id: e.id.toString(),
        no: e.exceptionNo,
        wsCode: e.workshopCode,
        ws: WS_NAME[e.workshopCode] ?? e.workshopCode,
        scheduleId: e.scheduleId ? e.scheduleId.toString() : '',
        scheduleNo: sched?.scheduleNo ?? '',
        taskId: e.taskId ? e.taskId.toString() : '',
        taskNo: task?.taskNo ?? '',
        orderNo: sched?.kingdeeOrderNo ?? '',
        product: sched?.materialCode ?? task?.materialCode ?? '',
        productName: productLabel(sched?.materialCode ?? task?.materialCode ?? '', sched?.productName ?? task?.productName ?? ''),
        type: e.type,
        code: e.exceptionCodeName ?? '',
        date: fmtDateShort(e.occurredAt),
        createdAt: fmtHM(e.markedAt ?? e.createdAt),
        occurredAt: fmtHM(e.occurredAt),
        duration: e.durationMinutes,
        process: e.responsibleProcess ?? '',
        impact: e.affectedQty ?? 0,
        note: e.remark ?? '',
        status: closed ? '已关闭' : '未关闭',
        by: userName(e.markedBy),
        closer: closed ? userName(e.closedBy) : '',
        closedAt: closed && e.closedAt ? fmtHM(e.closedAt) : '',
        closeNote: closed ? (closeNoteByNo.get(e.exceptionNo) ?? '') : '',
      };
    });

    // 指标
    const openExc = exceptionViews.filter((e) => e.status !== '已关闭').length;
    const pendingSched = scheduleViews.filter((s) => s.status === '待接收').length;
    const activeSched = scheduleViews.filter((s) => s.status === '已接收' || s.status === '执行中').length;
    const draftSched = scheduleViews.filter((s) => s.status === '草稿' || s.status === '已退回').length;
    const metrics = {
      openExc,
      pendingSched,
      activeSched,
      draftSched,
      totalSched: scheduleViews.length,
      inProgressSched: scheduleViews.filter((s) => s.status === '执行中').length,
    };

    // 工作台：今日现场 + 计划达成
    const taskStatusCounts: Record<string, number> = {
      待接收: 0,
      进行中: 0,
      待总报: 0,
      已退回待改: 0,
      已完成: 0,
    };
    for (const t of validTasks) {
      const label = TASK_STATUS_LABEL[t.status];
      if (label) taskStatusCounts[label] = (taskStatusCounts[label] ?? 0) + 1;
    }
    const plan = schedules
      .filter((s) => SCHEDULED_STATUSES.includes(s.status))
      .reduce((a, s) => a + s.qty, 0);
    const qualified = validTasks.reduce((a, t) => a + qualifiedOf(t), 0);
    const wip = validTasks.reduce((a, t) => a + wipOf(t), 0);
    const defect = validTasks.reduce((a, t) => a + t.defectQty, 0);
    const planRate = plan ? (qualified / plan) * 100 : 0;
    const defectRate = qualified + defect ? (defect / (qualified + defect)) * 100 : 0;

    // 交期风险
    const todayNo = dayNo(todayMmDd(bizDate));
    const activeOrders = orderViews.filter((o) => o.status !== '已关闭' && o.status !== '待排产');
    const scheduleLineKey = new Map<string, string>();
    for (const s of schedules) {
      if (s.kingdeeLineKey) scheduleLineKey.set(s.id.toString(), s.kingdeeLineKey);
    }
    const riskRank: Record<string, number> = { 高: 4, 中: 3, 无法预计: 2, 低: 1 };
    const risks = activeOrders
      .map((o) => {
        const q = validTasks
          .filter((t) => scheduleLineKey.get(t.scheduleId.toString()) === o.key)
          .reduce((a, t) => a + qualifiedOf(t), 0);
        const remain = Math.max(0, o.qty - q);
        const pct = o.qty ? Math.min(100, Math.round((q / o.qty) * 100)) : 0;
        const dueNo = dayNo(o.due);
        const daysLeft = dueNo != null && todayNo != null ? Math.max(0, dueNo - todayNo) : 0;
        let risk = '低';
        let detail = '';
        if (!remain) {
          risk = '低';
          detail = `已合格 ${q} 件 · 交期 ${o.due} · 已达到计划数量`;
        } else if (q <= 0) {
          risk = '无法预计';
          detail = `尚无合格报工，暂无法估算节奏 · 剩余 ${remain} 件 · 交期 ${o.due}（剩 ${daysLeft} 天）`;
        } else {
          const needDays = remain / q;
          if (needDays > daysLeft) risk = '高';
          else if (daysLeft <= 2) risk = '中';
          else risk = '低';
          detail = `按已合格 ${q} 件估算约需 ${needDays.toFixed(1)} 天 · 剩余 ${remain} 件 · 交期 ${o.due}（剩 ${daysLeft} 天）`;
        }
        return {
          order: o,
          no: o.no,
          product: o.product,
          ws: o.ws,
          qty: o.qty,
          qualified: q,
          remain,
          pct,
          daysLeft,
          risk,
          detail,
          due: o.due,
        };
      })
      .sort(
        (a, b) =>
          (riskRank[b.risk] ?? 0) - (riskRank[a.risk] ?? 0) ||
          String(a.due).localeCompare(String(b.due)) ||
          a.no.localeCompare(b.no),
      );
    const top = risks[0] ?? null;
    const dashboard = {
      plan,
      qualified,
      wip,
      defect,
      planRate,
      order: top ? top.order : null,
      orderQualified: top ? top.qualified : 0,
      orderRate: top ? top.pct : 0,
      orderRemain: top ? top.remain : 0,
      risk: top ? top.risk : '',
      riskDetail: top ? top.detail : '无在产工单',
      orderRisks: risks.map((x) => ({
        no: x.no,
        product: x.product,
        ws: x.ws,
        qty: x.qty,
        qualified: x.qualified,
        remain: x.remain,
        pct: x.pct,
        daysLeft: x.daysLeft,
        risk: x.risk,
        detail: x.detail,
        due: x.due,
      })),
    };

    // 瓶颈工序：在制 / 标准产能
    const byProc = new Map<string, { ws: string; process: string; wip: number; std: number }>();
    for (const t of validTasks) {
      const key = `${t.workshopCode}|${t.processName}`;
      const cur = byProc.get(key) ?? {
        ws: WS_NAME[t.workshopCode] ?? t.workshopCode,
        process: t.processName,
        wip: 0,
        std: taskStd(t),
      };
      cur.wip += wipOf(t);
      byProc.set(key, cur);
    }
    const bottleneck =
      Array.from(byProc.values())
        .filter((x) => x.wip > 0)
        .sort((a, b) => b.wip / b.std - a.wip / a.std)[0] ?? null;

    // 小时达成：取当前小时有数据则用当前，否则用最近有记录小时
    const shNow = shDate(now);
    const curSlot = shNow.getUTCHours();
    const validTaskIds = new Set(validTasks.map((t) => t.id.toString()));
    const hourRows = hourlies.filter((h: WorkReportHourly) => validTaskIds.has(h.taskId.toString()));
    const currentRows = hourRows.filter((h) => h.hourSlot === curSlot);
    const lastSlot = hourRows.length ? Math.max(...hourRows.map((h) => h.hourSlot)) : null;
    const useRows = currentRows.length
      ? currentRows
      : lastSlot != null
        ? hourRows.filter((h) => h.hourSlot === lastSlot)
        : [];
    const hourQty = useRows.reduce((a, h) => a + h.qty, 0);
    const hourStd = useRows.reduce((a, h) => {
      const t = validTasks.find((x) => x.id === h.taskId);
      return a + (t ? taskStd(t) : 120);
    }, 0);
    const hourRate = hourStd ? (hourQty / hourStd) * 100 : null;

    return {
      user: { id: user.id.toString(), name: user.name, employeeNo: user.employeeNo, roleCode: user.roleCode },
      bizDate,
      now: fmtHM(now),
      leaders,
      products: products.map((p) => ({
        code: p.materialCode,
        name: p.name,
        spec: p.spec ?? '',
        unit: p.unit,
        enabled: p.enabled,
        label: `${p.materialCode} ${p.name}`,
      })),
      schedules: scheduleViews,
      orders: orderViews,
      sync,
      exceptions: exceptionViews,
      metrics,
      taskStatusCounts,
      dashboard: {
        ...dashboard,
        bottleneck,
        hourRate,
        hourQty,
        hourStd,
        hourLabel: useRows.length
          ? `${String(useRows[0].hourSlot).padStart(2, '0')}:00-${String(useRows[0].hourSlot + 1).padStart(2, '0')}:00`
          : '—',
        hourIsCurrent: currentRows.length > 0,
        defectRate,
      },
    };
  }

  // ---------------------------------------------------------------------------
  // 排产单：新建 / 修改 / 删除 / 下发 / 撤回 / 强制完工 / 补绑
  // ---------------------------------------------------------------------------
  async createSchedule(user: AuthUser, dto: CreateScheduleDto): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const bizDate = this.clock.bizDate(now);
    await this.prisma.$transaction(async (tx) => {
      const v = await this.validateScheduleInput(tx, dto, bizDate);
      const scheduleNo = await this.nextScheduleNo(tx, bizDate);
      const row = await tx.productionSchedule.create({
        data: {
          scheduleNo,
          productId: v.product.id,
          materialCode: v.product.materialCode,
          productName: v.product.name,
          spec: v.product.spec,
          workshopCode: v.workshopCode,
          qty: v.qty,
          dueDate: v.dueDate,
          kingdeeOrderNo: v.order?.billNo ?? null,
          kingdeeLineKey: v.order?.lineKey ?? null,
          noOrderReason: v.noOrderReason || null,
          status: 'draft',
          remark: v.remark || null,
          priority: v.priority,
          source: v.order ? 'kingdee' : 'manual',
          createdBy: user.id,
          createdAt: now,
          updatedAt: now,
        },
      });
      await tx.scheduleLog.create({
        data: {
          scheduleId: row.id,
          action: 'create',
          fromStatus: null,
          toStatus: 'draft',
          operatorId: user.id,
          operatorRole: user.roleCode,
          detail: {
            scheduleNo,
            orderNo: v.order?.billNo ?? null,
            orderKey: v.order?.lineKey ?? null,
            qty: v.qty,
            workshopCode: v.workshopCode,
          },
          createdAt: now,
        },
      });
      await this.audit(
        tx,
        user,
        'schedule_create',
        'production_schedule',
        row.id,
        scheduleNo,
        `新建排产单 ${scheduleNo}（${v.order ? `工单 ${v.order.billNo}` : '手动排产'}）`,
        { orderNo: v.order?.billNo ?? null, orderKey: v.order?.lineKey ?? null, qty: v.qty, workshopCode: v.workshopCode },
      );
    });
    return this.overview(user);
  }

  async updateSchedule(
    user: AuthUser,
    idRaw: string,
    dto: UpdateScheduleDto,
  ): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const bizDate = this.clock.bizDate(now);
    const id = bigId(idRaw, '排产单');
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.productionSchedule.findUnique({ where: { id } });
      if (!existing) throw new NotFoundException('排产单不存在');
      if (!['draft', 'returned'].includes(existing.status)) {
        throw new BadRequestException('只有草稿或已退回排产单能修改');
      }
      const v = await this.validateScheduleInput(tx, dto, bizDate, existing);
      // 判断修改前是否处于“金蝶后补绑”口径
      let prevOrderSource = existing.kingdeeOrderNo ? '金蝶工单' : '手动排产';
      const prevLogs = await tx.scheduleLog.findMany({
        where: { scheduleId: existing.id, action: { in: ['rebind', 'update'] } },
        orderBy: { id: 'desc' },
      });
      for (const l of prevLogs) {
        const d = asRecord(l.detail);
        if (l.action === 'update' && typeof d.orderSource === 'string') {
          prevOrderSource = d.orderSource;
          break;
        }
        if (l.action === 'rebind') {
          prevOrderSource = '金蝶后补绑';
          break;
        }
      }
      const keepBind =
        !!v.order && prevOrderSource === '金蝶后补绑' && existing.kingdeeLineKey === v.order.lineKey;
      const newOrderSource = v.order ? (keepBind ? '金蝶后补绑' : '金蝶工单') : '手动排产';
      const source = v.order ? 'kingdee' : 'manual';
      await tx.productionSchedule.update({
        where: { id },
        data: {
          productId: v.product.id,
          materialCode: v.product.materialCode,
          productName: v.product.name,
          spec: v.product.spec,
          workshopCode: v.workshopCode,
          qty: v.qty,
          dueDate: v.dueDate,
          kingdeeOrderNo: v.order?.billNo ?? null,
          kingdeeLineKey: v.order?.lineKey ?? null,
          noOrderReason: v.noOrderReason || null,
          remark: v.remark || null,
          priority: v.priority,
          source,
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      await tx.scheduleLog.create({
        data: {
          scheduleId: existing.id,
          action: 'update',
          fromStatus: existing.status,
          toStatus: existing.status,
          operatorId: user.id,
          operatorRole: user.roleCode,
          detail: {
            scheduleNo: existing.scheduleNo,
            orderNo: v.order?.billNo ?? null,
            orderKey: v.order?.lineKey ?? null,
            qty: v.qty,
            due: fmtDateShort(v.dueDate),
            workshopCode: v.workshopCode,
            orderSource: newOrderSource,
          },
          createdAt: now,
        },
      });
      await this.audit(
        tx,
        user,
        'schedule_update',
        'production_schedule',
        existing.id,
        existing.scheduleNo,
        `修改排产单 ${existing.scheduleNo}`,
        { orderNo: v.order?.billNo ?? null, orderKey: v.order?.lineKey ?? null, qty: v.qty },
      );
    });
    return this.overview(user);
  }

  async issueSchedule(user: AuthUser, idRaw: string): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const id = bigId(idRaw, '排产单');
    await this.prisma.$transaction(async (tx) => {
      const s = await tx.productionSchedule.findUnique({ where: { id } });
      if (!s) throw new NotFoundException('排产单不存在');
      if (!['draft', 'returned'].includes(s.status)) {
        throw new BadRequestException('只有草稿或已退回排产单能下发');
      }
      const product = await tx.product.findUnique({ where: { id: s.productId } });
      if (!product || !product.enabled) {
        throw new BadRequestException('排产单产品已停用，请先修改为启用产品再下发');
      }
      await tx.productionSchedule.update({
        where: { id },
        data: {
          status: 'pending_receive',
          issuedBy: user.id,
          issuedAt: now,
          receivedBy: null,
          receivedAt: null,
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      const leaders = await this.loadLeaders(tx);
      await tx.scheduleLog.create({
        data: {
          scheduleId: id,
          action: 'issue',
          fromStatus: s.status,
          toStatus: 'pending_receive',
          operatorId: user.id,
          operatorRole: user.roleCode,
          detail: { scheduleNo: s.scheduleNo, receiver: leaders[s.workshopCode] ?? '—' },
          createdAt: now,
        },
      });
      await this.audit(
        tx,
        user,
        'schedule_issue',
        'production_schedule',
        id,
        s.scheduleNo,
        `下发排产单 ${s.scheduleNo}`,
      );
    });
    return this.overview(user);
  }

  async withdrawSchedule(
    user: AuthUser,
    idRaw: string,
    dto: WithdrawScheduleDto,
  ): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const id = bigId(idRaw, '排产单');
    await this.prisma.$transaction(async (tx) => {
      const s = await tx.productionSchedule.findUnique({ where: { id } });
      if (!s) throw new NotFoundException('排产单不存在');
      if (!['pending_receive', 'received'].includes(s.status)) {
        throw new BadRequestException('只有待接收或已接收、且未派工的排产单能撤回');
      }
      const validTasks = await this.validTasksOf(tx, id);
      if (validTasks.length > 0) {
        throw new BadRequestException('已派过任务，不能直接撤回；先处理任务');
      }
      const reason = String(dto.reason ?? '').trim();
      if (!reason) throw new BadRequestException('撤回必须填原因');
      await tx.productionSchedule.update({
        where: { id },
        data: {
          status: 'withdrawn',
          withdrawReason: reason,
          withdrawnBy: user.id,
          withdrawnAt: now,
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      await tx.scheduleLog.create({
        data: {
          scheduleId: id,
          action: 'withdraw',
          fromStatus: s.status,
          toStatus: 'withdrawn',
          operatorId: user.id,
          operatorRole: user.roleCode,
          reason,
          createdAt: now,
        },
      });
      await this.audit(
        tx,
        user,
        'schedule_withdraw',
        'production_schedule',
        id,
        s.scheduleNo,
        `撤回排产单 ${s.scheduleNo}：${reason}`,
        { reason, fromStatus: s.status },
      );
    });
    return this.overview(user);
  }

  async deleteSchedule(user: AuthUser, idRaw: string): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const id = bigId(idRaw, '排产单');
    await this.prisma.$transaction(async (tx) => {
      const s = await tx.productionSchedule.findUnique({ where: { id } });
      if (!s) throw new NotFoundException('排产单不存在');
      if (s.status !== 'draft') throw new BadRequestException('只有草稿排产单能删除');
      const validTasks = await this.validTasksOf(tx, id);
      if (validTasks.length > 0) throw new BadRequestException('该排产单已有任务引用，不能删除');
      await tx.scheduleLog.deleteMany({ where: { scheduleId: id } });
      await tx.productionSchedule.delete({ where: { id } });
      await this.audit(
        tx,
        user,
        'schedule_delete',
        'production_schedule',
        id,
        s.scheduleNo,
        `删除草稿排产单 ${s.scheduleNo}`,
        { orderNo: s.kingdeeOrderNo, qty: s.qty },
      );
    });
    return this.overview(user);
  }

  async forceCompleteSchedule(
    user: AuthUser,
    idRaw: string,
    dto: ForceCompleteScheduleDto,
  ): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const id = bigId(idRaw, '排产单');
    await this.prisma.$transaction(async (tx) => {
      const s = await tx.productionSchedule.findUnique({ where: { id } });
      if (!s) throw new NotFoundException('排产单不存在');
      if (!['received', 'in_progress'].includes(s.status)) {
        throw new BadRequestException('只有已接收或执行中的排产单能完工');
      }
      const validTasks = await this.validTasksOf(tx, id);
      if (validTasks.length === 0) {
        throw new BadRequestException('该排产单暂无有效任务，请先派工后再完工结单');
      }
      if (validTasks.some((t) => OPEN_TASK_STATUSES.includes(t.status))) {
        throw new BadRequestException('还有未结束任务（含待修改重提），不能完工');
      }
      const reason = String(dto.reason ?? '').trim();
      if (!reason) throw new BadRequestException('主管强制完工必须填写原因');
      await tx.productionSchedule.update({
        where: { id },
        data: {
          status: 'completed',
          completedBy: user.id,
          completedRole: 'manager',
          completeType: 'force',
          forceReason: reason,
          completedAt: now,
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      await tx.scheduleLog.create({
        data: {
          scheduleId: id,
          action: 'force_complete',
          fromStatus: s.status,
          toStatus: 'completed',
          operatorId: user.id,
          operatorRole: user.roleCode,
          reason,
          detail: { completeType: 'force', completeLabel: '主管强制完工', completedRole: 'manager', reason },
          createdAt: now,
        },
      });
      await this.audit(
        tx,
        user,
        'schedule_force_complete',
        'production_schedule',
        id,
        s.scheduleNo,
        `主管强制完工 ${s.scheduleNo}：${reason}`,
        { reason, fromStatus: s.status },
      );
    });
    return this.overview(user);
  }

  async rebindSchedule(
    user: AuthUser,
    idRaw: string,
    dto: RebindScheduleDto,
  ): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const id = bigId(idRaw, '排产单');
    await this.prisma.$transaction(async (tx) => {
      const s = await tx.productionSchedule.findUnique({ where: { id } });
      if (!s) throw new NotFoundException('排产单不存在');
      if (s.kingdeeOrderNo || ['withdrawn', 'completed'].includes(s.status)) {
        throw new BadRequestException('该排产单不能补绑工单');
      }
      const lineKey = String(dto.kingdeeLineKey ?? '').trim();
      const orderNo = String(dto.kingdeeOrderNo ?? '').trim();
      const inputLabel = lineKey || orderNo;
      if (!inputLabel) throw new BadRequestException('请选择要补绑的金蝶工单');
      const resolved = await resolveManagerWorkOrder(tx, dto);
      if (resolved.ambiguousBillNo) {
        throw new BadRequestException(`工单 ${resolved.ambiguousBillNo} 有多个车间/物料明细，请从工单池重新选择具体工单`);
      }
      const order = resolved.line;
      if (!order) throw new BadRequestException(`工单池没有 ${inputLabel}，请先刷新金蝶工单`);
      if (!(WS_CODES as readonly string[]).includes(order.workshopCode ?? '')) {
        throw new BadRequestException('该工单不属于超焊/板包车间，不能在 MES 排产');
      }
      if (isWorkOrderClosed(order)) {
        throw new BadRequestException(`工单 ${order.billNo} 已关闭，不能补绑`);
      }
      if (order.workshopCode !== s.workshopCode) {
        throw new BadRequestException('工单车间与排产单不一致，不能补绑');
      }
      const occupied = await this.occupiedForOrder(tx, order.lineKey, s.id);
      const rawRemain = order.plannedQty - occupied.scheduled - occupied.draft;
      const remain = Math.max(0, rawRemain);
      const diffReason = String(dto.diffReason ?? '').trim();
      if (s.qty > remain && !diffReason) {
        throw new BadRequestException('超过工单当前可排量，必须填写差异/补绑原因');
      }
      await tx.productionSchedule.update({
        where: { id },
        data: {
          kingdeeOrderNo: order.billNo,
          kingdeeLineKey: order.lineKey,
          source: 'kingdee',
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      await tx.scheduleLog.create({
        data: {
          scheduleId: id,
          action: 'rebind',
          fromStatus: s.status,
          toStatus: s.status,
          operatorId: user.id,
          operatorRole: user.roleCode,
          reason: diffReason || '金蝶工单同步后补绑',
          detail: {
            from: '未绑工单',
            to: order.billNo,
            toKey: order.lineKey,
            diffReason,
            bindDifferenceReason: diffReason,
            orderSource: '金蝶后补绑',
          },
          createdAt: now,
        },
      });
      await this.audit(
        tx,
        user,
        'schedule_rebind',
        'production_schedule',
        id,
        s.scheduleNo,
        `补绑工单 ${s.scheduleNo} → ${order.billNo}${diffReason ? `：${diffReason}` : ''}`,
        { from: s.kingdeeOrderNo ?? null, to: order.billNo, toKey: order.lineKey, diffReason },
      );
    });
    return this.overview(user);
  }

  // ---------------------------------------------------------------------------
  // 异常处理
  // ---------------------------------------------------------------------------
  async closeException(
    user: AuthUser,
    idRaw: string,
    dto: CloseExceptionDto,
  ): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const id = bigId(idRaw, '异常单');
    await this.prisma.$transaction(async (tx) => {
      const e = await tx.exceptionRecord.findUnique({ where: { id } });
      if (!e) throw new NotFoundException('异常单不存在');
      if (e.status === 'closed') throw new BadRequestException('该异常已关闭');
      const returnMatch = /退货单\s+(TH-\d+)/.exec(e.remark ?? '');
      if (returnMatch) {
        const ret = await tx.returnOrder.findFirst({ where: { returnNo: returnMatch[1] } });
        if (ret && ret.status !== 'cancelled') {
          if (ret.status === 'pending_confirm') {
            throw new BadRequestException(`退货单 ${ret.returnNo} 尚未经仓储确认，不能关闭异常`);
          }
          const reworks = await tx.reworkTask.findMany({
            where: { returnOrderId: ret.id },
            orderBy: { id: 'desc' },
          });
          const active = reworks.find((x) => x.status !== 'cancelled');
          if (!active) {
            throw new BadRequestException(`退货单 ${ret.returnNo} 尚未创建返工任务，不能关闭异常`);
          }
          if (active.status !== 'completed') {
            throw new BadRequestException(`返工任务 ${active.reworkNo} 尚未完成，不能关闭异常`);
          }
        }
      }
      const note = String(dto.note ?? '').trim();
      await tx.exceptionRecord.update({
        where: { id },
        data: { status: 'closed', closedBy: user.id, closedAt: now, updatedAt: now },
      });
      await this.audit(
        tx,
        user,
        'close_exception',
        'exception_record',
        id,
        e.exceptionNo,
        `关闭异常 ${e.exceptionNo}${note ? `：${note}` : ''}`,
        { closeNote: note },
      );
    });
    return this.overview(user);
  }
}