import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  DefectCode,
  ExceptionRecord,
  MaterialLogistics,
  Prisma,
  ProductionTask,
  ReworkTask,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { ClockService } from '../../common/clock.service';
import { AuthUser } from '../../common/auth/auth-user';
import { AssignReworkDto, CancelReworkDto, CancelReturnDto, ConfirmReturnDto, CreateReturnDto } from './dto/returns.dto';

type Tx = Prisma.TransactionClient;

const WS_LABEL: Record<string, string> = { CHAO_HAN: '超焊', BAN_BAO: '板包' };
const ROLE_LABEL: Record<string, string> = {
  quality: '品质员',
  warehouse: '仓储员',
  leader: '班组长',
  worker: '员工',
  statistician: '统计员',
  manager: '主管',
  admin: '管理员',
};
const COMPLETION_DIRECTIONS = ['finish_inbound', 'finish_inbound_bb'];
const COMPLETION_EFFECTIVE = ['pending_confirm', 'confirmed'];
const WMS_LABEL: Record<string, string> = {
  pending_generate: '待生成',
  pending_entry: '待录入',
  entered: '已录入',
  difference: '差异',
};
const REWORK_LABEL: Record<string, string> = {
  pending_receive: '待接收',
  in_progress: '进行中',
  completed: '已完成',
  cancelled: '已取消',
};
const RETURN_LABEL: Record<string, string> = {
  pending_confirm: '待确认',
  confirmed: '已确认',
  cancelled: '已取消',
};
const TZ_OFFSET_MS = 8 * 3600_000;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}
function fmtHM(d: Date | null | undefined): string {
  if (!d) return '';
  const sh = new Date(d.getTime() + TZ_OFFSET_MS);
  return `${pad2(sh.getUTCHours())}:${pad2(sh.getUTCMinutes())}`;
}
function fmtDateShort(d: Date | null | undefined): string {
  if (!d) return '';
  return new Date(d.getTime() + TZ_OFFSET_MS).toISOString().slice(5, 10);
}
function str(v: unknown): string {
  return v == null ? '' : String(v).trim();
}
function cleanText(v: unknown, max: number, label: string): string {
  const s = str(v);
  if (s.length > max) throw new BadRequestException(`${label}不能超过 ${max} 字`);
  return s;
}
function parseQty(v: unknown): number {
  const raw = typeof v === 'number' ? String(v) : str(v);
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 && n <= 999999 ? n : NaN;
}
function bigId(v: unknown, label: string): bigint {
  const s = str(v);
  try {
    const id = BigInt(s);
    if (id <= 0n) throw new Error('bad');
    return id;
  } catch {
    throw new NotFoundException(`${label}不存在`);
  }
}
function clipSummary(text: string): string {
  return text.length > 255 ? `${text.slice(0, 252)}...` : text;
}

