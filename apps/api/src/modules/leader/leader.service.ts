import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  type AttendanceSegment,
  type AttendanceShift,
  type ExceptionRecord,
  type MachineLine,
  type Process,
  type ProductionSchedule,
  type ProductionTask,
  type SmallProcessRecent,
  type SysUser,
  type WorkReport,
  type WorkReportEditLog,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { ClockService } from '../../common/clock.service';
import { AuthUser } from '../../common/auth/auth-user';
import { DispatchTaskDto, ReturnReportDto } from './dto/leader.dto';

type Tx = Prisma.TransactionClient;

const WS_NAME: Record<string, string> = { CHAO_HAN: '超焊', BAN_BAO: '板包' };
const OPEN_STATUSES = ['pending_receive', 'in_progress', 'pending_report', 'returned_todo'];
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
const SHIFT_STATUS_LABEL: Record<string, string> = {
  not_started: '未上班',
  working: '上班中',
  resting: '休息中',
  off_duty: '已下班',
};
const HOUR_MS = 3600_000;
const TZ_OFFSET_MS = 8 * HOUR_MS;

function bigId(v: string, label = '记录'): bigint {
  try {
    const id = BigInt(v);
    if (id <= 0n) throw new Error('bad');
    return id;
  } catch {
    throw new NotFoundException(`${label}不存在`);
  }
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 以 Asia/Shanghai 时区展示时间 HH:mm */
function fmtHM(d: Date | null | undefined): string {
  if (!d) return '—';
  const sh = new Date(d.getTime() + TZ_OFFSET_MS);
  return `${pad2(sh.getUTCHours())}:${pad2(sh.getUTCMinutes())}`;
}

/** 交期展示 MM-DD（数据库 @db.Date 为 UTC 零点） */
function fmtDateShort(d: Date | null | undefined): string {
  if (!d) return '—';
  const sh = new Date(d.getTime() + TZ_OFFSET_MS);
  return `${pad2(sh.getUTCMonth() + 1)}-${pad2(sh.getUTCDate())}`;
}

function normalizeSmallProc(raw: string): { display: string; norm: string } {
  const display = raw.trim();
  const norm = display.replace(/\s+/g, '').toLowerCase();
  return { display, norm };
}

function fmtIso(d: Date | null | undefined): string | null {
  return d ? d.toISOString() : null;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function completeBlockMessage(leaderCount: number, statsCount: number): string | null {
  if (leaderCount > 0 && statsCount > 0) {
    return `还有 ${leaderCount} 张待班组长确认、${statsCount} 张待统计复核，需先完成复核后才能完工结单`;
  }
  if (leaderCount > 0) return `还有 ${leaderCount} 张待班组长确认，需先完成复核后才能完工结单`;
  if (statsCount > 0) return `还有 ${statsCount} 张待统计复核，需先完成复核后才能完工结单`;
  return null;
}

interface ShiftView {
  status: string;
  statusLabel: string;
  clockInAt: string;
  clockOutAt: string;
  effectiveHours: number;
  restMinutes: number;
  segmentsText: string;
  detail: string;
}

interface TaskView {
  id: string;
  taskNo: string;
  scheduleId: string;
  scheduleNo: string;
  assigneeId: string;
  assigneeName: string;
  productCode: string;
  productName: string;
  processId: string;
  processCode: string;
  processName: string;
  smallProc: string | null;
  smallProcNorm: string | null;
  procLabel: string;
  machineLineId: string | null;
  machineCode: string | null;
  machineName: string | null;
  plannedQty: number;
  reportedQty: number;
  defectQty: number;
  qualifiedQty: number;
  wip: number;
  status: string;
  statusLabel: string;
  completionType: string;
  oweQty: number;
  oweReason: string;
  isInsert: boolean;
  planTime: string;
  note: string;
  shortageQty: number;
  canWithdraw: boolean;
  startedAt: string | null;
  endedAt: string | null;
  completedAt: string | null;
}

@Injectable()
export class LeaderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  private wsOf(user: AuthUser): string {
    if (!user.workshopCode) throw new BadRequestException('当前账号未绑定车间');
    return user.workshopCode;
  }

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
        module: 'leader',
        action,
        entityType,
        entityId,
        entityNo,
        summary,
        detail: (detail ?? undefined) as Prisma.InputJsonValue | undefined,
        result: 'success',
        createdAt: this.clock.now(),
      },
    });
  }

  private async nextTaskNo(tx: Tx): Promise<string> {
    const rows = await tx.productionTask.findMany({
      where: { taskNo: { startsWith: 'T-' } },
      select: { taskNo: true },
    });
    let max = 0;
    for (const r of rows) {
      const m = /^T-(\d+)$/.exec(r.taskNo);
      if (m) max = Math.max(max, Number(m[1]));
    }
    return `T-${String(max + 1).padStart(3, '0')}`;
  }

  // ---------- 概览 ----------
  async overview(user: AuthUser): Promise<Record<string, unknown>> {
    const ws = this.wsOf(user);
    const now = this.clock.now();
    const bizDate = this.clock.bizDateValue(now);
    const dayStartMs = bizDate.getTime() - TZ_OFFSET_MS;
    const dayEndMs = dayStartMs + 24 * HOUR_MS;

    const [schedules, tasksAll, users, shifts, processes, machines, recentSmalls, reviewReports] = await Promise.all([
      this.prisma.productionSchedule.findMany({
        where: { workshopCode: ws, status: { in: ['pending_receive', 'received', 'in_progress'] } },
        orderBy: [{ priority: 'desc' }, { issuedAt: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.productionTask.findMany({
        where: { workshopCode: ws, status: { not: 'cancelled' } },
        orderBy: { id: 'asc' },
      }),
      this.prisma.sysUser.findMany({
        where: { workshopCode: ws, enabled: true, roleCode: { in: ['worker', 'leader'] } },
        orderBy: { employeeNo: 'asc' },
      }),
      this.prisma.attendanceShift.findMany({ where: { workshopCode: ws, bizDate } }),
      this.prisma.process.findMany({
        where: { workshopCode: ws, enabled: true },
        orderBy: [{ sortNo: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.machineLine.findMany({
        where: { workshopCode: ws, enabled: true },
        orderBy: [{ sortNo: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.smallProcessRecent.findMany({
        where: { workshopCode: ws },
        orderBy: [{ lastUsedAt: 'desc' }, { useCount: 'desc' }],
      }),
      this.prisma.workReport.findMany({
        where: {
          workshopCode: ws,
          status: { in: ['pending_leader_confirm', 'pending_stats_review'] },
        },
        orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
      }),
    ]);

    const procIds = processes.map((p) => p.id);
    const taskIds = tasksAll.map((t) => t.id);
    const reportIds = reviewReports.map((r) => r.id);
    const [procProducts, shiftSegments, taskLogs, logistics, exceptions, editLogs] = await Promise.all([
      procIds.length
        ? this.prisma.processProduct.findMany({ where: { processId: { in: procIds } } })
        : Promise.resolve([] as Array<{ processId: bigint; productId: bigint }>),
      shifts.length
        ? this.prisma.attendanceSegment.findMany({
            where: { shiftId: { in: shifts.map((s) => s.id) } },
            orderBy: { startAt: 'asc' },
          })
        : Promise.resolve([] as AttendanceSegment[]),
      taskIds.length
        ? this.prisma.taskLog.findMany({
            where: { taskId: { in: taskIds }, action: 'dispatch' },
            orderBy: { id: 'asc' },
          })
        : Promise.resolve([] as Array<{ taskId: bigint; detail: Prisma.JsonValue | null }>),
      taskIds.length
        ? this.prisma.materialLogistics.findMany({
            where: {
              taskId: { in: taskIds },
              direction: { in: ['picking', 'return_material'] },
              status: { in: ['pending_confirm', 'confirmed'] },
            },
          })
        : Promise.resolve([] as Array<{ taskId: bigint | null; direction: string; qty: number }>),
      taskIds.length
        ? this.prisma.exceptionRecord.findMany({
            where: { taskId: { in: taskIds } },
            orderBy: { occurredAt: 'desc' },
          })
        : Promise.resolve([] as ExceptionRecord[]),
      reportIds.length
        ? this.prisma.workReportEditLog.findMany({
            where: { reportId: { in: reportIds } },
            orderBy: { createdAt: 'desc' },
          })
        : Promise.resolve([] as WorkReportEditLog[]),
    ]);

    const procProductMap = new Map<bigint, Set<bigint>>();
    for (const pp of procProducts) {
      const set = procProductMap.get(pp.processId) ?? new Set<bigint>();
      set.add(pp.productId);
      procProductMap.set(pp.processId, set);
    }
    const segByShift = new Map<bigint, AttendanceSegment[]>();
    for (const seg of shiftSegments) {
      const arr = segByShift.get(seg.shiftId) ?? [];
      arr.push(seg);
      segByShift.set(seg.shiftId, arr);
    }
    const planTimeByTask = new Map<bigint, string>();
    for (const log of taskLogs) {
      const d = log.detail as Record<string, unknown> | null;
      const pt = d && typeof d.planTime === 'string' ? d.planTime : '';
      if (pt && !planTimeByTask.has(log.taskId)) planTimeByTask.set(log.taskId, pt);
    }
    const coveredByTask = new Map<bigint, number>();
    for (const l of logistics) {
      if (l.taskId == null) continue;
      const cur = coveredByTask.get(l.taskId) ?? 0;
      coveredByTask.set(l.taskId, cur + (l.direction === 'picking' ? l.qty : -l.qty));
    }
    const exceptionByTask = new Map<bigint, string[]>();
    for (const ex of exceptions) {
      if (ex.taskId == null) continue;
      const arr = exceptionByTask.get(ex.taskId) ?? [];
      arr.push(`${ex.exceptionCodeName} ${ex.durationMinutes} 分`);
      exceptionByTask.set(ex.taskId, arr);
    }
    const diffByReport = new Map<bigint, string>();
    for (const log of editLogs) {
      if (log.reason && !diffByReport.has(log.reportId)) diffByReport.set(log.reportId, log.reason);
    }
    const shiftByUser = new Map<bigint, AttendanceShift>();
    for (const s of shifts) shiftByUser.set(s.userId, s);
    const scheduleNoById = new Map<bigint, string>();
    for (const s of schedules) scheduleNoById.set(s.id, s.scheduleNo);
    // 已完工排产单也用于任务表排产单号显示
    const missingScheduleIds = Array.from(
      new Set(tasksAll.map((t) => t.scheduleId).filter((id) => !scheduleNoById.has(id))),
    );
    if (missingScheduleIds.length) {
      const extra = await this.prisma.productionSchedule.findMany({
        where: { id: { in: missingScheduleIds } },
        select: { id: true, scheduleNo: true },
      });
      for (const s of extra) scheduleNoById.set(s.id, s.scheduleNo);
    }

    // 任务视图（本车间全部有效任务）
    const tasks: TaskView[] = tasksAll.map((t) => {
      const qualifiedQty = Math.max(0, t.reportedQty - t.defectQty);
      const wip = t.status === 'in_progress' || t.status === 'pending_report' ? Math.max(0, t.plannedQty - qualifiedQty) : 0;
      const completionType =
        t.status === 'completed'
          ? t.totalReportQty > t.plannedQty
            ? '超产'
            : t.oweQty > 0 || t.totalReportQty < t.plannedQty
              ? '欠数'
              : '正常'
          : '';
      const covered = Math.max(0, coveredByTask.get(t.id) ?? 0);
      return {
        id: t.id.toString(),
        taskNo: t.taskNo,
        scheduleId: t.scheduleId.toString(),
        scheduleNo: scheduleNoById.get(t.scheduleId) ?? '',
        assigneeId: t.assigneeId.toString(),
        assigneeName: t.assigneeName,
        productCode: t.materialCode,
        productName: t.productName,
        processId: t.processId.toString(),
        processCode: t.processCode,
        processName: t.processName,
        smallProc: t.smallProc,
        smallProcNorm: t.smallProcNorm,
        procLabel: `${t.processName}${t.smallProc ? ` / ${t.smallProc}` : ''}`,
        machineLineId: t.machineLineId?.toString() ?? null,
        machineCode: t.machineCode,
        machineName: t.machineName,
        plannedQty: t.plannedQty,
        reportedQty: t.reportedQty,
        defectQty: t.defectQty,
        qualifiedQty,
        wip,
        status: t.status,
        statusLabel: TASK_STATUS_LABEL[t.status] ?? t.status,
        completionType,
        oweQty: t.oweQty,
        oweReason: t.oweReason ?? '',
        isInsert: t.isInsert,
        planTime: planTimeByTask.get(t.id) ?? '',
        note: t.remark ?? '',
        shortageQty:
          t.status === 'pending_receive' || t.status === 'in_progress'
            ? Math.max(0, t.plannedQty - covered)
            : 0,
        canWithdraw: t.status === 'pending_receive',
        startedAt: fmtIso(t.startedAt),
        endedAt: fmtIso(t.endedAt),
        completedAt: fmtIso(t.completedAt),
      };
    });
    const taskById = new Map(tasksAll.map((t) => [t.id, t]));
    const taskViewById = new Map(tasks.map((t) => [t.id, t]));

    const buildSchedule = (s: ProductionSchedule): Record<string, unknown> => {
      const schedTasks = tasksAll.filter((t) => t.scheduleId === s.id);
      const schedTaskViews = tasks.filter((t) => t.scheduleId === s.id.toString());
      const route = processes
        .filter((p) => p.allProducts || procProductMap.get(p.id)?.has(s.productId))
        .map((p: Process) => {
          const ptasks = schedTasks.filter((t) => t.processId === p.id);
          const dispatched = ptasks.reduce((a, t) => a + t.plannedQty, 0);
          const qualified = ptasks.reduce((a, t) => a + Math.max(0, t.reportedQty - t.defectQty), 0);
          const isBp = ws === 'BAN_BAO';
          const locked = !isBp && ptasks.length > 0 && ptasks.every((t) => t.status === 'completed');
          const hasOpen = ptasks.some((t) => OPEN_STATUSES.includes(t.status));
          const nonInsertSum = ptasks.filter((t) => !t.isInsert).reduce((a, t) => a + t.plannedQty, 0);
          const left = Math.max(0, s.qty - nonInsertSum);
          let state = 'todo';
          let stateLabel = '未派工';
          if (locked) {
            state = 'done';
            stateLabel = '已完成';
          } else if (dispatched > 0 && hasOpen) {
            state = 'doing';
            stateLabel = '进行中';
          } else if (dispatched > 0) {
            if (qualified > 0) {
              state = 'doing';
              stateLabel = '部分报工';
            } else {
              state = 'ready';
              stateLabel = '已派工';
            }
          }
          const smallMap = new Map<string, { name: string; norm: string; taskNo: string; qty: number }>();
          for (const t of ptasks) {
            if (t.smallProc && t.smallProcNorm && !smallMap.has(t.smallProcNorm)) {
              smallMap.set(t.smallProcNorm, {
                name: t.smallProc,
                norm: t.smallProcNorm,
                taskNo: t.taskNo,
                qty: t.plannedQty,
              });
            }
          }
          const recent = recentSmalls
            .filter((r: SmallProcessRecent) => r.bigProcessCode === p.processCode)
            .slice(0, 8)
            .map((r) => r.displayName);
          return {
            processId: p.id.toString(),
            processCode: p.processCode,
            name: p.name,
            standardCapacity: p.standardCapacity,
            defaultMachineId: p.defaultMachineId?.toString() ?? null,
            locked,
            left,
            dispatched,
            qualified,
            taskCount: ptasks.length,
            state,
            stateLabel,
            smalls: Array.from(smallMap.values()),
            recentSmalls: recent,
          };
        });
      const openCount = schedTasks.filter((t) => OPEN_STATUSES.includes(t.status)).length;
      const leaderCount = reviewReports.filter((r) => r.scheduleId === s.id && r.status === 'pending_leader_confirm').length;
      const statsCount = reviewReports.filter((r) => r.scheduleId === s.id && r.status === 'pending_stats_review').length;
      let blockReason: string | null = null;
      if (['received', 'in_progress'].includes(s.status)) {
        if (schedTaskViews.length === 0) blockReason = '该排产单暂无有效任务，请先派工后再完工结单';
        else if (openCount > 0) blockReason = '还有未结束任务（含待修改重提），不能完工';
        else blockReason = completeBlockMessage(leaderCount, statsCount);
      }
      const wip = schedTaskViews.reduce((a, t) => a + t.wip, 0);
      return {
        id: s.id.toString(),
        scheduleNo: s.scheduleNo,
        productId: s.productId.toString(),
        materialCode: s.materialCode,
        productName: s.productName,
        spec: s.spec ?? '',
        qty: s.qty,
        dueDate: fmtDateShort(s.dueDate),
        dueDateIso: s.dueDate.toISOString().slice(0, 10),
        orderNo: s.kingdeeOrderNo ?? '',
        priority: s.priority,
        priorityLabel: s.priority <= 0 ? '普通' : s.priority === 1 ? '加急' : '紧急',
        issuedAt: fmtHM(s.issuedAt ?? s.createdAt),
        receivedAt: fmtHM(s.receivedAt),
        status: s.status,
        statusLabel: s.status === 'pending_receive' ? '待接收' : s.status === 'received' ? '已接收' : '执行中',
        route,
        taskCount: schedTaskViews.length,
        wip,
        openTaskCount: openCount,
        pendingLeaderCount: leaderCount,
        pendingStatsCount: statsCount,
        completeBlockReason: blockReason,
      };
    };

    const pendingSchedules = schedules.filter((s) => s.status === 'pending_receive').map(buildSchedule);
    const acceptedSchedules = schedules
      .filter((s) => ['received', 'in_progress'].includes(s.status))
      .map(buildSchedule);

    // 班组人员与考勤
    const workers = users.filter((u) => u.roleCode === 'worker');
    const orderedUsers = [...workers, ...users.filter((u) => u.roleCode !== 'worker')];
    const openTaskByUser = new Map<bigint, ProductionTask>();
    for (const t of tasksAll) {
      if (OPEN_STATUSES.includes(t.status) && !openTaskByUser.has(t.assigneeId)) {
        openTaskByUser.set(t.assigneeId, t);
      }
    }
    const team = orderedUsers.map((u: SysUser) => {
      const shift = shiftByUser.get(u.id) ?? null;
      const segments = shift ? (segByShift.get(shift.id) ?? []) : [];
      let status = 'not_started';
      if (shift) {
        if (shift.status === 'working') status = 'working';
        else if (shift.status === 'resting') status = 'resting';
        else status = 'off_duty';
      }
      let workSec = 0;
      let restSec = 0;
      if (segments.length) {
        for (const seg of segments) {
          const endMs = seg.endAt ? seg.endAt.getTime() : now.getTime();
          const sec = Math.max(0, Math.floor((endMs - seg.startAt.getTime()) / 1000));
          if (seg.type === 'work') workSec += sec;
          else restSec += sec;
        }
      } else if (shift) {
        workSec = shift.workSeconds;
        restSec = shift.restSeconds;
      }
      const effectiveSec = Math.max(0, workSec - restSec);
      const workSegs = segments.filter((s) => s.type === 'work');
      const clockInAt = workSegs[0]?.startAt ?? shift?.clockInAt ?? null;
      const clockOutAt = status === 'off_duty' ? (workSegs[workSegs.length - 1]?.endAt ?? shift?.clockOutAt ?? null) : null;
      const segmentsText = segments.length
        ? segments.map((s) => `${fmtHM(s.startAt)}–${s.endAt ? fmtHM(s.endAt) : '进行中'}`).join('；')
        : '—';
      const openTask = openTaskByUser.get(u.id) ?? null;
      const todayReportedQty = tasksAll
        .filter((t) => t.assigneeId === u.id)
        .reduce((a, t) => a + t.reportedQty, 0);
      const shiftView: ShiftView = {
        status,
        statusLabel: SHIFT_STATUS_LABEL[status] ?? status,
        clockInAt: fmtHM(clockInAt),
        clockOutAt: fmtHM(clockOutAt),
        effectiveHours: round1(effectiveSec / 3600),
        restMinutes: Math.round(restSec / 60),
        segmentsText,
        detail: segmentsText,
      };
      return {
        id: u.id.toString(),
        employeeNo: u.employeeNo,
        name: u.name,
        roleCode: u.roleCode,
        roleLabel: u.roleCode === 'leader' ? '班组长' : '员工',
        shift: shiftView,
        currentTask: openTask
          ? {
              id: openTask.id.toString(),
              taskNo: openTask.taskNo,
              status: openTask.status,
              statusLabel: TASK_STATUS_LABEL[openTask.status] ?? openTask.status,
            }
          : null,
        todayReportedQty,
      };
    });

    // 待班组长确认报工
    const pendingReports = reviewReports
      .filter((r) => r.status === 'pending_leader_confirm')
      .map((r: WorkReport) => {
        const task = taskById.get(r.taskId);
        const exText = (exceptionByTask.get(r.taskId) ?? []).join('；');
        return {
          id: r.id.toString(),
          reportNo: r.reportNo,
          taskId: r.taskId.toString(),
          taskNo: task?.taskNo ?? '',
          taskView: task ? taskViewById.get(task.id.toString()) ?? null : null,
          ownerUserId: r.ownerUserId.toString(),
          ownerName: task?.assigneeName ?? '',
          totalQty: r.totalQty,
          defectQty: r.defectQty,
          qualifiedQty: r.qualifiedQty,
          workHours: Number(r.workHours),
          diffReason: diffByReport.get(r.id) ?? '',
          oweReason: task?.oweReason ?? '',
          exceptionText: exText,
          status: r.status,
          statusLabel: REPORT_STATUS_LABEL[r.status] ?? r.status,
          submittedAt: fmtHM(r.submittedAt),
        };
      });

    const wsName = WS_NAME[ws] ?? ws;
    return {
      date: this.clock.bizDate(now),
      now: fmtIso(now),
      user: {
        id: user.id.toString(),
        name: user.name,
        employeeNo: user.employeeNo,
        roleCode: user.roleCode,
        workshopCode: ws,
        workshopName: wsName,
      },
      pendingSchedules,
      acceptedSchedules,
      tasks,
      team,
      pendingReports,
      machines: machines.map((m: MachineLine) => ({
        id: m.id.toString(),
        code: m.code,
        name: m.name,
        lineType: m.lineType,
      })),
    };
  }

  // ---------- 接收排产 ----------
  async receiveSchedule(user: AuthUser, idStr: string): Promise<Record<string, unknown>> {
    const ws = this.wsOf(user);
    const id = bigId(idStr, '排产单');
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const s = await tx.productionSchedule.findUnique({ where: { id } });
      if (!s) throw new NotFoundException('排产单不存在');
      if (s.workshopCode !== ws) throw new ForbiddenException('只能操作本车间排产单');
      if (s.status !== 'pending_receive') throw new BadRequestException('该排产单不在待接收状态');
      await tx.productionSchedule.update({
        where: { id: s.id },
        data: { status: 'received', receivedBy: user.id, receivedAt: now, version: { increment: 1 }, updatedAt: now },
      });
      await tx.scheduleLog.create({
        data: {
          scheduleId: s.id,
          action: 'receive',
          fromStatus: 'pending_receive',
          toStatus: 'received',
          operatorId: user.id,
          operatorRole: 'leader',
          createdAt: now,
        },
      });
      await this.audit(tx, user, 'receive_schedule', 'production_schedule', s.id, s.scheduleNo, `接收排产单 ${s.scheduleNo}`);
    });
    return this.overview(user);
  }

  // ---------- 派工 ----------
  async dispatchTask(user: AuthUser, dto: DispatchTaskDto): Promise<Record<string, unknown>> {
    const ws = this.wsOf(user);
    const now = this.clock.now();
    const scheduleId = bigId(dto.scheduleId, '排产单');
    const assigneeId = bigId(dto.assigneeId, '员工');
    const processId = bigId(dto.processId, '工序');
    const machineLineId = bigId(dto.machineLineId, '机台/线体');
    const planTime = (dto.planTime ?? '').trim();
    const note = (dto.note ?? '').trim();
    const isInsert = dto.isInsert === true;

    await this.prisma.$transaction(async (tx) => {
      const s = await tx.productionSchedule.findUnique({ where: { id: scheduleId } });
      if (!s) throw new NotFoundException('排产单不存在');
      if (s.workshopCode !== ws) throw new ForbiddenException('只能操作本车间排产单');
      if (!['received', 'in_progress'].includes(s.status)) {
        throw new BadRequestException('当前没有已接收的排产单，不能派工；先接收主管下发的排产单');
      }
      const proc = await tx.process.findUnique({ where: { id: processId } });
      if (!proc || !proc.enabled || proc.workshopCode !== ws) {
        throw new BadRequestException('请选择当前车间启用的工序');
      }
      if (!proc.allProducts) {
        const link = await tx.processProduct.findUnique({
          where: { processId_productId: { processId: proc.id, productId: s.productId } },
        });
        if (!link) throw new BadRequestException('该工序不适用于当前排产单产品');
      }
      const emp = await tx.sysUser.findUnique({ where: { id: assigneeId } });
      if (!emp || !emp.enabled || emp.roleCode !== 'worker' || emp.workshopCode !== ws) {
        throw new BadRequestException('请选择本车间员工');
      }
      const busy = await tx.productionTask.findFirst({
        where: { assigneeId: emp.id, status: { in: OPEN_STATUSES } },
        orderBy: { id: 'asc' },
      });
      if (busy) {
        throw new BadRequestException(
          `${emp.name} 还有未结束任务 ${busy.taskNo}（${TASK_STATUS_LABEL[busy.status] ?? busy.status}），任务结束后才能再次派工`,
        );
      }
      const activeTasks = await tx.productionTask.findMany({
        where: { scheduleId: s.id, processId: proc.id, status: { not: 'cancelled' } },
      });
      const isBp = ws === 'BAN_BAO';
      if (!isBp && activeTasks.length > 0 && activeTasks.every((t) => t.status === 'completed')) {
        throw new BadRequestException(`工序“${proc.name}”已完成并锁定，不能再派同工序`);
      }
      let small: { display: string; norm: string } | null = null;
      if (isBp) {
        const raw = (dto.smallProc ?? '').trim();
        if (!raw) throw new BadRequestException('请先手打小工序');
        if (raw.length > 24) throw new BadRequestException('小工序名称最多 24 个字');
        small = normalizeSmallProc(raw);
        const dup = activeTasks.find((t) => t.smallProcNorm && t.smallProcNorm === small!.norm);
        if (dup) {
          throw new BadRequestException(
            `本排产单已派过 ${proc.name} / ${small.display}（任务 ${dup.taskNo}），小工序不能重复派工`,
          );
        }
      }
      const machine = await tx.machineLine.findUnique({ where: { id: machineLineId } });
      if (!machine || !machine.enabled || machine.workshopCode !== ws) {
        throw new BadRequestException('请选择本车间启用的机台/线体；停用项不能派工');
      }
      let left: number;
      if (isBp && small) {
        const sameSmall = activeTasks.filter((t) => !t.isInsert && t.smallProcNorm === small!.norm);
        left = Math.max(0, s.qty - sameSmall.reduce((a, t) => a + t.plannedQty, 0));
      } else {
        const nonInsert = activeTasks.filter((t) => !t.isInsert);
        left = Math.max(0, s.qty - nonInsert.reduce((a, t) => a + t.plannedQty, 0));
      }
      if (!isInsert && dto.plannedQty > left) {
        throw new BadRequestException(
          `${isBp ? '本小工序' : '本工序'}按排产数量计算的剩余可派量为 ${left}；如为额外任务请勾选紧急插单`,
        );
      }
      const taskNo = await this.nextTaskNo(tx);
      const task = await tx.productionTask.create({
        data: {
          taskNo,
          scheduleId: s.id,
          workshopCode: ws,
          productId: s.productId,
          materialCode: s.materialCode,
          productName: s.productName,
          processId: proc.id,
          processCode: proc.processCode,
          processName: proc.name,
          smallProc: small?.display ?? null,
          smallProcNorm: small?.norm ?? null,
          assigneeId: emp.id,
          assigneeName: emp.name,
          machineLineId: machine.id,
          machineCode: machine.code,
          machineName: machine.name,
          plannedQty: dto.plannedQty,
          status: 'pending_receive',
          isInsert,
          assignedBy: user.id,
          assignedAt: now,
          remark: note || null,
          createdAt: now,
          updatedAt: now,
        },
      });
      await tx.taskLog.create({
        data: {
          taskId: task.id,
          action: 'dispatch',
          operatorId: user.id,
          operatorRole: 'leader',
          toStatus: 'pending_receive',
          qty: dto.plannedQty,
          detail: {
            scheduleNo: s.scheduleNo,
            planTime: planTime || null,
            note: note || null,
            isInsert,
            smallProc: small?.display ?? null,
            machineCode: machine.code,
          },
          createdAt: now,
        },
      });
      if (isBp && small) {
        await tx.smallProcessRecent.upsert({
          where: {
            workshopCode_bigProcessCode_normalizedName: {
              workshopCode: ws,
              bigProcessCode: proc.processCode,
              normalizedName: small.norm,
            },
          },
          create: {
            workshopCode: ws,
            bigProcessCode: proc.processCode,
            displayName: small.display,
            normalizedName: small.norm,
            useCount: 1,
            lastUsedAt: now,
            updatedAt: now,
          },
          update: {
            displayName: small.display,
            useCount: { increment: 1 },
            lastUsedAt: now,
            updatedAt: now,
          },
        });
      }
      if (s.status === 'received') {
        await tx.productionSchedule.update({
          where: { id: s.id },
          data: { status: 'in_progress', version: { increment: 1 }, updatedAt: now },
        });
        await tx.scheduleLog.create({
          data: {
            scheduleId: s.id,
            action: 'dispatch',
            fromStatus: 'received',
            toStatus: 'in_progress',
            operatorId: user.id,
            operatorRole: 'leader',
            detail: { taskNo, processName: proc.name, plannedQty: dto.plannedQty },
            createdAt: now,
          },
        });
      }
      await this.audit(
        tx,
        user,
        'dispatch_task',
        'production_task',
        task.id,
        taskNo,
        `派工 ${taskNo}：${emp.name} · ${proc.name}${small ? ` / ${small.display}` : ''} ${dto.plannedQty} 件${isInsert ? '（紧急插单）' : ''}`,
        {
          scheduleNo: s.scheduleNo,
          assigneeName: emp.name,
          processName: proc.name,
          plannedQty: dto.plannedQty,
          isInsert,
          planTime,
        },
      );
    });
    return this.overview(user);
  }

  // ---------- 撤回待接收任务 ----------
  async withdrawTask(user: AuthUser, idStr: string): Promise<Record<string, unknown>> {
    const ws = this.wsOf(user);
    const id = bigId(idStr, '任务');
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const t = await tx.productionTask.findUnique({ where: { id } });
      if (!t) throw new NotFoundException('任务不存在');
      if (t.workshopCode !== ws) throw new ForbiddenException('只能操作本车间任务');
      if (t.status !== 'pending_receive') throw new BadRequestException('只有待接收的任务能撤回');
      await tx.productionTask.update({
        where: { id: t.id },
        data: { status: 'cancelled', version: { increment: 1 }, updatedAt: now },
      });
      await tx.taskLog.create({
        data: {
          taskId: t.id,
          action: 'withdraw',
          operatorId: user.id,
          operatorRole: 'leader',
          fromStatus: 'pending_receive',
          toStatus: 'cancelled',
          qty: t.plannedQty,
          reason: '班组长撤回待接收任务',
          createdAt: now,
        },
      });
      await this.audit(
        tx,
        user,
        'withdraw_task',
        'production_task',
        t.id,
        t.taskNo,
        `撤回待接收任务 ${t.taskNo}（${t.assigneeName}）`,
        { plannedQty: t.plannedQty },
      );
    });
    return this.overview(user);
  }

  // ---------- 复核确认 ----------
  async confirmReport(user: AuthUser, idStr: string): Promise<Record<string, unknown>> {
    const ws = this.wsOf(user);
    const id = bigId(idStr, '报工单');
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const r = await tx.workReport.findUnique({ where: { id } });
      if (!r) throw new NotFoundException('报工单不存在');
      if (r.workshopCode !== ws) throw new ForbiddenException('只能操作本车间报工单');
      if (r.status !== 'pending_leader_confirm') throw new BadRequestException('该单不在可处理状态');
      await tx.workReport.update({
        where: { id: r.id },
        data: {
          status: 'pending_stats_review',
          leaderConfirmBy: user.id,
          leaderConfirmAt: now,
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      const task = await tx.productionTask.findUnique({ where: { id: r.taskId } });
      await tx.taskLog.create({
        data: {
          taskId: r.taskId,
          action: 'leader_confirm',
          operatorId: user.id,
          operatorRole: 'leader',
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
        'confirm_report',
        'work_report',
        r.id,
        r.reportNo,
        `确认报工单 ${r.reportNo}（总报 ${r.totalQty} 件），转统计复核`,
        { taskNo: task?.taskNo ?? null },
      );
    });
    return this.overview(user);
  }

  // ---------- 复核退回 ----------
  async returnReport(user: AuthUser, idStr: string, dto: ReturnReportDto): Promise<Record<string, unknown>> {
    const ws = this.wsOf(user);
    const id = bigId(idStr, '报工单');
    const reason = (dto.reason ?? '').trim();
    if (!reason) throw new BadRequestException('退回原因必填');
    if (reason.length > 255) throw new BadRequestException('退回原因不能超过 255 字');
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const r = await tx.workReport.findUnique({ where: { id } });
      if (!r) throw new NotFoundException('报工单不存在');
      if (r.workshopCode !== ws) throw new ForbiddenException('只能操作本车间报工单');
      if (r.status !== 'pending_leader_confirm') throw new BadRequestException('该单不在可退回状态');
      const task = await tx.productionTask.findUnique({ where: { id: r.taskId } });
      if (!task) throw new NotFoundException('关联任务不存在');
      if (task.workshopCode !== ws) throw new ForbiddenException('只能操作本车间任务');
      const hours = await tx.workReportHourly.findMany({ where: { reportId: r.id } });
      const hourlySum = hours.reduce((a, h) => a + h.qty, 0);
      await tx.workReport.update({
        where: { id: r.id },
        data: {
          status: 'returned',
          returnedReason: reason,
          returnedBy: user.id,
          returnedRole: 'leader',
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
          returnedRole: 'leader',
          returnedAt: now,
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      await tx.workReportReturnLog.create({
        data: {
          reportId: r.id,
          taskId: task.id,
          role: 'leader',
          operatorId: user.id,
          operatorName: user.name,
          reason,
          createdAt: now,
        },
      });
      await tx.taskLog.create({
        data: {
          taskId: task.id,
          action: 'leader_return',
          operatorId: user.id,
          operatorRole: 'leader',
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
        `退回报工单 ${r.reportNo}，任务 ${task.taskNo} 改为已退回待改`,
        { reason, hourlySum },
      );
    });
    return this.overview(user);
  }

  // ---------- 完工结单 ----------
  async completeSchedule(user: AuthUser, idStr: string): Promise<Record<string, unknown>> {
    const ws = this.wsOf(user);
    const id = bigId(idStr, '排产单');
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const s = await tx.productionSchedule.findUnique({ where: { id } });
      if (!s) throw new NotFoundException('排产单不存在');
      if (s.workshopCode !== ws) throw new ForbiddenException('只能操作本车间排产单');
      if (!['received', 'in_progress'].includes(s.status)) {
        throw new BadRequestException('只有已接收或执行中的排产单能完工');
      }
      const tasks = await tx.productionTask.findMany({
        where: { scheduleId: s.id, status: { not: 'cancelled' } },
      });
      if (tasks.length === 0) throw new BadRequestException('该排产单暂无有效任务，请先派工后再完工结单');
      if (tasks.some((t) => OPEN_STATUSES.includes(t.status))) {
        throw new BadRequestException('还有未结束任务（含待修改重提），不能完工');
      }
      const reviews = await tx.workReport.findMany({
        where: { scheduleId: s.id, status: { in: ['pending_leader_confirm', 'pending_stats_review'] } },
        select: { status: true },
      });
      const leaderCount = reviews.filter((r) => r.status === 'pending_leader_confirm').length;
      const statsCount = reviews.filter((r) => r.status === 'pending_stats_review').length;
      const block = completeBlockMessage(leaderCount, statsCount);
      if (block) throw new BadRequestException(block);
      await tx.productionSchedule.update({
        where: { id: s.id },
        data: {
          status: 'completed',
          completedBy: user.id,
          completedRole: 'leader',
          completeType: 'manual',
          forceReason: null,
          completedAt: now,
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      await tx.scheduleLog.create({
        data: {
          scheduleId: s.id,
          action: 'complete',
          fromStatus: s.status,
          toStatus: 'completed',
          operatorId: user.id,
          operatorRole: 'leader',
          detail: { completeType: 'manual', taskCount: tasks.length },
          createdAt: now,
        },
      });
      await this.audit(
        tx,
        user,
        'complete_schedule',
        'production_schedule',
        s.id,
        s.scheduleNo,
        `班组长完工结单 ${s.scheduleNo}（${tasks.length} 张任务）`,
      );
    });
    return this.overview(user);
  }
}