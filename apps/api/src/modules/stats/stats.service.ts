import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  AttendanceSegment,
  AttendanceShift,
  DefectReport,
  ExceptionRecord,
  FirstArticleInspection,
  MaterialLogistics,
  Prisma,
  ProductionSchedule,
  ProductionTask,
  SysUser,
  WorkReport,
  WorkReportEditLog,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { ClockService } from '../../common/clock.service';
import { AuthUser } from '../../common/auth/auth-user';
import {
  BatchReviewStatsDto,
  CreateStatsExportDto,
  EditStatsReportDto,
  ReturnStatsReportDto,
} from './dto/stats.dto';

type Tx = Prisma.TransactionClient;

const WS_CODES = ['CHAO_HAN', 'BAN_BAO'] as const;
const WS_NAME: Record<string, string> = { CHAO_HAN: '超焊', BAN_BAO: '板包' };
const TZ_OFFSET_MS = 8 * 3600_000;

const TASK_STATUS_LABEL: Record<string, string> = {
  pending_receive: '待接收',
  in_progress: '进行中',
  pending_report: '待总报',
  returned_todo: '已退回待改',
  completed: '已完成',
  cancelled: '已取消',
};
const REPORT_STATUS_LABEL: Record<string, string> = {
  draft: '草稿',
  pending_leader_confirm: '待班组长确认',
  pending_stats_review: '待统计复核',
  reviewed: '已复核',
  returned: '已退回',
};
const SCHEDULE_STATUS_LABEL: Record<string, string> = {
  draft: '草稿',
  pending_receive: '待接收',
  received: '已接收',
  in_progress: '执行中',
  completed: '已完成',
  withdrawn: '已撤回',
};
const SHIFT_STATUS_LABEL: Record<string, string> = {
  not_started: '未上班',
  working: '上班中',
  resting: '休息中',
  off_duty: '已下班',
};
const LOGISTICS_STATUS_LABEL: Record<string, string> = {
  draft: '草稿',
  pending_confirm: '待确认',
  confirmed: '已确认',
  rejected: '已驳回',
  withdrawn: '已撤回',
  voided: '已作废',
};
const WMS_STATUS_LABEL: Record<string, string> = {
  pending_generate: '待生成',
  pending_entry: '待录入',
  entered: '已录入',
  difference: '差异',
};
const DEFECT_STATUS_LABEL: Record<string, string> = {
  draft: '草稿',
  pending_receive: '待接收',
  pending_judge: '待判定',
  returned: '已退回',
  judged: '已判定',
};
const JUDGE_LABEL: Record<string, string> = { rework: '返修', scrap: '报废' };

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function shDate(d: Date): Date {
  return new Date(d.getTime() + TZ_OFFSET_MS);
}

function fmtYmdSh(d: Date | null | undefined): string {
  if (!d) return '—';
  const sh = shDate(d);
  return `${sh.getUTCFullYear()}-${pad2(sh.getUTCMonth() + 1)}-${pad2(sh.getUTCDate())}`;
}

function fmtYmdUtc(d: Date | null | undefined): string {
  if (!d) return '—';
  return d.toISOString().slice(0, 10);
}

function fmtHM(d: Date | null | undefined): string {
  if (!d) return '—';
  const sh = shDate(d);
  return `${pad2(sh.getUTCHours())}:${pad2(sh.getUTCMinutes())}`;
}