@Injectable()
export class ReturnsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  // ---------------------------------------------------------------------------
  // 总览：品质发起退货 / 仓储确认退货 / 班组长返工派工
  // ---------------------------------------------------------------------------
  async overview(user: AuthUser): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const date = fmtDateShort(now);

    const [
      returnRows,
      reworkRows,
      exceptionRows,
      taskRows,
      scheduleRows,
      logisticsRows,
      userRows,
      defectCodeRows,
    ] = await Promise.all([
      this.prisma.returnOrder.findMany({ orderBy: [{ id: 'desc' }] }),
      this.prisma.reworkTask.findMany({ orderBy: [{ id: 'asc' }] }),
      this.prisma.exceptionRecord.findMany({
        where: { exceptionCodeName: '品质异常' },
        orderBy: [{ id: 'asc' }],
      }),
      this.prisma.productionTask.findMany({ orderBy: [{ id: 'asc' }] }),
      this.prisma.productionSchedule.findMany(),
      this.prisma.materialLogistics.findMany({
        where: { direction: { in: COMPLETION_DIRECTIONS } },
        orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.sysUser.findMany(),
      this.prisma.defectCode.findMany({ orderBy: [{ sortNo: 'asc' }, { id: 'asc' }] }),
    ]);

    const taskById = new Map<string, ProductionTask>(taskRows.map((t) => [t.id.toString(), t]));
    const scheduleById = new Map<string, (typeof scheduleRows)[number]>(
      scheduleRows.map((s) => [s.id.toString(), s]),
    );
    const logById = new Map<string, MaterialLogistics>(logisticsRows.map((l) => [l.id.toString(), l]));
    const userName = new Map<string, string>(userRows.map((u) => [u.id.toString(), u.name]));
    const defectCodeById = new Map<string, DefectCode>(defectCodeRows.map((d) => [d.id.toString(), d]));
    const latestReworkByReturn = new Map<string, ReworkTask>();
    const activeReworkByReturn = new Map<string, ReworkTask>();
    for (const r of reworkRows) {
      const key = r.returnOrderId.toString();
      latestReworkByReturn.set(key, r);
      if (r.status !== 'cancelled') activeReworkByReturn.set(key, r);
    }
    const exceptionByReturnNo = new Map<string, ExceptionRecord>();
    for (const e of exceptionRows) {
      const m = /退货单\s+(TH-\d+)/.exec(e.remark ?? '');
      if (m && !exceptionByReturnNo.has(m[1])) exceptionByReturnNo.set(m[1], e);
    }

    // 原任务的有效完工物流（转序/入库）
    const completionByTask = new Map<string, MaterialLogistics[]>();
    for (const l of logisticsRows) {
      if (!l.taskId || !COMPLETION_EFFECTIVE.includes(l.status)) continue;
      const key = l.taskId.toString();
      const list = completionByTask.get(key) ?? [];
      list.push(l);
      completionByTask.set(key, list);
    }

    // 已占用退货数量（待确认 + 已确认）
    const reservedByTask = new Map<string, number>();
    for (const r of returnRows) {
      if (!['pending_confirm', 'confirmed'].includes(r.status)) continue;
      const key = r.originalTaskId.toString();
      reservedByTask.set(key, (reservedByTask.get(key) ?? 0) + r.qty);
    }

    const scopedReturns = user.roleCode === 'leader'
      ? returnRows.filter((r) => r.workshopCode === user.workshopCode)
      : returnRows;

    const returns = scopedReturns.map((r) => {
      const task = taskById.get(r.originalTaskId.toString());
      const sched = r.originalScheduleId
        ? scheduleById.get(r.originalScheduleId.toString())
        : task
          ? scheduleById.get(task.scheduleId.toString())
          : undefined;
      const log = r.originalLogisticsId ? logById.get(r.originalLogisticsId.toString()) : undefined;
      const rw = latestReworkByReturn.get(r.id.toString());
      const activeRw = activeReworkByReturn.get(r.id.toString());
      const ex = exceptionByReturnNo.get(r.returnNo);
      const code = r.defectCodeId ? defectCodeById.get(r.defectCodeId.toString()) : undefined;
      return {
        id: r.id.toString(),
        no: r.returnNo,
        taskId: r.originalTaskId.toString(),
        taskNo: task?.taskNo ?? '',
        wsCode: r.workshopCode,
        ws: WS_LABEL[r.workshopCode] ?? r.workshopCode,
        orderNo: sched?.kingdeeOrderNo ?? '',
        scheduleNo: sched?.scheduleNo ?? '',
        product: r.productName,
        qty: r.qty,
        reason: r.reason,
        defectCode: code ? `${code.code} ${code.name}` : '',
        date: fmtDateShort(r.createdAt),
        createdAt: fmtHM(r.createdAt),
        createdBy: r.createdBy ? (userName.get(r.createdBy.toString()) ?? '') : '',
        status: RETURN_LABEL[r.status] ?? r.status,
        statusCode: r.status,
        originalLogNo: log?.logNo ?? '',
        originalWmsStatus: log?.wmsStatus ?? '',
        originalWmsLabel: log ? (WMS_LABEL[log.wmsStatus] ?? log.wmsStatus) : '',
        wmsOfflineRequired: r.wmsOfflineRequired,
        wmsOfflineResult: r.wmsOfflineResult ?? '',
        wmsOfflineNote: r.wmsOfflineNote ?? '',
        confirmedBy: r.confirmedBy ? (userName.get(r.confirmedBy.toString()) ?? '') : '',
        confirmedAt: fmtHM(r.confirmedAt),
        rework: rw
          ? {
              id: rw.id.toString(),
              no: rw.reworkNo,
              assigneeName: rw.assigneeName ?? '',
              status: rw.status,
              statusLabel: REWORK_LABEL[rw.status] ?? rw.status,
              assignedAt: fmtHM(rw.assignedAt),
              startedAt: fmtHM(rw.startedAt),
              completedAt: fmtHM(rw.completedAt),
            }
          : null,
        exception: ex
          ? {
              id: ex.id.toString(),
              no: ex.exceptionNo,
              status: ex.status,
              statusLabel: ex.status === 'closed' ? '已关闭' : '未关闭',
            }
          : null,
        canConfirm: r.status === 'pending_confirm',
        canCancel: r.status === 'pending_confirm' && ['quality', 'warehouse'].includes(user.roleCode),
        canRework: r.status === 'confirmed' && !activeRw,
      };
    });

    const stats = {
      pendingConfirm: scopedReturns.filter((r) => r.status === 'pending_confirm').length,
      confirmed: scopedReturns.filter((r) => r.status === 'confirmed').length,
      cancelled: scopedReturns.filter((r) => r.status === 'cancelled').length,
      pendingRework: scopedReturns.filter(
        (r) => r.status === 'confirmed' && !activeReworkByReturn.has(r.id.toString()),
      ).length,
      reworkTodo: Array.from(activeReworkByReturn.values()).filter((r) =>
        ['pending_receive', 'in_progress'].includes(r.status) &&
        (user.roleCode !== 'leader' || r.workshopCode === user.workshopCode),
      ).length,
      reworkDone: Array.from(activeReworkByReturn.values()).filter((r) =>
        r.status === 'completed' &&
        (user.roleCode !== 'leader' || r.workshopCode === user.workshopCode),
      ).length,
    };

    // 品质：可发起退货的原任务（已完工交接/入库，且仍有可退数量）
    const eligibleTasks = user.roleCode !== 'quality'
      ? []
      : taskRows
          .filter((t) => t.status !== 'cancelled' && t.status !== 'withdrawn')
          .map((t) => {
            const logs = completionByTask.get(t.id.toString()) ?? [];
            const completedQty = logs.reduce((a, l) => a + l.qty, 0);
            const returnedQty = reservedByTask.get(t.id.toString()) ?? 0;
            const availableQty = Math.max(0, completedQty - returnedQty);
            const sched = scheduleById.get(t.scheduleId.toString());
            return {
              id: t.id.toString(),
              taskNo: t.taskNo,
              wsCode: t.workshopCode,
              ws: WS_LABEL[t.workshopCode] ?? t.workshopCode,
              orderNo: sched?.kingdeeOrderNo ?? '',
              product: `${t.materialCode} ${t.productName}`,
              process: t.processName,
              assigneeName: t.assigneeName,
              completedQty,
              returnedQty,
              availableQty,
              wmsRequired: logs.some((l) => l.wmsStatus === 'entered'),
              completionLogs: logs.map((l) => ({
                id: l.id.toString(),
                no: l.logNo,
                qty: l.qty,
                status: l.status,
                wmsStatus: l.wmsStatus,
                wmsLabel: WMS_LABEL[l.wmsStatus] ?? l.wmsStatus,
              })),
            };
          })
          .filter((t) => t.completedQty > 0 && t.availableQty > 0);

    const defectCodes = user.roleCode === 'quality'
      ? defectCodeRows.filter((d) => d.enabled).map((d) => ({
          id: d.id.toString(),
          code: d.code,
          name: d.name,
          type: d.type,
        }))
      : [];

    const workers = user.roleCode === 'leader'
      ? userRows
          .filter((u) => u.roleCode === 'worker' && u.workshopCode === user.workshopCode && u.enabled)
          .map((u) => ({
            id: u.id.toString(),
            name: u.name,
            employeeNo: u.employeeNo,
            workshopCode: u.workshopCode,
          }))
      : [];

    return {
      date,
      now: fmtHM(now),
      user: {
        id: user.id.toString(),
        name: user.name,
        roleCode: user.roleCode,
        roleLabel: ROLE_LABEL[user.roleCode] ?? user.roleCode,
        workshopCode: user.workshopCode ?? '',
        workshopName: user.workshopCode ? (WS_LABEL[user.workshopCode] ?? user.workshopCode) : '',
      },
      stats,
      returns,
      eligibleTasks,
      defectCodes,
      workers,
    };
  }

  // ---------------------------------------------------------------------------
  // 品质：创建退货单 + 同步生成品质异常
  // ---------------------------------------------------------------------------
  async create(user: AuthUser, dto: CreateReturnDto): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const taskId = bigId(dto.taskId, '原任务');
    const qty = parseQty(dto.qty);
    if (!Number.isInteger(qty)) throw new BadRequestException('退货数量必须为大于 0 的整数');
    const reason = cleanText(dto.reason, 255, '退货原因');
    if (!reason) throw new BadRequestException('退货原因必填');

    let defectCode: DefectCode | null = null;
    if (dto.defectCodeId != null && str(dto.defectCodeId) !== '') {
      defectCode = await this.prisma.defectCode.findUnique({ where: { id: bigId(dto.defectCodeId, '不良代码') } });
      if (!defectCode) throw new BadRequestException('不良代码不存在，请刷新后重选');
      if (!defectCode.enabled) throw new BadRequestException('所选不良代码已停用，请刷新后重选');
    }
    const requestedLogId =
      dto.originalLogisticsId != null && str(dto.originalLogisticsId) !== ''
        ? bigId(dto.originalLogisticsId, '原物流')
        : null;

    const task = await this.prisma.productionTask.findUnique({ where: { id: taskId } });
    if (!task) throw new NotFoundException('原任务不存在');
    if (['cancelled', 'withdrawn'].includes(task.status)) {
      throw new BadRequestException('已撤回/已取消任务不能创建退货单');
    }

    const completionLogs = await this.prisma.materialLogistics.findMany({
      where: {
        taskId: task.id,
        direction: { in: COMPLETION_DIRECTIONS },
        status: { in: COMPLETION_EFFECTIVE },
      },
      orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
    });
    if (!completionLogs.length) {
      throw new BadRequestException('该任务尚未完工交接（转序/入库），不能创建退货单；请走次品登记流程');
    }
    const completedQty = completionLogs.reduce((a, l) => a + l.qty, 0);
    if (completionLogs.length > 1 && requestedLogId == null) {
      throw new BadRequestException('该任务有多条有效完工物流，请选择退货对应的原物流');
    }
    const originalLog = requestedLogId != null
      ? completionLogs.find((l) => l.id === requestedLogId)
      : (completionLogs.find((l) => l.status === 'confirmed') ?? completionLogs[0]);
    if (!originalLog) {
      throw new BadRequestException('所选原物流不属于该任务的有效完工物流，请刷新后重选');
    }
    if (qty > originalLog.qty) {
      throw new BadRequestException(`退货数量不能超过所选原物流数量（最多 ${originalLog.qty} 件），多条物流请分批创建退货单`);
    }
    const wmsOfflineRequired = originalLog.wmsStatus === 'entered';

    let result: { returnNo: string; exceptionNo: string; id: string } = { returnNo: '', exceptionNo: '', id: '' };
    await this.prisma.$transaction(async (tx) => {
      // 锁定原任务，避免品质并发创建导致累计退货数量超退
      await tx.$queryRaw`SELECT id FROM production_task WHERE id = ${task.id} FOR UPDATE`;
      const existingReturns = await tx.returnOrder.findMany({
        where: { originalTaskId: task.id, status: { in: ['pending_confirm', 'confirmed'] } },
        select: { qty: true },
      });
      const returnedQty = existingReturns.reduce((a, r) => a + r.qty, 0);
      const available = Math.max(0, completedQty - returnedQty);
      if (available <= 0) {
        throw new BadRequestException('该任务可退数量为 0，不能重复创建退货单');
      }
      if (qty > available) {
        throw new BadRequestException(`退货数量不能超过原任务可退数量（最多 ${available} 件）`);
      }

      const returnNo = await this.nextReturnNo(tx);
      const exceptionNo = await this.nextExceptionNo(tx);
      const exCode = await tx.exceptionCode.findFirst({ where: { code: 'QUAL' } });

      const ret = await tx.returnOrder.create({
        data: {
          returnNo,
          originalTaskId: task.id,
          originalScheduleId: task.scheduleId,
          workshopCode: task.workshopCode,
          productId: task.productId,
          productName: `${task.materialCode} ${task.productName}`,
          qty,
          reason,
          defectCodeId: defectCode?.id ?? null,
          status: 'pending_confirm',
          originalLogisticsId: originalLog?.id ?? null,
          wmsOfflineRequired,
          createdBy: user.id,
          createdAt: now,
          updatedAt: now,
        },
      });

      await tx.exceptionRecord.create({
        data: {
          exceptionNo,
          scheduleId: task.scheduleId,
          taskId: task.id,
          workshopCode: task.workshopCode,
          type: '品质',
          exceptionCodeId: exCode?.id ?? null,
          exceptionCodeName: exCode?.name ?? '品质异常',
          occurredAt: now,
          durationMinutes: 0,
          responsibleProcess: task.processName,
          affectedQty: qty,
          remark: `退货单 ${returnNo}：${reason}`,
          status: 'open',
          markedBy: user.id,
          markedAt: now,
          createdAt: now,
          updatedAt: now,
        },
      });

      await tx.operationLog.create({
        data: {
          userId: user.id,
          userName: user.name,
          roleCode: user.roleCode,
          workshopCode: task.workshopCode,
          module: 'returns',
          action: 'create_return',
          entityType: 'return_order',
          entityId: ret.id,
          entityNo: returnNo,
          summary: clipSummary(
            `创建退货单 ${returnNo}（${task.taskNo} · ${qty} 件）：${reason}；同步生成品质异常 ${exceptionNo}`,
          ),
          detail: {
            taskNo: task.taskNo,
            qty,
            reason,
            defectCode: defectCode ? `${defectCode.code} ${defectCode.name}` : '',
            originalLogNo: originalLog?.logNo ?? '',
            wmsOfflineRequired,
            exceptionNo,
          },
        },
      });
      result = { returnNo, exceptionNo, id: ret.id.toString() };
    });

    const ov = await this.overview(user);
    return { ...ov, lastCreated: result };
  }

  // ---------------------------------------------------------------------------
  // 仓储：确认退货；原物流已入 WMS 必须登记线下冲减结果和备注
  // ---------------------------------------------------------------------------
  async confirm(user: AuthUser, idRaw: string, dto: ConfirmReturnDto): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const id = bigId(idRaw, '退货单');
    const wmsOfflineResult = cleanText(dto.wmsOfflineResult, 255, 'WMS 线下冲减结果');
    const wmsOfflineNote = cleanText(dto.wmsOfflineNote, 255, 'WMS 线下处理备注');

    const ret = await this.prisma.returnOrder.findUnique({ where: { id } });
    if (!ret) throw new NotFoundException('退货单不存在');
    if (ret.status === 'confirmed') throw new BadRequestException('该退货单已确认，不能重复确认');
    if (ret.status !== 'pending_confirm') throw new BadRequestException('该退货单当前状态不能确认');
    if (ret.wmsOfflineRequired && (!wmsOfflineResult || !wmsOfflineNote)) {
      throw new BadRequestException('原物流已入 WMS，必须先登记线下冲减结果和备注后才能确认退货');
    }

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.returnOrder.updateMany({
        where: { id: ret.id, status: 'pending_confirm' },
        data: {
          status: 'confirmed',
          wmsOfflineResult: wmsOfflineResult || null,
          wmsOfflineNote: wmsOfflineNote || null,
          confirmedBy: user.id,
          confirmedAt: now,
          updatedAt: now,
        },
      });
      if (updated.count === 0) throw new BadRequestException('该退货单已确认，不能重复确认');

      await tx.operationLog.create({
        data: {
          userId: user.id,
          userName: user.name,
          roleCode: user.roleCode,
          workshopCode: ret.workshopCode,
          module: 'returns',
          action: 'confirm_return',
          entityType: 'return_order',
          entityId: ret.id,
          entityNo: ret.returnNo,
          summary: clipSummary(
            `确认退货单 ${ret.returnNo}（${ret.qty} 件）` +
              (ret.wmsOfflineRequired ? `；WMS 线下冲减：${wmsOfflineResult}` : ''),
          ),
          detail: {
            qty: ret.qty,
            wmsOfflineRequired: ret.wmsOfflineRequired,
            wmsOfflineResult,
            wmsOfflineNote,
          },
        },
      });
    });

    const ov = await this.overview(user);
    return {
      ...ov,
      lastConfirmed: {
        id: ret.id.toString(),
        no: ret.returnNo,
        qty: ret.qty,
        wmsOfflineRequired: ret.wmsOfflineRequired,
        wmsOfflineResult,
      },
    };
  }

  // ---------------------------------------------------------------------------
  // 品质撤回 / 仓储驳回：仅待确认退货单；取消后释放占用数量并留痕
  // ---------------------------------------------------------------------------
  async cancel(user: AuthUser, idRaw: string, dto: CancelReturnDto): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const id = bigId(idRaw, '退货单');
    const reason = cleanText(dto.reason, 255, '取消原因');
    if (!reason) throw new BadRequestException('取消原因必填');
    const isQuality = user.roleCode === 'quality';
    const verb = isQuality ? '撤回' : '驳回';

    const ret = await this.prisma.returnOrder.findUnique({ where: { id } });
    if (!ret) throw new NotFoundException('退货单不存在');
    if (ret.status === 'cancelled') throw new BadRequestException('该退货单已取消');
    if (ret.status !== 'pending_confirm') {
      throw new BadRequestException(`已确认的退货单不能${verb}`);
    }

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.returnOrder.updateMany({
        where: { id: ret.id, status: 'pending_confirm' },
        data: { status: 'cancelled', updatedAt: now },
      });
      if (updated.count === 0) throw new BadRequestException('退货单状态已变化，请刷新后重试');
      await tx.operationLog.create({
        data: {
          userId: user.id,
          userName: user.name,
          roleCode: user.roleCode,
          workshopCode: ret.workshopCode,
          module: 'returns',
          action: isQuality ? 'withdraw_return' : 'reject_return',
          entityType: 'return_order',
          entityId: ret.id,
          entityNo: ret.returnNo,
          summary: clipSummary(`${isQuality ? '品质撤回' : '仓储驳回'}退货单 ${ret.returnNo}（${ret.qty} 件）：${reason}`),
          detail: {
            action: isQuality ? 'withdraw' : 'reject',
            reason,
            qty: ret.qty,
            originalTaskId: ret.originalTaskId.toString(),
            originalLogisticsId: ret.originalLogisticsId?.toString() ?? '',
          },
        },
      });
    });

    const ov = await this.overview(user);
    return {
      ...ov,
      lastCancelled: {
        id: ret.id.toString(),
        no: ret.returnNo,
        qty: ret.qty,
        action: isQuality ? 'withdraw' : 'reject',
      },
    };
  }

  // ---------------------------------------------------------------------------
  // 班组长：基于已确认退货单创建独立返工任务并派给本车间员工
  // ---------------------------------------------------------------------------
  async rework(user: AuthUser, idRaw: string, dto: AssignReworkDto): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    if (!user.workshopCode) throw new BadRequestException('当前账号未绑定车间');
    const ws = user.workshopCode;
    const id = bigId(idRaw, '退货单');
    const remark = cleanText(dto.remark, 255, '返工说明');

    const ret = await this.prisma.returnOrder.findUnique({ where: { id } });
    if (!ret) throw new NotFoundException('退货单不存在');
    if (ret.workshopCode !== ws) throw new ForbiddenException('只能操作本车间退货单');
    if (ret.status === 'pending_confirm') {
      throw new BadRequestException('退货单尚未经仓储确认，不能创建返工任务');
    }
    if (ret.status !== 'confirmed') {
      throw new BadRequestException('只有已确认的退货单可以创建返工任务');
    }
    const existing = await this.prisma.reworkTask.findFirst({
      where: { returnOrderId: ret.id, status: { not: 'cancelled' } },
    });
    if (existing) throw new BadRequestException(`该退货单已创建返工任务（${existing.reworkNo}）`);

    const assigneeId = bigId(dto.assigneeId, '员工');
    const assignee = await this.prisma.sysUser.findUnique({ where: { id: assigneeId } });
    if (!assignee || assignee.roleCode !== 'worker' || assignee.workshopCode !== ws || !assignee.enabled) {
      throw new BadRequestException('请选择本车间员工');
    }

    let reworkNo = '';
    let reworkId = '';
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM return_order WHERE id = ${ret.id} FOR UPDATE`;
      const active = await tx.reworkTask.findFirst({
        where: { returnOrderId: ret.id, status: { not: 'cancelled' } },
      });
      if (active) throw new BadRequestException(`该退货单已创建返工任务（${active.reworkNo}）`);
      reworkNo = await this.nextReworkNo(tx);
      const rw = await tx.reworkTask.create({
        data: {
          reworkNo,
          returnOrderId: ret.id,
          workshopCode: ret.workshopCode,
          productId: ret.productId,
          productName: ret.productName,
          qty: ret.qty,
          assigneeId: assignee.id,
          assigneeName: assignee.name,
          status: 'pending_receive',
          createdBy: user.id,
          assignedAt: now,
          remark: remark || null,
          version: 0,
          createdAt: now,
          updatedAt: now,
        },
      });
      reworkId = rw.id.toString();
      await tx.operationLog.create({
        data: {
          userId: user.id,
          userName: user.name,
          roleCode: user.roleCode,
          workshopCode: ret.workshopCode,
          module: 'returns',
          action: 'assign_rework',
          entityType: 'rework_task',
          entityId: rw.id,
          entityNo: reworkNo,
          summary: clipSummary(
            `退货单 ${ret.returnNo} 创建返工任务 ${reworkNo}，派给 ${assignee.name}（${ret.qty} 件）`,
          ),
          detail: {
            returnNo: ret.returnNo,
            qty: ret.qty,
            assigneeName: assignee.name,
            assigneeNo: assignee.employeeNo,
            remark,
          },
        },
      });
    });

    const ov = await this.overview(user);
    return {
      ...ov,
      lastRework: {
        id: reworkId,
        no: reworkNo,
        returnNo: ret.returnNo,
        assigneeName: assignee.name,
      },
    };
  }

  // ---------------------------------------------------------------------------
  // 班组长：取消待接收返工派工（取消后可重新派工；已开始/已完成不可取消）
  // ---------------------------------------------------------------------------
  async cancelRework(
    user: AuthUser,
    reworkIdRaw: string,
    dto: CancelReworkDto,
  ): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    if (!user.workshopCode) throw new BadRequestException('当前账号未绑定车间');
    const ws = user.workshopCode;
    const id = bigId(reworkIdRaw, '返工任务');
    const reason = cleanText(dto.reason, 255, '取消原因');
    if (!reason) throw new BadRequestException('取消原因必填');

    const rw = await this.prisma.reworkTask.findUnique({ where: { id } });
    if (!rw) throw new NotFoundException('返工任务不存在');
    if (rw.workshopCode !== ws) throw new ForbiddenException('只能操作本车间返工任务');
    if (rw.status === 'cancelled') throw new BadRequestException('该返工任务已取消');
    if (rw.status === 'completed') throw new BadRequestException('返工任务已完成，不能取消派工');
    if (rw.status === 'in_progress') throw new BadRequestException('员工已开始返工，不能取消派工');
    if (rw.status !== 'pending_receive') throw new BadRequestException('只有待接收的返工任务可以取消派工');

    const ret = await this.prisma.returnOrder.findUnique({ where: { id: rw.returnOrderId } });
    if (ret?.status === 'cancelled') throw new BadRequestException('退货单已取消，不能操作返工任务');
    const returnNo = ret?.returnNo ?? '';

    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.reworkTask.updateMany({
        where: { id: rw.id, status: 'pending_receive' },
        data: { status: 'cancelled', updatedAt: now, version: { increment: 1 } },
      });
      if (updated.count === 0) throw new BadRequestException('返工任务状态已变化，请刷新后重试');
      await tx.operationLog.create({
        data: {
          userId: user.id,
          userName: user.name,
          roleCode: user.roleCode,
          workshopCode: rw.workshopCode,
          module: 'returns',
          action: 'cancel_rework',
          entityType: 'rework_task',
          entityId: rw.id,
          entityNo: rw.reworkNo,
          summary: clipSummary(`取消返工任务 ${rw.reworkNo}（退货单 ${returnNo}）：${reason}`),
          detail: {
            returnNo,
            assigneeName: rw.assigneeName ?? '',
            qty: rw.qty,
            reason,
          },
        },
      });
    });

    const ov = await this.overview(user);
    return {
      ...ov,
      lastReworkCancelled: {
        id: rw.id.toString(),
        no: rw.reworkNo,
        returnNo,
        status: 'cancelled',
      },
    };
  }

  private async nextReturnNo(tx: Tx): Promise<string> {
    const rows = await tx.returnOrder.findMany({
      where: { returnNo: { startsWith: 'TH-' } },
      select: { returnNo: true },
    });
    let max = 0;
    for (const r of rows) {
      const seq = Number(r.returnNo.slice(3));
      if (Number.isFinite(seq) && seq > max) max = seq;
    }
    return `TH-${String(max + 1).padStart(4, '0')}`;
  }

  private async nextReworkNo(tx: Tx): Promise<string> {
    const rows = await tx.reworkTask.findMany({
      where: { reworkNo: { startsWith: 'RW-' } },
      select: { reworkNo: true },
    });
    let max = 0;
    for (const r of rows) {
      const seq = Number(r.reworkNo.slice(3));
      if (Number.isFinite(seq) && seq > max) max = seq;
    }
    return `RW-${String(max + 1).padStart(4, '0')}`;
  }

  private async nextExceptionNo(tx: Tx): Promise<string> {
    const rows = await tx.exceptionRecord.findMany({
      where: { exceptionNo: { startsWith: 'YC-' } },
      select: { exceptionNo: true },
    });
    let max = 0;
    for (const r of rows) {
      const seq = Number(r.exceptionNo.slice(3));
      if (Number.isFinite(seq) && seq > max) max = seq;
    }
    return `YC-${String(max + 1).padStart(4, '0')}`;
  }
}