function fmtDateTime(d: Date | null | undefined): string {
  if (!d) return '—';
  return `${fmtYmdSh(d)} ${fmtHM(d)}`;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function productLabel(code: string | null | undefined, name: string | null | undefined): string {
  const n = name ?? '';
  return code ? `${code} ${n}`.trim() : n || '—';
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

function minutesBetween(start: Date, end: Date): number {
  return Math.max(0, Math.round((end.getTime() - start.getTime()) / 60000));
}

interface SegView {
  label: string;
  start: string;
  end: string;
  durationMin: number;
  open: boolean;
}

@Injectable()
export class StatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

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
        module: 'stats',
        action,
        entityType,
        entityId,
        entityNo,
        summary,
        detail: detail === undefined ? undefined : (detail as Prisma.InputJsonValue),
      },
    });
  }

  private async completionOccupied(tx: Tx | PrismaService, taskId: bigint): Promise<number> {
    const rows = await tx.materialLogistics.findMany({
      where: {
        taskId,
        direction: { in: ['finish_inbound', 'finish_inbound_bb'] },
        status: { in: ['pending_confirm', 'confirmed'] },
      },
      select: { qty: true },
    });
    return rows.reduce((a, r) => a + r.qty, 0);
  }

  // ---------- 统计工作台 / 台账总览 ----------
  async overview(user: AuthUser): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const todayStr = this.clock.bizDate(now);
    const todayUtc = new Date(`${todayStr}T00:00:00.000Z`);

    const [
      users,
      schedules,
      tasks,
      reports,
      editLogs,
      defects,
      inspections,
      logistics,
      batches,
      exceptions,
      exceptionCodes,
      shifts,
    ] = await Promise.all([
      this.prisma.sysUser.findMany({ orderBy: { id: 'asc' } }),
      this.prisma.productionSchedule.findMany({ orderBy: { id: 'asc' } }),
      this.prisma.productionTask.findMany({ orderBy: { id: 'asc' } }),
      this.prisma.workReport.findMany({ orderBy: { id: 'asc' } }),
      this.prisma.workReportEditLog.findMany({ orderBy: { createdAt: 'asc' } }),
      this.prisma.defectReport.findMany({ orderBy: { id: 'asc' } }),
      this.prisma.firstArticleInspection.findMany({ orderBy: { id: 'asc' } }),
      this.prisma.materialLogistics.findMany({ orderBy: { submittedAt: 'desc' } }),
      this.prisma.wmsEntryBatch.findMany(),
      this.prisma.exceptionRecord.findMany({ orderBy: { occurredAt: 'desc' } }),
      this.prisma.exceptionCode.findMany(),
      this.prisma.attendanceShift.findMany({ where: { bizDate: todayUtc } }),
    ]);

    const shiftIds = shifts.map((s) => s.id);
    const segments: AttendanceSegment[] = shiftIds.length
      ? await this.prisma.attendanceSegment.findMany({
          where: { shiftId: { in: shiftIds } },
          orderBy: { startAt: 'asc' },
        })
      : [];

    const userById = new Map<string, SysUser>();
    for (const u of users) userById.set(u.id.toString(), u);
    const userName = (id: bigint | null | undefined): string =>
      id == null ? '—' : (userById.get(id.toString())?.name ?? '—');

    const scheduleById = new Map<string, ProductionSchedule>();
    for (const s of schedules) scheduleById.set(s.id.toString(), s);
    const taskById = new Map<string, ProductionTask>();
    for (const t of tasks) taskById.set(t.id.toString(), t);
    const exCodeById = new Map<string, { code: string; name: string }>();
    for (const c of exceptionCodes) exCodeById.set(c.id.toString(), { code: c.code, name: c.name });
    const batchById = new Map<string, { batchNo: string }>();
    for (const b of batches) batchById.set(b.id.toString(), { batchNo: b.batchNo });

    const editsByReport = new Map<string, WorkReportEditLog[]>();
    for (const l of editLogs) {
      const key = l.reportId.toString();
      const list = editsByReport.get(key) ?? [];
      list.push(l);
      editsByReport.set(key, list);
    }
    const exceptionsByTask = new Map<string, ExceptionRecord[]>();
    for (const e of exceptions) {
      if (e.taskId == null) continue;
      const key = e.taskId.toString();
      const list = exceptionsByTask.get(key) ?? [];
      list.push(e);
      exceptionsByTask.set(key, list);
    }
    const reportByTask = new Map<string, WorkReport>();
    for (const r of reports) reportByTask.set(r.taskId.toString(), r);
    const occupiedByTask = new Map<string, number>();
    for (const d of logistics) {
      if (d.taskId == null) continue;
      if (!['finish_inbound', 'finish_inbound_bb'].includes(d.direction)) continue;
      if (!['pending_confirm', 'confirmed'].includes(d.status)) continue;
      const key = d.taskId.toString();
      occupiedByTask.set(key, (occupiedByTask.get(key) ?? 0) + d.qty);
    }

    // ----- 报工视图 -----
    const reportViews = reports.map((r) => {
      const task = taskById.get(r.taskId.toString());
      const schedule = scheduleById.get(r.scheduleId.toString());
      const logs = editsByReport.get(r.id.toString()) ?? [];
      const ex = exceptionsByTask.get(r.taskId.toString())?.[0];
      const hasPhoto = r.photoFileId != null;
      const photoChecked = hasPhoto && r.leaderConfirmBy != null;
      const occupied = occupiedByTask.get(r.taskId.toString()) ?? 0;
      const floor = r.defectQty + r.returnedHoldQty + occupied;
      return {
        id: r.id.toString(),
        no: r.reportNo,
        date: fmtYmdUtc(r.reportDate),
        wsCode: r.workshopCode,
        ws: WS_NAME[r.workshopCode] ?? r.workshopCode,
        taskId: r.taskId.toString(),
        taskNo: task?.taskNo ?? '—',
        scheduleId: r.scheduleId.toString(),
        scheduleNo: schedule?.scheduleNo ?? '—',
        orderNo: schedule?.kingdeeOrderNo ?? '—',
        ownerId: r.ownerUserId.toString(),
        ownerName: userName(r.ownerUserId),
        owner: userName(r.ownerUserId),
        productCode: task?.materialCode ?? '',
        productName: task?.productName ?? '',
        productLabel: productLabel(task?.materialCode, task?.productName),
        processName: task?.processName ?? '—',
        hourlyTotal: r.hourlyTotalQty,
        total: r.totalQty,
        defect: r.defectQty,
        defectHold: r.returnedHoldQty,
        occupied,
        floor,
        qualified: r.qualifiedQty,
        hours: Number(r.workHours),
        oweQty: task?.oweQty ?? 0,
        owe: task && task.oweQty > 0 ? (task.oweReason ?? '') : '',
        oweReason: task && task.oweQty > 0 ? (task.oweReason ?? '') : '',
        status: r.status,
        statusLabel: REPORT_STATUS_LABEL[r.status] ?? r.status,
        source: r.source,
        diff: r.source === 'resubmit' ? '退回重提' : '',
        hasPhoto,
        photoRequired: hasPhoto,
        photoCount: r.photoCount,
        photoChecked,
        photoCheckedBy: photoChecked ? userName(r.leaderConfirmBy) : '',
        photoCheckedAt: photoChecked ? fmtHM(r.leaderConfirmAt) : '',
        exCode: ex?.exceptionCodeName ?? '',
        exMin: ex?.durationMinutes ?? 0,
        exProc: ex?.responsibleProcess ?? '',
        returnedReason: r.returnedReason ?? '',
        returnedBy: userName(r.returnedBy),
        returnedAt: r.returnedAt ? fmtHM(r.returnedAt) : '',
        returnedRole: r.returnedRole ?? '',
        reviewedBy: userName(r.reviewedBy),
        reviewedAt: r.reviewedAt ? fmtHM(r.reviewedAt) : '',
        submittedAt: r.submittedAt ? fmtHM(r.submittedAt) : '',
        createdAt: r.createdAt.toISOString(),
        editLog: logs.map((l) => ({
          from: l.oldTotalQty ?? 0,
          to: l.newTotalQty ?? 0,
          reason: l.reason ?? '',
          why: l.reason ?? '',
          at: fmtHM(l.createdAt),
          by: l.operatorName ?? userName(l.operatorId),
          source: l.source,
        })),
      };
    });
    // ----- 任务视图（在制/合格口径） -----
    const taskViews = tasks.map((t) => {
      const schedule = scheduleById.get(t.scheduleId.toString());
      const report = reportByTask.get(t.id.toString());
      const hold = report?.returnedHoldQty ?? 0;
      const qualified = Math.max(0, t.reportedQty - t.defectQty - hold);
      const wip = Math.max(0, t.plannedQty - qualified - t.scrapQty);
      return {
        id: t.id.toString(),
        taskNo: t.taskNo,
        scheduleId: t.scheduleId.toString(),
        scheduleNo: schedule?.scheduleNo ?? '—',
        orderNo: schedule?.kingdeeOrderNo ?? '—',
        wsCode: t.workshopCode,
        ws: WS_NAME[t.workshopCode] ?? t.workshopCode,
        productCode: t.materialCode,
        productName: t.productName,
        productLabel: productLabel(t.materialCode, t.productName),
        processName: t.processName,
        smallProc: t.smallProc,
        owner: t.assigneeName,
        assigneeName: t.assigneeName,
        qty: t.plannedQty,
        plannedQty: t.plannedQty,
        reported: t.reportedQty,
        reportedQty: t.reportedQty,
        defectQty: t.defectQty,
        defectHold: hold,
        defectTotal: t.defectQty + hold,
        qualified,
        wip,
        reworkQty: t.reworkQty,
        scrapQty: t.scrapQty,
        oweQty: t.oweQty,
        oweReason: t.oweReason ?? '',
        isOverProduced: t.isOverProduced,
        isInsert: t.isInsert,
        status: t.status,
        statusLabel: TASK_STATUS_LABEL[t.status] ?? t.status,
        startedAt: t.startedAt ? fmtDateTime(t.startedAt) : '—',
        endedAt: t.endedAt ? fmtDateTime(t.endedAt) : '—',
        completedAt: t.completedAt ? fmtDateTime(t.completedAt) : '—',
      };
    });
    const taskViewById = new Map<string, (typeof taskViews)[number]>();
    for (const t of taskViews) taskViewById.set(t.id, t);

    // ----- 排产视图 -----
    const scheduleViews = schedules.map((s) => ({
      id: s.id.toString(),
      scheduleNo: s.scheduleNo,
      no: s.scheduleNo,
      wsCode: s.workshopCode,
      ws: WS_NAME[s.workshopCode] ?? s.workshopCode,
      date: fmtYmdSh(s.createdAt),
      productCode: s.materialCode,
      productName: s.productName,
      productLabel: productLabel(s.materialCode, s.productName),
      qty: s.qty,
      orderNo: s.kingdeeOrderNo ?? '—',
      status: s.status,
      statusLabel: SCHEDULE_STATUS_LABEL[s.status] ?? s.status,
    }));

    // ----- 异常视图 -----
    const exceptionViews = exceptions
      .map((e) => {
        const task = e.taskId != null ? taskById.get(e.taskId.toString()) : undefined;
        const schedule =
          e.scheduleId != null
            ? scheduleById.get(e.scheduleId.toString())
            : task
              ? scheduleById.get(task.scheduleId.toString())
              : undefined;
        const codeMap = e.exceptionCodeId != null ? exCodeById.get(e.exceptionCodeId.toString()) : undefined;
        const wsCode = e.workshopCode || task?.workshopCode || schedule?.workshopCode || '';
        return {
          id: e.id.toString(),
          no: e.exceptionNo,
          exNo: e.exceptionNo,
          date: fmtYmdSh(e.occurredAt),
          type: e.type || '—',
          exCode: codeMap?.code ?? '—',
          codeName: e.exceptionCodeName ?? codeMap?.name ?? '—',
          taskId: e.taskId?.toString() ?? '',
          taskNo: task?.taskNo ?? '—',
          scheduleId: (e.scheduleId ?? task?.scheduleId)?.toString() ?? '',
          scheduleNo: schedule?.scheduleNo ?? '—',
          orderNo: schedule?.kingdeeOrderNo ?? '—',
          wsCode,
          ws: WS_NAME[wsCode] ?? wsCode ?? '—',
          product: task ? productLabel(task.materialCode, task.productName) : schedule ? productLabel(schedule.materialCode, schedule.productName) : '—',
          process: e.responsibleProcess ?? task?.processName ?? '—',
          impact: e.affectedQty ?? 0,
          duration: e.durationMinutes,
          note: e.remark ?? '未填写说明',
          status: e.status,
          statusLabel: e.status === 'closed' ? '已关闭' : '未关闭',
          marker: userName(e.markedBy),
          closer: userName(e.closedBy),
          closedAt: fmtDateTime(e.closedAt),
          occurredAt: e.occurredAt.toISOString(),
        };
      })
      .sort((a, b) => {
        const ca = a.status === 'closed' ? 1 : 0;
        const cb = b.status === 'closed' ? 1 : 0;
        return ca - cb || String(b.date).localeCompare(String(a.date)) || String(b.no).localeCompare(String(a.no));
      });

    // ----- 考勤（当日业务日） -----
    const shiftByUser = new Map<string, AttendanceShift>();
    for (const s of shifts) shiftByUser.set(s.userId.toString(), s);
    const segmentsByShift = new Map<string, AttendanceSegment[]>();
    for (const seg of segments) {
      const key = seg.shiftId.toString();
      const list = segmentsByShift.get(key) ?? [];
      list.push(seg);
      segmentsByShift.set(key, list);
    }
    const taskHoursByUser = new Map<string, number>();
    for (const r of reports) {
      if (fmtYmdUtc(r.reportDate) !== todayStr) continue;
      if (!['pending_leader_confirm', 'pending_stats_review', 'reviewed'].includes(r.status)) continue;
      const key = r.ownerUserId.toString();
      taskHoursByUser.set(key, (taskHoursByUser.get(key) ?? 0) + Number(r.workHours));
    }
    const attendanceUsers = WS_CODES.flatMap((ws) => {
      const list = users.filter(
        (u) => u.enabled && u.workshopCode === ws && (u.roleCode === 'worker' || u.roleCode === 'leader'),
      );
      return [...list.filter((u) => u.roleCode === 'worker'), ...list.filter((u) => u.roleCode === 'leader')];
    });
    const attendance = attendanceUsers.map((u) => {
      const wsCode = u.workshopCode ?? '';
      const shift = shiftByUser.get(u.id.toString());
      const segs = shift ? (segmentsByShift.get(shift.id.toString()) ?? []) : [];
      const workSegs = segs.filter((s) => s.type === 'work').sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
      const restSegs = segs.filter((s) => s.type === 'rest').sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
      const status = shift?.status ?? 'not_started';
      let effMin = 0;
      let restMin = 0;
      const segViews: SegView[] = [];
      const breakViews: SegView[] = [];
      workSegs.forEach((s, i) => {
        const end = s.endAt ?? now;
        const dur = minutesBetween(s.startAt, end);
        if (s.endAt == null && status !== 'working') {
          // 异常数据：有未闭合上班段但非上班状态时仍按当前时间折算
        }
        effMin += dur;
        segViews.push({
          label: `第 ${i + 1} 段`,
          start: fmtHM(s.startAt),
          end: s.endAt ? fmtHM(s.endAt) : '进行中',
          durationMin: dur,
          open: s.endAt == null,
        });
      });
      restSegs.forEach((s, i) => {
        const end = s.endAt ?? now;
        const dur = minutesBetween(s.startAt, end);
        restMin += dur;
        breakViews.push({
          label: `休息 ${i + 1}`,
          start: fmtHM(s.startAt),
          end: s.endAt ? fmtHM(s.endAt) : '进行中',
          durationMin: dur,
          open: s.endAt == null,
        });
      });
      const firstWork = workSegs[0];
      const lastWork = workSegs[workSegs.length - 1];
      const startAt = firstWork?.startAt ?? shift?.clockInAt ?? null;
      const endAt = lastWork?.endAt ?? shift?.clockOutAt ?? null;
      const taskH = round1(taskHoursByUser.get(u.id.toString()) ?? 0);
      return {
        userId: u.id.toString(),
        date: todayStr,
        wsCode,
        ws: WS_NAME[wsCode] ?? wsCode,
        name: u.name,
        no: u.employeeNo,
        employeeNo: u.employeeNo,
        role: u.roleCode,
        roleLabel: u.roleCode === 'leader' ? '班组长' : '员工',
        status,
        statusLabel: SHIFT_STATUS_LABEL[status] ?? status,
        start: startAt ? fmtHM(startAt) : '—',
        end: endAt ? fmtHM(endAt) : '—',
        rest: restMin,
        effMin,
        effH: Number((effMin / 60).toFixed(1)),
        taskH,
        segs: segViews.length ? segViews.map((s) => `${s.start}-${s.end}`).join(' / ') : '—',
        brks: breakViews.length ? breakViews.map((s) => `${s.start}-${s.end}`).join(' / ') : '—',
        segments: segViews,
        breaks: breakViews,
        clockInAt: shift?.clockInAt?.toISOString() ?? null,
        clockOutAt: shift?.clockOutAt?.toISOString() ?? null,
      };
    });

    // ----- 指标 -----
    const activeTasks = taskViews.filter((t) => t.status !== 'cancelled');
    const pendingReports = reportViews.filter((r) => r.status === 'pending_stats_review');
    const pendingLeaderReports = reportViews.filter((r) => r.status === 'pending_leader_confirm');
    const reviewedReports = reportViews.filter((r) => r.status === 'reviewed');
    const reviewedTaskIds = new Set(reviewedReports.map((r) => r.taskId));
    const qualified = activeTasks.reduce((a, t) => a + t.qualified, 0);
    const reviewedQualified = activeTasks.filter((t) => reviewedTaskIds.has(t.id)).reduce((a, t) => a + t.qualified, 0);
    const unreviewedQualified = Math.max(0, qualified - reviewedQualified);
    const unreviewedReports = reportViews.filter(
      (r) => !['reviewed', 'draft', 'returned'].includes(r.status),
    ).length;
    const defectsTotal = activeTasks.reduce((a, t) => a + t.defectTotal, 0);
    const openExceptions = exceptionViews.filter((e) => e.status !== 'closed').length;
    const openTasks = tasks.filter((t) => t.status === 'in_progress' || t.status === 'pending_report').length;
    const metrics = {
      pending: pendingReports.length,
      pendingLeader: pendingLeaderReports.length,
      reviewed: reviewedReports.length,
      reported: activeTasks.reduce((a, t) => a + t.reported, 0),
      qualified,
      reviewedQualified,
      unreviewedQualified,
      unreviewedReports,
      defects: defectsTotal,
      openEx: openExceptions,
      openTasks,
      todo: openExceptions + pendingReports.length,
      pendingAll: pendingReports.length + pendingLeaderReports.length,
    };

    // ----- 七类台账行（报工台账另列，不在台账中心六表内） -----
    const reportLedgerRows = reportViews.map((r) => {
      const t = taskViewById.get(r.taskId);
      return {
        reportNo: r.no,
        date: r.date,
        taskNo: r.taskNo,
        ws: r.ws,
        owner: r.ownerName,
        product: r.productLabel,
        process: r.processName,
        total: r.total,
        defect: r.defect,
        defectHold: r.defectHold,
        qualified: r.qualified,
        hours: r.hours,
        diff: r.diff || '—',
        owe: r.owe || '—',
        exCode: r.exCode || '—',
        status: r.statusLabel,
        _taskId: t?.id ?? r.taskId,
      };
    });

    const dailyRows = scheduleViews
      .filter((s) => ['pending_receive', 'received', 'in_progress', 'completed'].includes(s.status))
      .map((s) => {
        const ts = taskViews.filter((t) => t.scheduleId === s.id && t.status !== 'cancelled');
        const q = ts.reduce((a, t) => a + t.qualified, 0);
        const reviewedQ = ts.filter((t) => reviewedTaskIds.has(t.id)).reduce((a, t) => a + t.qualified, 0);
        const pendingQ = Math.max(0, q - reviewedQ);
        return {
          scheduleNo: s.scheduleNo,
          date: s.date,
          ws: s.ws,
          product: s.productLabel,
          orderNo: s.orderNo,
          planned: s.qty,
          reported: ts.reduce((a, t) => a + t.reported, 0),
          defects: ts.reduce((a, t) => a + t.defectTotal, 0),
          completed: reviewedQ,
          pendingQualified: pendingQ,
          rate: `${(s.qty ? (reviewedQ / s.qty) * 100 : 0).toFixed(1)}%`,
          status: s.statusLabel,
        };
      });

    const materialRows = logistics.map((d) => {
      const task = d.taskId != null ? taskById.get(d.taskId.toString()) : undefined;
      const schedule =
        d.scheduleId != null
          ? scheduleById.get(d.scheduleId.toString())
          : task
            ? scheduleById.get(task.scheduleId.toString())
            : undefined;
      const wsCode = d.workshopCode || task?.workshopCode || '';
      const wms = WMS_STATUS_LABEL[d.wmsStatus] ?? d.wmsStatus;
      const batch = d.wmsBatchId != null ? (batchById.get(d.wmsBatchId.toString())?.batchNo ?? '—') : '—';
      return {
        flowNo: d.logNo,
        date: fmtYmdSh(d.submittedAt),
        time: fmtHM(d.submittedAt),
        dir: d.logTypeName,
        ws: WS_NAME[wsCode] ?? wsCode ?? '—',
        product: task
          ? productLabel(task.materialCode, task.productName)
          : productLabel(null, d.productName ?? '—'),
        route: `${d.fromWarehouseName ?? '—'}→${d.toWarehouseName ?? '—'}`,
        qty: d.qty,
        taskNo: task?.taskNo ?? '—',
        scheduleNo: schedule?.scheduleNo ?? '—',
        orderNo: schedule?.kingdeeOrderNo ?? '—',
        applicant: userName(d.submitterId),
        confirmBy: d.confirmedBy != null ? userName(d.confirmedBy) : '—',
        status: LOGISTICS_STATUS_LABEL[d.status] ?? d.status,
        wms,
        batch,
        note: d.rejectReason || d.voidReason || '—',
      };
    });

    const wipRows = taskViews
      .filter((t) => t.status !== 'cancelled')
      .map((t) => ({
        taskNo: t.taskNo,
        ws: t.ws,
        scheduleNo: t.scheduleNo,
        orderNo: t.orderNo,
        product: t.productLabel,
        process: t.processName,
        need: t.qty,
        total: t.reported,
        defect: t.defectTotal,
        qualified: t.qualified,
        wip: t.wip,
        repair: t.reworkQty,
        scrap: t.scrapQty,
        owner: t.owner,
        status: t.statusLabel,
      }));

    const qualityRows = [
      ...inspections.map((i: FirstArticleInspection) => {
        const task = taskById.get(i.taskId.toString());
        const wsCode = i.workshopCode || task?.workshopCode || '';
        const qualified = i.result === 'qualified';
        const isRecheck = i.inspectionType === 'recheck';
        const statusLabel = qualified ? (isRecheck || i.recheckCount > 0 ? '复检合格' : '首检合格') : '待复检';
        return {
          kind: '首样记录',
          docNo: i.inspectionNo,
          date: fmtYmdSh(i.inspectedAt),
          ws: WS_NAME[wsCode] ?? wsCode ?? '—',
          taskNo: task?.taskNo ?? '—',
          scheduleNo: task ? (scheduleById.get(task.scheduleId.toString())?.scheduleNo ?? '—') : '—',
          product: task ? productLabel(task.materialCode, task.productName) : '—',
          process: task?.processName ?? '—',
          qty: i.sampleQty,
          badOrPass: qualified
            ? `合格${isRecheck ? `（复检 ${i.recheckCount} 次）` : '（首检）'}`
            : `不合格 · 原因 ${i.defectDesc ?? '—'} / 处置 ${i.action ?? '—'}`,
          status: statusLabel,
          judge: i.checkedBy != null ? userName(i.checkedBy) : '—',
          dest: i.batchNo,
          related: task?.taskNo ?? '—',
          person: userName(i.inspectedBy),
          note: `首样件数 ${i.sampleQty} · 复检 ${i.recheckCount} 次`,
        };
      }),
      ...defects.map((d: DefectReport) => {
        const task = taskById.get(d.taskId.toString());
        const wsCode = d.workshopCode || task?.workshopCode || '';
        return {
          kind: '次品单',
          docNo: d.defectNo,
          date: fmtYmdSh(d.createdAt),
          ws: WS_NAME[wsCode] ?? wsCode ?? '—',
          taskNo: task?.taskNo ?? '—',
          scheduleNo: task ? (scheduleById.get(task.scheduleId.toString())?.scheduleNo ?? '—') : '—',
          product: task ? productLabel(task.materialCode, task.productName) : '—',
          process: task?.processName ?? '—',
          qty: d.qty,
          badOrPass: d.defectCodeName,
          status: DEFECT_STATUS_LABEL[d.status] ?? d.status,
          judge: d.judgeResult ? (JUDGE_LABEL[d.judgeResult] ?? d.judgeResult) : '—',
          dest: d.disposition ?? d.returnReason ?? '—',
          related: d.defectNo,
          person: userName(d.ownerUserId),
          note: d.judgeNote ?? d.receiveDiffReason ?? '—',
        };
      }),
    ].sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.docNo).localeCompare(String(a.docNo)));

    const changeRows = editLogs
      .map((l) => {
        const report = reports.find((r) => r.id === l.reportId);
        const task = taskById.get(l.taskId.toString());
        const logs = editsByReport.get(l.reportId.toString()) ?? [];
        const idx = logs.findIndex((x) => x.id === l.id) + 1;
        const wsCode = report?.workshopCode ?? task?.workshopCode ?? '';
        return {
          source: l.source || '统计改数',
          docNo: `ED-${report?.reportNo ?? l.reportId.toString()}-${idx}`,
          date: report ? fmtYmdUtc(report.reportDate) : fmtYmdSh(l.createdAt),
          ws: WS_NAME[wsCode] ?? wsCode ?? '—',
          taskNo: task?.taskNo ?? '—',
          reportNo: report?.reportNo ?? '—',
          oldValue: l.oldTotalQty ?? 0,
          newValue: l.newTotalQty ?? 0,
          reason: l.reason || '—',
          status: '已记录',
          operator: l.operatorName ?? userName(l.operatorId),
          at: fmtDateTime(l.createdAt),
          _sortTime: l.createdAt.getTime(),
        };
      })
      .sort(
        (a, b) =>
          String(b.date).localeCompare(String(a.date)) ||
          b._sortTime - a._sortTime ||
          String(b.docNo).localeCompare(String(a.docNo)),
      )
      .map(({ _sortTime, ...row }) => row);

    return {
      date: todayStr,
      now: fmtHM(now),
      user: {
        id: user.id.toString(),
        name: user.name,
        employeeNo: user.employeeNo,
        roleCode: user.roleCode,
      },
      metrics,
      reports: reportViews,
      tasks: taskViews,
      schedules: scheduleViews,
      attendance,
      exceptions: exceptionViews,
      ledgers: {
        daily: dailyRows,
        report: reportLedgerRows.map(({ _taskId, ...row }) => row),
        material: materialRows,
        wip: wipRows,
        quality: qualityRows,
        exception: exceptionViews,
        change: changeRows,
      },
    };
  }

  // ---------- 统计复核通过 ----------
  async reviewReport(user: AuthUser, idStr: string): Promise<Record<string, unknown>> {
    const id = bigId(idStr, '报工单');
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const r = await tx.workReport.findUnique({ where: { id } });
      if (!r) throw new NotFoundException('报工单不存在');
      if (r.status !== 'pending_stats_review') throw new BadRequestException('该单不在待统计复核状态');
      if (r.returnedHoldQty > 0) {
        throw new BadRequestException(
          `任务有 ${r.returnedHoldQty} 件退回次品待员工重报，重报前不能复核封存`,
        );
      }
      const task = await tx.productionTask.findUnique({ where: { id: r.taskId } });
      await tx.workReport.update({
        where: { id: r.id },
        data: {
          status: 'reviewed',
          reviewedBy: user.id,
          reviewedAt: now,
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      await tx.taskLog.create({
        data: {
          taskId: r.taskId,
          action: 'stats_review',
          operatorId: user.id,
          operatorRole: 'statistician',
          fromStatus: task?.status ?? 'completed',
          toStatus: task?.status ?? 'completed',
          qty: r.totalQty,
          detail: { reportNo: r.reportNo },
          createdAt: now,
        },
      });
      await this.audit(
        tx,
        user,
        'review_report',
        'work_report',
        r.id,
        r.reportNo,
        `统计复核通过 ${r.reportNo}（总报 ${r.totalQty} 件），按单封存`,
        { taskNo: task?.taskNo ?? null },
      );
    });
    return this.overview(user);
  }

  // ---------- 批量复核普通单 ----------
  private isBatchEligible(
    r: WorkReport,
    task: ProductionTask | undefined,
    hasException: boolean,
    hasEdit: boolean,
  ): boolean {
    if (r.status !== 'pending_stats_review') return false;
    if (r.photoFileId != null) return false;
    if (r.defectQty > 0 || r.returnedHoldQty > 0) return false;
    if (r.source === 'resubmit') return false;
    if (!task || task.oweQty > 0) return false;
    if (hasException || hasEdit) return false;
    return true;
  }

  async batchReview(user: AuthUser, dto: BatchReviewStatsDto): Promise<Record<string, unknown>> {
    const ids = Array.from(new Set(dto.ids ?? []));
    if (!ids.length) throw new BadRequestException('请选择待复核报工单');
    const now = this.clock.now();
    const bigIds = ids.map((x) => bigId(x, '报工单'));
    await this.prisma.$transaction(async (tx) => {
      const reports = await tx.workReport.findMany({ where: { id: { in: bigIds } } });
      if (reports.length !== bigIds.length) throw new NotFoundException('部分报工单不存在');
      const taskIds = Array.from(new Set(reports.map((r) => r.taskId)));
      const tasks = await tx.productionTask.findMany({ where: { id: { in: taskIds } } });
      const taskById = new Map(tasks.map((t) => [t.id.toString(), t]));
      const [exceptions, edits] = await Promise.all([
        tx.exceptionRecord.findMany({ where: { taskId: { in: taskIds } }, select: { taskId: true } }),
        tx.workReportEditLog.findMany({ where: { reportId: { in: bigIds } }, select: { reportId: true } }),
      ]);
      const exTaskIds = new Set(exceptions.map((e) => e.taskId?.toString()));
      const editReportIds = new Set(edits.map((e) => e.reportId.toString()));
      for (const r of reports) {
        if (r.status !== 'pending_stats_review') {
          throw new BadRequestException(`报工单 ${r.reportNo} 不在待统计复核状态，不能批量复核`);
        }
        const task = taskById.get(r.taskId.toString());
        const eligible = this.isBatchEligible(
          r,
          task,
          exTaskIds.has(r.taskId.toString()),
          editReportIds.has(r.id.toString()),
        );
        if (!eligible) {
          throw new BadRequestException(
            `报工单 ${r.reportNo} 不属于无照片、无异常普通单，请逐单处理`,
          );
        }
      }
      for (const r of reports) {
        const task = taskById.get(r.taskId.toString());
        await tx.workReport.update({
          where: { id: r.id },
          data: {
            status: 'reviewed',
            reviewedBy: user.id,
            reviewedAt: now,
            version: { increment: 1 },
            updatedAt: now,
          },
        });
        await tx.taskLog.create({
          data: {
            taskId: r.taskId,
            action: 'stats_review',
            operatorId: user.id,
            operatorRole: 'statistician',
            fromStatus: task?.status ?? 'completed',
            toStatus: task?.status ?? 'completed',
            qty: r.totalQty,
            detail: { reportNo: r.reportNo, batch: true },
            createdAt: now,
          },
        });
      }
      await this.audit(
        tx,
        user,
        'batch_review_reports',
        'work_report',
        null,
        null,
        `批量复核 ${reports.length} 张普通报工单：${reports.map((r) => r.reportNo).join('、')}`,
        { ids: reports.map((r) => r.reportNo) },
      );
    });
    return this.overview(user);
  }

  // ---------- 统计退回 ----------
  async returnReport(user: AuthUser, idStr: string, dto: ReturnStatsReportDto): Promise<Record<string, unknown>> {
    const id = bigId(idStr, '报工单');
    const reason = (dto.reason ?? '').trim();
    if (!reason) throw new BadRequestException('退回原因必填');
    if (reason.length > 255) throw new BadRequestException('退回原因不能超过 255 字');
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const r = await tx.workReport.findUnique({ where: { id } });
      if (!r) throw new NotFoundException('报工单不存在');
      if (r.status !== 'pending_stats_review') throw new BadRequestException('该单不在待统计复核状态，不能退回');
      const task = await tx.productionTask.findUnique({ where: { id: r.taskId } });
      if (!task) throw new NotFoundException('关联任务不存在');
      const hours = await tx.workReportHourly.findMany({ where: { reportId: r.id } });
      const hourlySum = hours.reduce((a, h) => a + h.qty, 0);
      await tx.workReport.update({
        where: { id: r.id },
        data: {
          status: 'returned',
          returnedReason: reason,
          returnedBy: user.id,
          returnedRole: 'stat',
          returnedAt: now,
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      await tx.productionTask.update({
        where: { id: task.id },
        data: {
          status: 'returned_todo',
          reportedQty: hourlySum,
          totalReportQty: hourlySum,
          oweQty: 0,
          oweReason: null,
          isOverProduced: false,
          returnedReason: reason,
          returnedBy: user.id,
          returnedRole: 'stat',
          returnedAt: now,
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      const schedule = await tx.productionSchedule.findUnique({ where: { id: task.scheduleId } });
      if (schedule && schedule.status === 'completed') {
        await tx.productionSchedule.update({
          where: { id: schedule.id },
          data: { status: 'in_progress', version: { increment: 1 }, updatedAt: now },
        });
        await tx.scheduleLog.create({
          data: {
            scheduleId: schedule.id,
            action: 'reopen',
            fromStatus: 'completed',
            toStatus: 'in_progress',
            operatorId: user.id,
            operatorRole: 'statistician',
            reason: `统计退回报工单 ${r.reportNo}`,
            detail: { reportNo: r.reportNo },
            createdAt: now,
          },
        });
      }
      await tx.workReportReturnLog.create({
        data: {
          reportId: r.id,
          taskId: task.id,
          role: 'stat',
          operatorId: user.id,
          operatorName: user.name,
          reason,
          createdAt: now,
        },
      });
      await tx.taskLog.create({
        data: {
          taskId: task.id,
          action: 'stats_return',
          operatorId: user.id,
          operatorRole: 'statistician',
          fromStatus: task.status,
          toStatus: 'returned_todo',
          reason,
          detail: { reportNo: r.reportNo, hourlySum },
          createdAt: now,
        },
      });
      await this.audit(
        tx,
        user,
        'return_report',
        'work_report',
        r.id,
        r.reportNo,
        `统计退回报工单 ${r.reportNo}，任务 ${task.taskNo} 改为已退回待改`,
        { reason, hourlySum },
      );
    });
    return this.overview(user);
  }

  // ---------- 统计改数（直接留痕，无需审批） ----------
  async editReport(user: AuthUser, idStr: string, dto: EditStatsReportDto): Promise<Record<string, unknown>> {
    const id = bigId(idStr, '报工单');
    const reason = (dto.reason ?? '').trim();
    if (!reason) throw new BadRequestException('改数必须填写原因');
    if (reason.length > 255) throw new BadRequestException('改数原因不能超过 255 字');
    const to = dto.toTotalQty;
    if (!Number.isInteger(to) || to < 0) throw new BadRequestException('改后总报必须为非负整数');
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const r = await tx.workReport.findUnique({ where: { id } });
      if (!r) throw new NotFoundException('报工单不存在');
      if (!['pending_stats_review', 'reviewed'].includes(r.status)) {
        throw new BadRequestException('只有待统计复核或已复核的报工单可以改数');
      }
      if (to === r.totalQty) throw new BadRequestException('改后总报与原值相同，无需改数');
      const task = await tx.productionTask.findUnique({ where: { id: r.taskId } });
      if (!task) throw new NotFoundException('关联任务不存在');
      const occupied = await this.completionOccupied(tx, task.id);
      const defectTotal = r.defectQty + r.returnedHoldQty;
      const floor = defectTotal + occupied;
      if (to < floor) {
        throw new BadRequestException(
          `改后总报不能低于下限 ${floor} 件（已报次品含退回暂扣 ${defectTotal} 件${
            occupied > 0 ? ` + 已完工交接占用 ${occupied} 件` : ''
          }）`,
        );
      }
      const qualifiedQty = Math.max(0, to - r.defectQty - r.returnedHoldQty);
      await tx.workReport.update({
        where: { id: r.id },
        data: {
          totalQty: to,
          qualifiedQty,
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      const oweQty = Math.max(0, task.plannedQty - to);
      const oweReason =
        to < task.plannedQty ? (task.oweReason?.trim() ? task.oweReason : `统计改数：${reason}`) : null;
      await tx.productionTask.update({
        where: { id: task.id },
        data: {
          reportedQty: to,
          totalReportQty: to,
          oweQty,
          oweReason,
          isOverProduced: to > task.plannedQty,
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      await tx.workReportEditLog.create({
        data: {
          reportId: r.id,
          taskId: task.id,
          source: '统计改数',
          oldTotalQty: r.totalQty,
          newTotalQty: to,
          reason,
          operatorId: user.id,
          operatorRole: 'statistician',
          operatorName: user.name,
          createdAt: now,
        },
      });
      await tx.taskLog.create({
        data: {
          taskId: task.id,
          action: 'stats_edit_qty',
          operatorId: user.id,
          operatorRole: 'statistician',
          fromStatus: task.status,
          toStatus: task.status,
          qty: to,
          reason,
          detail: { reportNo: r.reportNo, oldTotalQty: r.totalQty, newTotalQty: to },
          createdAt: now,
        },
      });
      await this.audit(
        tx,
        user,
        'edit_report_qty',
        'work_report',
        r.id,
        r.reportNo,
        `统计改数 ${r.reportNo}：${r.totalQty} → ${to} 件`,
        { reason, oldTotalQty: r.totalQty, newTotalQty: to },
      );
    });
    return this.overview(user);
  }

  // ---------- 导出留痕 ----------
  async logExport(user: AuthUser, dto: CreateStatsExportDto): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const row = await this.prisma.exportLog.create({
      data: {
        exportType: dto.exportType,
        fileName: dto.fileName.slice(0, 255),
        sheetCount: dto.sheetCount,
        rowCount: dto.rowCount,
        filterJson: (dto.filterJson ?? {}) as Prisma.InputJsonValue,
        operatorId: user.id,
        operatorName: user.name,
        createdAt: now,
      },
    });
    return { id: row.id.toString() };
  }
}