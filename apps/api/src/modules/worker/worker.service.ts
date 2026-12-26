import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type ProductionTask } from '@prisma/client';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { PrismaService } from '../../common/prisma.service';
import { ClockService } from '../../common/clock.service';
import { AuthUser } from '../../common/auth/auth-user';
import {
  AttendanceActionDto,
  CreateDefectDto,
  CreateLogisticsDto,
  EditDefectDto,
  ResubmitLogisticsDto,
  SaveHourlyDto,
  SubmitTotalDto,
} from './dto/worker.dto';

type Tx = Prisma.TransactionClient;

const WS_NAME: Record<string, string> = { CHAO_HAN: '超焊', BAN_BAO: '板包' };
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
const ROLE_LABEL: Record<string, string> = { leader: '班组长', stat: '统计员', statistician: '统计员' };
const LOG_STATUS_LABEL: Record<string, string> = {
  draft: '草稿',
  pending_confirm: '待确认',
  confirmed: '已确认',
  rejected: '已驳回',
  withdrawn: '已撤回',
  voided: '已作废',
};
const DIR_LABEL: Record<string, string> = {
  picking: '领料',
  return_material: '退料',
  finish_inbound: '成品入库',
  finish_inbound_bb: '完工入库',
  transfer: '移库',
};
const REWORK_STATUS_LABEL: Record<string, string> = {
  pending_receive: '待接收',
  in_progress: '进行中',
  completed: '已完成',
  cancelled: '已取消',
};
const COMPLETION_DIRECTIONS = ['finish_inbound', 'finish_inbound_bb'];
const FG_WH: Record<string, string> = { CHAO_HAN: 'WH-HJ-FG', BAN_BAO: 'WH-BB-FG' };
const WIP_CODE = 'WH-WIP';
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

function parseSlot(slot: string): number | null {
  const m = /^(\d{2}):00-(\d{2}):00$/.exec(slot);
  if (!m) return null;
  const h = Number(m[1]);
  const next = Number(m[2]);
  if (!Number.isInteger(h) || h < 0 || h > 23 || next !== h + 1) return null;
  return h;
}

function fmtIso(d: Date | null | undefined): string | null {
  return d ? d.toISOString() : null;
}

function hourOfAt(at: Date, dayStartMs: number): number {
  return Math.floor((at.getTime() - dayStartMs) / HOUR_MS);
}

function slotPlain(hour: number): string {
  return `${pad2(hour)}:00-${pad2(hour + 1)}:00`;
}

interface Range {
  a: number;
  b: number;
}

function subtractRanges(base: Range[], cuts: Range[]): Range[] {
  let ranges = base.slice();
  for (const cut of cuts) {
    if (cut.b <= cut.a) continue;
    const next: Range[] = [];
    for (const r of ranges) {
      if (cut.b <= r.a || cut.a >= r.b) {
        next.push(r);
        continue;
      }
      if (cut.a > r.a) next.push({ a: r.a, b: Math.min(cut.a, r.b) });
      if (cut.b < r.b) next.push({ a: Math.max(cut.b, r.a), b: r.b });
    }
    ranges = next;
  }
  return ranges.filter((r) => r.b > r.a);
}

@Injectable()
export class WorkerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  // ---------- 通用 ----------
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
        module: 'worker',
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

  private async nextNo(tx: Tx, kind: 'report' | 'defect' | 'logistics', prefix: string): Promise<string> {
    const nos: string[] =
      kind === 'report'
        ? (await tx.workReport.findMany({ where: { reportNo: { startsWith: prefix } }, select: { reportNo: true } })).map((x) => x.reportNo)
        : kind === 'defect'
          ? (await tx.defectReport.findMany({ where: { defectNo: { startsWith: prefix } }, select: { defectNo: true } })).map((x) => x.defectNo)
          : (await tx.materialLogistics.findMany({ where: { logNo: { startsWith: prefix } }, select: { logNo: true } })).map((x) => x.logNo);
    let max = 0;
    for (const no of nos) {
      const n = Number(no.slice(prefix.length));
      if (Number.isInteger(n) && n > max) max = n;
    }
    return `${prefix}${String(max + 1).padStart(4, '0')}`;
  }

  private async completionOccupied(tx: Tx, taskId: bigint): Promise<number> {
    const agg = await tx.materialLogistics.aggregate({
      _sum: { qty: true },
      where: { taskId, direction: { in: COMPLETION_DIRECTIONS }, status: { in: ['pending_confirm', 'confirmed'] } },
    });
    return agg._sum.qty ?? 0;
  }

  private needCounterPhoto(task: { workshopCode: string; processName: string; smallProc: string | null }): boolean {
    if (task.workshopCode === 'CHAO_HAN') return true;
    return /检测|质检/.test(`${task.processName} ${task.smallProc ?? ''}`);
  }

  // ---------- 出勤 ----------
  private async shiftSegments(tx: Tx | PrismaService, userId: bigint, bizDate: Date) {
    const shift = await tx.attendanceShift.findUnique({
      where: { userId_bizDate: { userId, bizDate } },
    });
    if (!shift) return { shift: null, segments: [] as Array<{ id: bigint; type: string; startAt: Date; endAt: Date | null }> };
    const segments = await tx.attendanceSegment.findMany({ where: { shiftId: shift.id }, orderBy: { startAt: 'asc' } });
    return { shift, segments };
  }

  private shiftStatus(shift: { status: string } | null): 'not_started' | 'working' | 'resting' | 'off_duty' {
    if (!shift) return 'not_started';
    if (shift.status === 'working') return 'working';
    if (shift.status === 'resting') return 'resting';
    return 'off_duty';
  }

  private async recalcShift(tx: Tx, shiftId: bigint, now: Date): Promise<void> {
    const segments = await tx.attendanceSegment.findMany({ where: { shiftId } });
    let workSeconds = 0;
    let restSeconds = 0;
    for (const s of segments) {
      const end = s.endAt ?? now;
      const sec = Math.max(0, Math.floor((end.getTime() - s.startAt.getTime()) / 1000));
      if (s.type === 'work') workSeconds += sec;
      else restSeconds += sec;
    }
    await tx.attendanceShift.update({ where: { id: shiftId }, data: { workSeconds, restSeconds, updatedAt: now } });
  }

  private async closeOpenSegments(tx: Tx, shiftId: bigint, type: 'work' | 'rest' | null, now: Date): Promise<void> {
    await tx.attendanceSegment.updateMany({
      where: { shiftId, endAt: null, ...(type ? { type } : {}) },
      data: { endAt: now },
    });
  }

  async attendance(user: AuthUser, dto: AttendanceActionDto): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const bizDate = this.clock.bizDateValue(now);
    if (!user.workshopCode) throw new BadRequestException('当前账号未绑定车间');
    await this.prisma.$transaction(async (tx) => {
      const { shift } = await this.shiftSegments(tx, user.id, bizDate);
      const status = this.shiftStatus(shift);
      let shiftId: bigint;
      let summary = '';
      if (dto.action === 'start') {
        if (status === 'working' || status === 'resting') throw new BadRequestException('今天已经开工了');
        const row = shift
          ? await tx.attendanceShift.update({
              where: { id: shift.id },
              data: { status: 'working', clockOutAt: null, updatedAt: now },
            })
          : await tx.attendanceShift.create({
              data: {
                userId: user.id,
                bizDate,
                workshopCode: user.workshopCode!,
                status: 'working',
                clockInAt: now,
                workSeconds: 0,
                restSeconds: 0,
                createdAt: now,
                updatedAt: now,
              },
            });
        shiftId = row.id;
        await tx.attendanceSegment.create({ data: { shiftId, type: 'work', startAt: now, createdAt: now } });
        summary = status === 'off_duty' ? '再次开工' : '开工';
      } else if (dto.action === 'rest') {
        if (!shift || status !== 'working') throw new BadRequestException('先开工再休息');
        shiftId = shift.id;
        await this.closeOpenSegments(tx, shiftId, 'work', now);
        await tx.attendanceSegment.create({ data: { shiftId, type: 'rest', startAt: now, createdAt: now } });
        await tx.attendanceShift.update({ where: { id: shiftId }, data: { status: 'resting', updatedAt: now } });
        summary = '开始休息';
      } else if (dto.action === 'resume') {
        if (!shift || status !== 'resting') throw new BadRequestException('当前不在休息中');
        shiftId = shift.id;
        await this.closeOpenSegments(tx, shiftId, 'rest', now);
        await tx.attendanceSegment.create({ data: { shiftId, type: 'work', startAt: now, createdAt: now } });
        await tx.attendanceShift.update({ where: { id: shiftId }, data: { status: 'working', updatedAt: now } });
        summary = '继续开工';
      } else {
        if (!shift || (status !== 'working' && status !== 'resting')) {
          throw new BadRequestException('还没开工，不用下班');
        }
        shiftId = shift.id;
        const blocker = await tx.productionTask.findFirst({
          where: { assigneeId: user.id, status: { in: ['in_progress', 'pending_report'] } },
          orderBy: { id: 'asc' },
        });
        if (blocker) {
          if (blocker.status === 'pending_report') {
            throw new BadRequestException(`任务 ${blocker.taskNo} 还没提交总报，请先提交总报再下班`);
          }
          throw new BadRequestException(`任务 ${blocker.taskNo} 还没结束：先结束任务并提交总报，再下班`);
        }
        await this.closeOpenSegments(tx, shiftId, null, now);
        await tx.attendanceShift.update({ where: { id: shiftId }, data: { status: 'off_duty', clockOutAt: now, updatedAt: now } });
        summary = '下班';
      }
      await this.recalcShift(tx, shiftId, now);
      await this.audit(tx, user, `attendance_${dto.action}`, 'attendance_shift', shiftId, null, `员工${summary}`);
    });
    return this.overview(user);
  }

  // ---------- 任务执行 ----------
  private async getOwnTask(tx: Tx, user: AuthUser, taskIdStr: string) {
    const task = await tx.productionTask.findUnique({ where: { id: bigId(taskIdStr, '任务') } });
    if (!task) throw new NotFoundException('任务不存在');
    if (task.assigneeId !== user.id) throw new ForbiddenException('只能操作本人的任务');
    return task;
  }

  private async latestReport(tx: Tx, taskId: bigint) {
    return tx.workReport.findFirst({ where: { taskId }, orderBy: { id: 'desc' } });
  }

  private async workSegments(tx: Tx, userId: bigint, bizDate: Date) {
    const { segments } = await this.shiftSegments(tx, userId, bizDate);
    return segments;
  }

  private computeTaskRanges(
    task: { startedAt: Date | null; endedAt: Date | null },
    segments: Array<{ type: string; startAt: Date; endAt: Date | null }>,
    now: Date,
  ): Range[] {
    if (!task.startedAt) return [];
    const end = task.endedAt ?? now;
    const a = task.startedAt.getTime();
    const b = end.getTime();
    if (b <= a) return [];
    const cuts: Range[] = segments
      .filter((s) => s.type === 'rest' && s.endAt && s.endAt.getTime() > s.startAt.getTime())
      .map((s) => ({ a: s.startAt.getTime(), b: (s.endAt as Date).getTime() }));
    return subtractRanges([{ a, b }], cuts);
  }

  private workMinutesByHour(ranges: Range[], dayStartMs: number): Record<number, number> {
    const map: Record<number, number> = {};
    for (const r of ranges) {
      let h = Math.floor((r.a - dayStartMs) / HOUR_MS);
      while (dayStartMs + h * HOUR_MS < r.b) {
        if (h >= 0 && h <= 23) {
          const hs = dayStartMs + h * HOUR_MS;
          const ov = Math.min(r.b, hs + HOUR_MS) - Math.max(r.a, hs);
          if (ov > 0) map[h] = (map[h] ?? 0) + ov / 60_000;
        }
        h += 1;
      }
    }
    return map;
  }

  private async calcWorkHours(
    tx: Tx,
    task: { startedAt: Date | null; endedAt: Date | null; assigneeId: bigint },
    bizDate: Date,
    now: Date,
  ): Promise<number> {
    const segments = await this.workSegments(tx, task.assigneeId, bizDate);
    const ranges = this.computeTaskRanges(task, segments, now);
    const totalMs = ranges.reduce((acc, r) => acc + (r.b - r.a), 0);
    return Math.round((totalMs / HOUR_MS) * 100) / 100;
  }

  private async recalcReport(tx: Tx, reportId: bigint, task: { id: bigint; startedAt: Date | null; endedAt: Date | null; assigneeId: bigint; defectQty: number }, bizDate: Date, now: Date) {
    const report = await tx.workReport.findUnique({ where: { id: reportId } });
    if (!report) return null;
    const hours = await tx.workReportHourly.findMany({ where: { reportId }, select: { qty: true } });
    const hourlyTotal = hours.reduce((a, x) => a + x.qty, 0);
    const draftLike = report.status === 'draft' || report.status === 'returned';
    const totalQty = draftLike ? hourlyTotal : report.totalQty;
    const defectQty = task.defectQty;
    const qualifiedQty = Math.max(0, totalQty - defectQty - report.returnedHoldQty);
    const workHours = await this.calcWorkHours(tx, task, bizDate, now);
    return tx.workReport.update({
      where: { id: reportId },
      data: {
        totalQty,
        hourlyTotalQty: hourlyTotal,
        defectQty,
        qualifiedQty,
        workHours,
        version: { increment: 1 },
        updatedAt: now,
      },
    });
  }

  async startTask(user: AuthUser, taskId: string): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const bizDate = this.clock.bizDateValue(now);
    await this.prisma.$transaction(async (tx) => {
      const task = await this.getOwnTask(tx, user, taskId);
      if (task.status !== 'pending_receive') throw new BadRequestException('只有待接收的任务能开始');
      const { shift } = await this.shiftSegments(tx, user.id, bizDate);
      const st = this.shiftStatus(shift);
      if (st === 'not_started') throw new BadRequestException('先点“开工”，再开始任务');
      if (st === 'resting') throw new BadRequestException('休息中，先点“继续开工”');
      if (st === 'off_duty') throw new BadRequestException('今天已下班，先点“开工”再开始任务');
      const blocker = await tx.productionTask.findFirst({
        where: { assigneeId: user.id, status: { in: ['in_progress', 'pending_report'] } },
      });
      if (blocker) throw new BadRequestException('手上还有没结的任务，先结束并提交总报');
      await tx.productionTask.update({
        where: { id: task.id },
        data: { status: 'in_progress', startedAt: now, endedAt: null, version: { increment: 1 }, updatedAt: now },
      });
      await tx.taskLog.create({
        data: {
          taskId: task.id,
          action: 'start',
          operatorId: user.id,
          operatorRole: 'worker',
          fromStatus: 'pending_receive',
          toStatus: 'in_progress',
          createdAt: now,
        },
      });
      await this.audit(tx, user, 'task_start', 'production_task', task.id, task.taskNo, `开始任务 ${task.taskNo}`);
    });
    return this.overview(user);
  }

  async finishTask(user: AuthUser, taskId: string): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const bizDate = this.clock.bizDateValue(now);
    await this.prisma.$transaction(async (tx) => {
      const task = await this.getOwnTask(tx, user, taskId);
      if (task.status !== 'in_progress') throw new BadRequestException('只有进行中的任务能结束');
      const { shift } = await this.shiftSegments(tx, user.id, bizDate);
      if (this.shiftStatus(shift) === 'resting') throw new BadRequestException('休息中，先点“继续开工”再结束任务');
      await tx.productionTask.update({
        where: { id: task.id },
        data: { endedAt: now, status: 'pending_report', version: { increment: 1 }, updatedAt: now },
      });
      await tx.taskLog.create({
        data: {
          taskId: task.id,
          action: 'end',
          operatorId: user.id,
          operatorRole: 'worker',
          fromStatus: 'in_progress',
          toStatus: 'pending_report',
          createdAt: now,
        },
      });
      await this.audit(tx, user, 'task_finish', 'production_task', task.id, task.taskNo, `结束任务 ${task.taskNo}`);
    });
    return this.overview(user);
  }

  // ---------- 小时报工 ----------
  private async daySlots(
    tx: Tx | PrismaService,
    task: { startedAt: Date | null; endedAt: Date | null; assigneeId: bigint },
    segments: Array<{ type: string; startAt: Date; endAt: Date | null }>,
    now: Date,
    dayStartMs: number,
  ): Promise<{ hours: number[]; workMin: Record<number, number> }> {
    const ranges = this.computeTaskRanges(task, segments, now);
    const workMin = this.workMinutesByHour(ranges, dayStartMs);
    const set = new Set<number>();
    Object.keys(workMin).forEach((k) => {
      if (workMin[Number(k)] > 0) set.add(Number(k));
    });
    if (task.startedAt && task.endedAt == null) {
      const cur = hourOfAt(now, dayStartMs);
      if (cur >= 0 && cur <= 23) set.add(cur);
    }
    if (task.startedAt && !set.size) set.add(hourOfAt(task.startedAt, dayStartMs));
    return { hours: Array.from(set).filter((h) => h >= 0 && h <= 23).sort((a, b) => a - b), workMin };
  }

  private async linkedDefectInfo(tx: Tx, reportId: bigint, hourSlot: number) {
    const lines = await tx.workReportDefectLine.findMany({ where: { reportId, hourSlot, defectReportId: { not: null } } });
    const ids = lines.map((l) => l.defectReportId).filter((x): x is bigint => x !== null);
    const defects = ids.length
      ? await tx.defectReport.findMany({ where: { id: { in: ids } } })
      : [];
    return { lines, defects };
  }

  private isEditableDefect(d: { status: string; receivedAt: Date | null }): boolean {
    return d.status === 'pending_receive' && d.receivedAt == null;
  }

  async saveHourly(user: AuthUser, taskId: string, dto: SaveHourlyDto): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const bizDate = this.clock.bizDateValue(now);
    const dayStartMs = bizDate.getTime() - TZ_OFFSET_MS;
    await this.prisma.$transaction(async (tx) => {
      const task = await this.getOwnTask(tx, user, taskId);
      const returnedTask = task.status === 'returned_todo';
      if (!['in_progress', 'pending_report', 'returned_todo'].includes(task.status)) {
        throw new BadRequestException(task.status === 'completed' ? '任务已完成，报工已封存' : '当前任务状态不能报工');
      }
      const { shift, segments } = await this.shiftSegments(tx, user.id, bizDate);
      if (!returnedTask) {
        const st = this.shiftStatus(shift);
        if (st === 'not_started') throw new BadRequestException('先开工再报工');
        if (st === 'off_duty') throw new BadRequestException('已下班，先重新开工');
        if (st === 'resting') throw new BadRequestException('休息中不能报工，先点“继续开工”');
      }
      const hour = parseSlot(dto.slot);
      if (hour == null) throw new BadRequestException('报工时段格式不正确');
      const { hours: allowedHours } = await this.daySlots(tx, task, segments, now, dayStartMs);
      if (!allowedHours.includes(hour)) throw new BadRequestException('该时段不在当前任务工作时间内');
      const note = (dto.note ?? '').trim();

      let report = await this.latestReport(tx, task.id);
      if (report && report.status === 'reviewed') throw new BadRequestException('任务已完成，报工已封存');
      if (!report) {
        const reportNo = await this.nextNo(tx, 'report', 'BG-');
        report = await tx.workReport.create({
          data: {
            reportNo,
            taskId: task.id,
            scheduleId: task.scheduleId,
            workshopCode: task.workshopCode,
            ownerUserId: task.assigneeId,
            ownerRole: 'worker',
            reportDate: bizDate,
            totalQty: 0,
            defectQty: task.defectQty,
            returnedHoldQty: 0,
            qualifiedQty: 0,
            hourlyTotalQty: 0,
            workHours: 0,
            status: 'draft',
            source: 'normal',
            createdAt: now,
            updatedAt: now,
          },
        });
      }
      const reportId = report.id;
      const existingHourly = await tx.workReportHourly.findFirst({
        where: { reportId, reportDate: bizDate, hourSlot: hour },
      });
      const allHours = await tx.workReportHourly.findMany({ where: { reportId }, select: { qty: true, hourSlot: true } });
      const hourlySum = allHours.reduce((a, x) => a + x.qty, 0);
      const oldQty = existingHourly?.qty ?? 0;
      const base = hourlySum - oldQty;

      const { lines: oldLines, defects: linkedDefects } = await this.linkedDefectInfo(tx, reportId, hour);
      const linkedActive = linkedDefects.filter((d) => d.status !== 'draft');
      const linkedActiveSum = linkedActive.reduce((a, d) => a + d.qty, 0);
      const otherDefects = Math.max(0, task.defectQty - linkedActiveSum);
      const linkedById = new Map(linkedDefects.map((d) => [d.defectNo, d]));
      const newCum = base + dto.qty;
      if (newCum < otherDefects) throw new BadRequestException(`累计已报不能低于其他次品 ${otherDefects} 件`);

      const defectOn = dto.defectOn === true;
      const incoming = defectOn ? dto.defects ?? [] : [];
      if (defectOn && incoming.length === 0) throw new BadRequestException('请至少填写一条次品记录');

      const seenCodes = new Set<string>();
      const keepNos = new Set<string>();
      let finalDefects = otherDefects;

      for (let i = 0; i < incoming.length; i += 1) {
        const row = incoming[i];
        const codeName = (row.code ?? '').trim();
        if (!codeName) throw new BadRequestException(`第 ${i + 1} 行请选择不良代码`);
        if (!Number.isInteger(row.qty) || row.qty <= 0) {
          throw new BadRequestException(`第 ${i + 1} 行次品数量必须为大于 0 的整数`);
        }
        if (row.defectNo) {
          const ex = linkedById.get(row.defectNo);
          if (!ex) throw new BadRequestException('次品记录与本时段不匹配，请刷新后重试');
          if (!this.isEditableDefect(ex)) {
            finalDefects += ex.qty;
            seenCodes.add(ex.defectCodeName);
            keepNos.add(ex.defectNo);
            continue;
          }
        }
        if (seenCodes.has(codeName)) throw new BadRequestException(`不良代码“${codeName}”重复，请合并为一行`);
        seenCodes.add(codeName);
        const code = await tx.defectCode.findFirst({
          where: { enabled: true, OR: [{ name: codeName }, { code: codeName }] },
        });
        if (!code) throw new BadRequestException(`第 ${i + 1} 行请选择有效的不良代码`);
        finalDefects += row.qty;
        if (row.defectNo) keepNos.add(row.defectNo);
      }
      if (!defectOn && linkedActive.some((d) => !this.isEditableDefect(d))) {
        throw new BadRequestException('本时段有次品已被品质接收，不能取消本次有次品');
      }
      if (defectOn && linkedActive.some((d) => !keepNos.has(d.defectNo) && !this.isEditableDefect(d))) {
        throw new BadRequestException('本时段有次品已被品质接收，不能移除该行');
      }
      if (finalDefects > newCum) {
        throw new BadRequestException(`次品累计 ${finalDefects} 件不能超过累计完工 ${newCum} 件`);
      }
      const occupied = await this.completionOccupied(tx, task.id);
      const floor = finalDefects + report.returnedHoldQty + occupied;
      if (newCum < floor) {
        throw new BadRequestException(`累计已报不能低于次品（含退回暂扣）与已入库占用 ${floor} 件，请先联系仓储驳回/作废对应入库单`);
      }

      const hourly = existingHourly
        ? await tx.workReportHourly.update({
            where: { id: existingHourly.id },
            data: { qty: dto.qty, createdBy: user.id, updatedAt: now },
          })
        : await tx.workReportHourly.create({
            data: {
              reportId,
              taskId: task.id,
              reportDate: bizDate,
              hourSlot: hour,
              qty: dto.qty,
              createdBy: user.id,
              updatedAt: now,
            },
          });

      const incomingNos = new Set(incoming.map((r) => r.defectNo).filter((x): x is string => !!x));
      for (const d of linkedActive) {
        if (!incomingNos.has(d.defectNo) && this.isEditableDefect(d)) {
          await tx.defectReport.update({
            where: { id: d.id },
            data: { status: 'draft', version: { increment: 1 }, updatedAt: now },
          });
          await tx.workReportDefectLine.deleteMany({ where: { defectReportId: d.id } });
        }
      }
      for (const row of incoming) {
        const codeName = row.code.trim();
        if (row.defectNo) {
          const ex = linkedById.get(row.defectNo);
          if (!ex || !this.isEditableDefect(ex)) continue;
          const code = await tx.defectCode.findFirst({
            where: { enabled: true, OR: [{ name: codeName }, { code: codeName }] },
          });
          if (!code) continue;
          await tx.defectReport.update({
            where: { id: ex.id },
            data: {
              defectCodeId: code.id,
              defectCodeName: code.name,
              qty: row.qty,
              version: { increment: 1 },
              updatedAt: now,
            },
          });
          await tx.workReportDefectLine.updateMany({
            where: { defectReportId: ex.id },
            data: {
              hourlyId: hourly.id,
              defectCodeId: code.id,
              defectCodeName: code.name,
              qty: row.qty,
              remark: (row.note ?? '').trim() || null,
              updatedAt: now,
            },
          });
        } else {
          const code = await tx.defectCode.findFirst({
            where: { enabled: true, OR: [{ name: codeName }, { code: codeName }] },
          });
          if (!code) continue;
          const defectNo = await this.nextNo(tx, 'defect', 'CP-');
          const created = await tx.defectReport.create({
            data: {
              defectNo,
              taskId: task.id,
              scheduleId: task.scheduleId,
              workshopCode: task.workshopCode,
              reportId,
              ownerUserId: user.id,
              defectCodeId: code.id,
              defectCodeName: code.name,
              qty: row.qty,
              status: 'pending_receive',
              source: 'hourly',
              createdAt: now,
              updatedAt: now,
            },
          });
          await tx.workReportDefectLine.create({
            data: {
              reportId,
              hourlyId: hourly.id,
              taskId: task.id,
              reportDate: bizDate,
              hourSlot: hour,
              defectCodeId: code.id,
              defectCodeName: code.name,
              qty: row.qty,
              remark: (row.note ?? '').trim() || null,
              defectReportId: created.id,
              createdAt: now,
              updatedAt: now,
            },
          });
        }
      }

      await tx.productionTask.update({
        where: { id: task.id },
        data: {
          reportedQty: newCum,
          totalReportQty: newCum,
          defectQty: finalDefects,
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      await this.recalcReport(tx, reportId, { ...task, defectQty: finalDefects }, bizDate, now);
      await tx.taskLog.create({
        data: {
          taskId: task.id,
          action: existingHourly ? 'hourly_update' : 'hourly_report',
          operatorId: user.id,
          operatorRole: 'worker',
          qty: dto.qty,
          detail: { slot: dto.slot, qty: dto.qty, defectQty: finalDefects, note } as Prisma.InputJsonValue,
          createdAt: now,
        },
      });
      await this.audit(tx, user, 'hourly_save', 'production_task', task.id, task.taskNo, `${task.taskNo} ${dto.slot} 报工 ${dto.qty} 件`, {
        slot: dto.slot,
        qty: dto.qty,
        cumulative: newCum,
        defectQty: finalDefects,
        note,
      });
    });
    return this.overview(user);
  }

  async deleteHourly(user: AuthUser, taskId: string, slot: string): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const bizDate = this.clock.bizDateValue(now);
    const hour = parseSlot(slot);
    if (hour == null) throw new BadRequestException('报工时段格式不正确');
    await this.prisma.$transaction(async (tx) => {
      const task = await this.getOwnTask(tx, user, taskId);
      if (!['in_progress', 'pending_report', 'returned_todo'].includes(task.status)) {
        throw new BadRequestException('任务已完成，报工已封存');
      }
      const report = await this.latestReport(tx, task.id);
      if (!report) throw new BadRequestException('该时段还没有报工');
      const hourly = await tx.workReportHourly.findFirst({ where: { reportId: report.id, taskId: task.id, hourSlot: hour } });
      if (!hourly) throw new BadRequestException('该时段还没有报工');
      const { defects: linkedDefects } = await this.linkedDefectInfo(tx, report.id, hour);
      const linkedActive = linkedDefects.filter((d) => d.status !== 'draft');
      if (linkedActive.some((d) => !this.isEditableDefect(d))) {
        throw new BadRequestException('该时段有次品已被品质接收，不能删除报工');
      }
      const linkedSum = linkedActive.reduce((a, d) => a + d.qty, 0);
      const otherDefects = Math.max(0, task.defectQty - linkedSum);
      const allHours = await tx.workReportHourly.findMany({ where: { reportId: report.id }, select: { qty: true } });
      const hourlySum = allHours.reduce((a, x) => a + x.qty, 0);
      const rest = hourlySum - hourly.qty;
      if (rest < otherDefects) {
        throw new BadRequestException(`该任务其他次品 ${otherDefects} 件，删除后累计 ${rest} 件不足以覆盖，请先撤回次品`);
      }
      const occupied = await this.completionOccupied(tx, task.id);
      const floor = otherDefects + report.returnedHoldQty + occupied;
      if (rest < floor) {
        throw new BadRequestException(`该任务已有次品与已入库占用 ${floor} 件，删除后累计 ${rest} 件不足以覆盖，请先联系仓储驳回/作废对应入库单`);
      }
      for (const d of linkedActive) {
        await tx.defectReport.update({
          where: { id: d.id },
          data: { status: 'draft', version: { increment: 1 }, updatedAt: now },
        });
      }
      await tx.workReportDefectLine.deleteMany({ where: { reportId: report.id, hourSlot: hour } });
      await tx.workReportHourly.delete({ where: { id: hourly.id } });
      await tx.productionTask.update({
        where: { id: task.id },
        data: { reportedQty: rest, totalReportQty: rest, defectQty: otherDefects, version: { increment: 1 }, updatedAt: now },
      });
      await this.recalcReport(tx, report.id, { ...task, defectQty: otherDefects }, bizDate, now);
      await tx.taskLog.create({
        data: {
          taskId: task.id,
          action: 'hourly_delete',
          operatorId: user.id,
          operatorRole: 'worker',
          detail: { slot, withdrawnDefects: linkedActive.length, cumulative: rest } as Prisma.InputJsonValue,
          createdAt: now,
        },
      });
      await this.audit(tx, user, 'hourly_delete', 'production_task', task.id, task.taskNo, `${task.taskNo} 删除 ${slot} 报工`, {
        slot,
        cumulative: rest,
      });
    });
    return this.overview(user);
  }

  async submitTotal(user: AuthUser, taskId: string, dto: SubmitTotalDto): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const bizDate = this.clock.bizDateValue(now);
    await this.prisma.$transaction(async (tx) => {
      const task = await this.getOwnTask(tx, user, taskId);
      if (!['pending_report', 'returned_todo'].includes(task.status)) {
        throw new BadRequestException('先结束任务，再提交总报');
      }
      const returned = task.status === 'returned_todo';
      const { shift } = await this.shiftSegments(tx, user.id, bizDate);
      if (!returned) {
        const st = this.shiftStatus(shift);
        if (st === 'resting') throw new BadRequestException('休息中，请先点顶部“继续开工”再提交总报');
        if (st === 'off_duty') throw new BadRequestException('今日已下班，请先点顶部“开工”再提交总报');
        if (st !== 'working') throw new BadRequestException('当前未在工作中，请先点顶部“开工”再提交总报');
      }
      let report = await this.latestReport(tx, task.id);
      const hours = report ? await tx.workReportHourly.findMany({ where: { reportId: report.id } }) : [];
      const hourlySum = hours.reduce((a, x) => a + x.qty, 0);
      const total = dto.totalQty;
      const returnedHold = report?.returnedHoldQty ?? 0;
      if (total !== hourlySum) throw new BadRequestException(`总报必须等于累计已报 ${hourlySum} 件`);
      if (total < task.defectQty) throw new BadRequestException(`总报不能低于已登记次品数 ${task.defectQty}`);
      const occupied = await this.completionOccupied(tx, task.id);
      const floor = task.defectQty + returnedHold + occupied;
      if (total < floor) throw new BadRequestException(`总报不能低于已报次品（含退回暂扣）与已入库占用 ${floor} 件`);
      const owe = (dto.oweReason ?? '').trim();
      if (total < task.plannedQty && !owe) throw new BadRequestException(`低于任务数量 ${task.plannedQty}，必须填欠数原因`);
      if (owe.length > 500) throw new BadRequestException('欠数原因不能超过 500 字');
      const needPhoto = this.needCounterPhoto(task);
      let photoFileId: bigint | null = null;
      if (needPhoto) {
        if (dto.photoCount == null || !dto.photoDataUrl) throw new BadRequestException('请先拍机器计数器照片，供班组长核对');
        if (dto.photoCount !== total) {
          throw new BadRequestException(`照片计数器与当前累计已报 ${total} 件不一致，请重拍后再提交`);
        }
        photoFileId = await this.savePhoto(dto.photoDataUrl);
      }
      const wasReturned = returned || report?.status === 'returned';
      if (!report) {
        const reportNo = await this.nextNo(tx, 'report', 'BG-');
        report = await tx.workReport.create({
          data: {
            reportNo,
            taskId: task.id,
            scheduleId: task.scheduleId,
            workshopCode: task.workshopCode,
            ownerUserId: task.assigneeId,
            ownerRole: 'worker',
            reportDate: bizDate,
            totalQty: total,
            defectQty: task.defectQty,
            returnedHoldQty: 0,
            qualifiedQty: Math.max(0, total - task.defectQty),
            hourlyTotalQty: hourlySum,
            workHours: 0,
            status: 'draft',
            source: 'normal',
            createdAt: now,
            updatedAt: now,
          },
        });
      }
      const workHours = await this.calcWorkHours(tx, task, bizDate, now);
      const qualifiedQty = Math.max(0, total - task.defectQty - returnedHold);
      await tx.workReport.update({
        where: { id: report.id },
        data: {
          totalQty: total,
          defectQty: task.defectQty,
          qualifiedQty,
          hourlyTotalQty: hourlySum,
          workHours,
          status: 'pending_leader_confirm',
          source: wasReturned ? 'resubmit' : 'normal',
          photoFileId,
          photoCount: needPhoto ? total : null,
          submittedAt: now,
          returnedReason: null,
          returnedBy: null,
          returnedRole: null,
          returnedAt: null,
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      const oweQty = Math.max(0, task.plannedQty - total);
      await tx.productionTask.update({
        where: { id: task.id },
        data: {
          reportedQty: total,
          totalReportQty: total,
          defectQty: task.defectQty,
          oweQty,
          oweReason: owe || null,
          isOverProduced: total > task.plannedQty,
          status: 'completed',
          completedAt: now,
          photoFileId,
          photoCount: needPhoto ? total : null,
          returnedReason: null,
          returnedBy: null,
          returnedRole: null,
          returnedAt: null,
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      await tx.taskLog.create({
        data: {
          taskId: task.id,
          action: 'submit_report',
          operatorId: user.id,
          operatorRole: 'worker',
          fromStatus: task.status,
          toStatus: 'completed',
          qty: total,
          reason: owe || undefined,
          detail: { reportNo: report.reportNo, source: wasReturned ? 'resubmit' : 'normal', photoCount: needPhoto ? total : null },
          createdAt: now,
        },
      });
      await this.audit(tx, user, 'submit_total', 'production_task', task.id, task.taskNo, `${task.taskNo} 提交总报 ${total} 件`, {
        reportNo: report.reportNo,
        total,
        oweReason: owe,
        resubmit: wasReturned,
      });
    });
    return this.overview(user);
  }

  private async savePhoto(dataUrl: string): Promise<bigint> {
    const m = /^data:([^,]*),(.*)$/s.exec(dataUrl);
    if (!m) throw new BadRequestException('照片数据格式不正确，请重拍');
    const isBase64 = /;base64/i.test(m[1] ?? '');
    let buf: Buffer;
    try {
      buf = isBase64 ? Buffer.from(m[2], 'base64') : Buffer.from(decodeURIComponent(m[2]), 'utf8');
    } catch {
      throw new BadRequestException('照片数据格式不正确，请重拍');
    }
    if (!buf.length || buf.length > 2 * 1024 * 1024) throw new BadRequestException('照片大小异常，请重拍');
    const id = BigInt(Date.now());
    const dir = resolve(process.env.STORAGE_DIR?.trim() || './storage', 'worker-photos');
    try {
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, `${id.toString()}.svg`), buf);
    } catch {
      throw new BadRequestException('照片保存失败，请重试');
    }
    return id;
  }

  // ---------- 次品 ----------
  private async defectWithTask(tx: Tx, user: AuthUser, defectId: string) {
    const defect = await tx.defectReport.findUnique({ where: { id: bigId(defectId, '次品单') } });
    if (!defect) throw new NotFoundException('次品单不存在');
    if (defect.ownerUserId !== user.id) throw new ForbiddenException('只能操作本人的次品单');
    const task = await tx.productionTask.findUnique({ where: { id: defect.taskId } });
    if (!task) throw new NotFoundException('关联任务不存在');
    return { defect, task };
  }

  async createDefect(user: AuthUser, dto: CreateDefectDto): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const bizDate = this.clock.bizDateValue(now);
    const dayStartMs = bizDate.getTime() - TZ_OFFSET_MS;
    await this.prisma.$transaction(async (tx) => {
      const { shift } = await this.shiftSegments(tx, user.id, bizDate);
      if (this.shiftStatus(shift) !== 'working') throw new BadRequestException('当前未在工作中，请先点顶部“开工”');
      const task = await this.getOwnTask(tx, user, dto.taskId);
      let report = await this.latestReport(tx, task.id);
      if (report?.status === 'reviewed') throw new BadRequestException('该任务报工已复核封存，不能登记次品');
      if (task.status !== 'completed') throw new BadRequestException('仅已完成并提交总报的任务可登记次品');
      const occupied = await this.completionOccupied(tx, task.id);
      if (occupied > 0) throw new BadRequestException('该任务已有完工交接单，不能直接登记次品');
      const avail = Math.max(0, task.reportedQty - task.defectQty);
      if (avail <= 0) throw new BadRequestException('该任务暂无可登记次品数量');
      if (dto.qty > avail) throw new BadRequestException(`该任务还可登记次品 ${avail} 件`);
      const code = await tx.defectCode.findFirst({ where: { enabled: true, OR: [{ name: dto.code.trim() }, { code: dto.code.trim() }] } });
      if (!code) throw new BadRequestException('请选择有效的不良代码');
      if (!report) {
        const reportNo = await this.nextNo(tx, 'report', 'BG-');
        report = await tx.workReport.create({
          data: {
            reportNo,
            taskId: task.id,
            scheduleId: task.scheduleId,
            workshopCode: task.workshopCode,
            ownerUserId: task.assigneeId,
            ownerRole: 'worker',
            reportDate: bizDate,
            totalQty: task.reportedQty,
            defectQty: task.defectQty,
            returnedHoldQty: 0,
            qualifiedQty: Math.max(0, task.reportedQty - task.defectQty),
            hourlyTotalQty: task.reportedQty,
            workHours: 0,
            status: 'draft',
            source: 'normal',
            createdAt: now,
            updatedAt: now,
          },
        });
      }
      const defectNo = await this.nextNo(tx, 'defect', 'CP-');
      const note = (dto.note ?? '').trim();
      const defect = await tx.defectReport.create({
        data: {
          defectNo,
          taskId: task.id,
          scheduleId: task.scheduleId,
          workshopCode: task.workshopCode,
          reportId: report.id,
          ownerUserId: user.id,
          defectCodeId: code.id,
          defectCodeName: code.name,
          qty: dto.qty,
          status: 'pending_receive',
          source: 'manual',
          createdAt: now,
          updatedAt: now,
        },
      });
      const curHour = Math.min(23, Math.max(0, hourOfAt(now, dayStartMs)));
      await tx.workReportDefectLine.create({
        data: {
          reportId: report.id,
          hourlyId: null,
          taskId: task.id,
          reportDate: bizDate,
          hourSlot: curHour,
          defectCodeId: code.id,
          defectCodeName: code.name,
          qty: dto.qty,
          remark: note || null,
          defectReportId: defect.id,
          createdAt: now,
          updatedAt: now,
        },
      });
      const newDefectQty = task.defectQty + dto.qty;
      await tx.productionTask.update({
        where: { id: task.id },
        data: { defectQty: newDefectQty, version: { increment: 1 }, updatedAt: now },
      });
      await this.recalcReport(tx, report.id, { ...task, defectQty: newDefectQty }, bizDate, now);
      await tx.taskLog.create({
        data: {
          taskId: task.id,
          action: 'defect_create',
          operatorId: user.id,
          operatorRole: 'worker',
          qty: dto.qty,
          detail: { defectNo, code: code.name, note },
          createdAt: now,
        },
      });
      await this.audit(tx, user, 'defect_create', 'defect_report', defect.id, defectNo, `登记次品 ${defectNo} ${code.name} ${dto.qty} 件`);
    });
    return this.overview(user);
  }

  async withdrawDefect(user: AuthUser, defectId: string): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const bizDate = this.clock.bizDateValue(now);
    await this.prisma.$transaction(async (tx) => {
      const { defect, task } = await this.defectWithTask(tx, user, defectId);
      if (defect.status !== 'pending_receive' || defect.receivedAt) throw new BadRequestException('品质已接收，不能撤回');
      const report = await this.latestReport(tx, task.id);
      if (report?.status === 'reviewed') throw new BadRequestException('该任务报工已复核封存，不能撤回次品单');
      const occupied = await this.completionOccupied(tx, task.id);
      if (occupied > 0) throw new BadRequestException('该任务已有成品入库/完工入库单（含待确认），不能撤回次品单；请走品质变更或退货流程');
      await tx.defectReport.update({
        where: { id: defect.id },
        data: { status: 'draft', version: { increment: 1 }, updatedAt: now },
      });
      const newDefectQty = Math.max(0, task.defectQty - defect.qty);
      await tx.productionTask.update({
        where: { id: task.id },
        data: { defectQty: newDefectQty, version: { increment: 1 }, updatedAt: now },
      });
      if (report) await this.recalcReport(tx, report.id, { ...task, defectQty: newDefectQty }, bizDate, now);
      await this.audit(tx, user, 'defect_withdraw', 'defect_report', defect.id, defect.defectNo, `撤下次品单 ${defect.defectNo} 到草稿`, {
        qty: defect.qty,
      });
    });
    return this.overview(user);
  }

  async editDefect(user: AuthUser, defectId: string, dto: EditDefectDto): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const { defect, task } = await this.defectWithTask(tx, user, defectId);
      if (!['draft', 'returned'].includes(defect.status)) throw new BadRequestException('只有草稿或已退回次品单可以修改');
      const report = await this.latestReport(tx, task.id);
      if (report?.status === 'reviewed') throw new BadRequestException('该任务报工已复核封存，不能修改次品单');
      const avail = Math.max(0, task.reportedQty - task.defectQty);
      if (dto.qty > avail) throw new BadRequestException(`该任务还可登记次品 ${avail} 件`);
      const code = await tx.defectCode.findFirst({ where: { enabled: true, OR: [{ name: dto.code.trim() }, { code: dto.code.trim() }] } });
      if (!code) throw new BadRequestException('请选择有效的不良代码');
      const note = (dto.note ?? '').trim();
      await tx.defectReport.update({
        where: { id: defect.id },
        data: {
          defectCodeId: code.id,
          defectCodeName: code.name,
          qty: dto.qty,
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      await tx.workReportDefectLine.updateMany({
        where: { defectReportId: defect.id },
        data: { defectCodeId: code.id, defectCodeName: code.name, qty: dto.qty, remark: note || null, updatedAt: now },
      });
      await this.audit(tx, user, 'defect_edit', 'defect_report', defect.id, defect.defectNo, `修改次品单 ${defect.defectNo}`, {
        code: code.name,
        qty: dto.qty,
        note,
      });
    });
    return this.overview(user);
  }

  async resubmitDefect(user: AuthUser, defectId: string): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const bizDate = this.clock.bizDateValue(now);
    await this.prisma.$transaction(async (tx) => {
      const { defect, task } = await this.defectWithTask(tx, user, defectId);
      if (!['draft', 'returned'].includes(defect.status)) throw new BadRequestException('只有草稿或已退回次品单可以重新提交');
      const report = await this.latestReport(tx, task.id);
      if (report?.status === 'reviewed') throw new BadRequestException('该任务报工已复核封存，不能重新提交次品单');
      const wasReturned = defect.status === 'returned';
      if (!wasReturned) {
        const occupied = await this.completionOccupied(tx, task.id);
        if (occupied > 0) throw new BadRequestException('该任务已有完工交接单，不能直接登记次品');
      }
      const avail = Math.max(0, task.reportedQty - task.defectQty);
      if (defect.qty > avail) throw new BadRequestException(`该任务还可登记次品 ${avail} 件，请先修改数量`);
      const fromHold = wasReturned && report ? Math.min(report.returnedHoldQty, defect.qty) : 0;
      await tx.defectReport.update({
        where: { id: defect.id },
        data: { status: 'pending_receive', returnReason: null, returnedBy: null, returnedAt: null, version: { increment: 1 }, updatedAt: now },
      });
      const newDefectQty = task.defectQty + defect.qty;
      await tx.productionTask.update({
        where: { id: task.id },
        data: { defectQty: newDefectQty, version: { increment: 1 }, updatedAt: now },
      });
      if (report) {
        if (fromHold > 0) {
          await tx.workReport.update({
            where: { id: report.id },
            data: { returnedHoldQty: report.returnedHoldQty - fromHold, updatedAt: now },
          });
        }
        await this.recalcReport(tx, report.id, { ...task, defectQty: newDefectQty }, bizDate, now);
      }
      await this.audit(tx, user, 'defect_resubmit', 'defect_report', defect.id, defect.defectNo, `重新提交次品单 ${defect.defectNo}`, {
        qty: defect.qty,
        fromHold,
      });
    });
    return this.overview(user);
  }

  // ---------- 物料物流 ----------
  private async resolveProduct(tx: Tx, task: { productId: bigint; materialCode: string; productName: string } | null, productCode?: string) {
    if (task) return { id: task.productId, name: task.productName, code: task.materialCode };
    if (productCode) {
      const p = await tx.product.findUnique({ where: { materialCode: productCode } });
      if (p) return { id: p.id, name: p.name, code: p.materialCode };
    }
    return { id: null as bigint | null, name: null as string | null, code: null as string | null };
  }

  async createLogistics(user: AuthUser, dto: CreateLogisticsDto): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    if (!user.workshopCode) throw new BadRequestException('当前账号未绑定车间');
    const wsCode = user.workshopCode;
    await this.prisma.$transaction(async (tx) => {
      let direction = '';
      let logTypeName = dto.dir;
      let fromCode: string | null = null;
      let fromName: string | null = null;
      let toCode: string | null = null;
      let toName: string | null = null;
      let task: ProductionTask | null = null;
      if (dto.taskId) task = await this.getOwnTask(tx, user, dto.taskId);
      const isComp = dto.dir === '成品入库' || dto.dir === '完工入库';
      if (isComp) {
        const expected = wsCode === 'CHAO_HAN' ? '成品入库' : '完工入库';
        if (dto.dir !== expected) {
          throw new BadRequestException(`入库方向与当前车间不匹配，${WS_NAME[wsCode] ?? ''}车间完工方向为“${expected}”`);
        }
        if (!task) throw new BadRequestException(`${dto.dir}必须关联任务`);
        if (task.workshopCode !== wsCode) throw new BadRequestException('只能选择本车间任务');
        if (task.status === 'cancelled') throw new BadRequestException('该任务已撤回或取消，不能' + dto.dir);
        const occupied = await this.completionOccupied(tx, task.id);
        const can = Math.max(0, task.reportedQty - task.defectQty - occupied);
        if (can <= 0) throw new BadRequestException(`该任务暂无可${dto.dir}数量，请先报工并确认累计已报后再提交`);
        if (dto.qty > can) throw new BadRequestException(`这个任务最多还能${dto.dir} ${can} 件（已扣次品和已提交的物料物流）`);
        direction = wsCode === 'CHAO_HAN' ? 'finish_inbound' : 'finish_inbound_bb';
        const wip = await tx.warehouse.findUnique({ where: { code: WIP_CODE } });
        const fg = await tx.warehouse.findUnique({ where: { code: FG_WH[wsCode] } });
        if (!wip || !fg) throw new BadRequestException('仓库基础数据不完整，无法提交物流');
        fromCode = wip.code;
        fromName = wip.name;
        toCode = fg.code;
        toName = fg.name;
      } else {
        direction = dto.dir === '领料' ? 'picking' : 'return_material';
        if (task) {
          if (task.workshopCode !== wsCode) throw new BadRequestException('只能选择本车间任务');
          if (task.status === 'cancelled') throw new BadRequestException('该任务已不可关联');
        }
        if (!dto.fromCode || !dto.toCode) throw new BadRequestException('请选择调出仓和调入仓');
        if (dto.fromCode === dto.toCode) throw new BadRequestException('调出仓与调入仓不能相同');
        const from = await tx.warehouse.findUnique({ where: { code: dto.fromCode } });
        const to = await tx.warehouse.findUnique({ where: { code: dto.toCode } });
        if (!from || !to || !from.enabled || !to.enabled || from.isVirtual || to.isVirtual) {
          throw new BadRequestException('请选择启用的实体仓库');
        }
        fromCode = from.code;
        fromName = from.name;
        toCode = to.code;
        toName = to.name;
      }
      const product = await this.resolveProduct(tx, task, dto.productCode);
      const logNo = await this.nextNo(tx, 'logistics', 'WL-');
      const note = (dto.note ?? '').trim();
      const log = await tx.materialLogistics.create({
        data: {
          logNo,
          taskId: task?.id ?? null,
          scheduleId: task?.scheduleId ?? null,
          workshopCode: wsCode,
          productId: product.id,
          productName: product.name,
          direction,
          logTypeName,
          fromWarehouseCode: fromCode,
          fromWarehouseName: fromName,
          toWarehouseCode: toCode,
          toWarehouseName: toName,
          qty: dto.qty,
          status: 'pending_confirm',
          submitterId: user.id,
          submittedAt: now,
          wmsStatus: 'pending_generate',
          createdAt: now,
          updatedAt: now,
        },
      });
      await this.audit(tx, user, 'logistics_submit', 'material_logistics', log.id, logNo, `提交物料物流 ${logNo} ${dto.dir} ${dto.qty} 件`, {
        direction,
        qty: dto.qty,
        taskId: task?.taskNo ?? null,
        from: fromName,
        to: toName,
        note,
      });
    });
    return this.overview(user);
  }

  async resubmitLogistics(user: AuthUser, logId: string, dto: ResubmitLogisticsDto): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const old = await tx.materialLogistics.findUnique({ where: { id: bigId(logId, '物料物流单') } });
      if (!old) throw new NotFoundException('物料物流单不存在');
      if (old.submitterId !== user.id) throw new ForbiddenException('只能处理本人提交的物料物流');
      if (old.status !== 'rejected') throw new BadRequestException('只有被驳回的物料物流可以修改重提');
      let fromCode = old.fromWarehouseCode;
      let fromName = old.fromWarehouseName;
      let toCode = old.toWarehouseCode;
      let toName = old.toWarehouseName;
      const isComp = COMPLETION_DIRECTIONS.includes(old.direction);
      let task: ProductionTask | null = null;
      if (old.taskId) {
        task = await tx.productionTask.findUnique({ where: { id: old.taskId } });
        if (task && task.assigneeId !== user.id) throw new ForbiddenException('只能处理本人的任务');
      }
      if (isComp) {
        const wsCode = old.workshopCode;
        if (!task) throw new BadRequestException('关联任务不存在，不能重提');
        if (task.status === 'cancelled') throw new BadRequestException('该任务已撤回或取消，不能重提');
        const occupied = await this.completionOccupied(tx, task.id);
        const can = Math.max(0, task.reportedQty - task.defectQty - occupied);
        if (can <= 0) throw new BadRequestException('该任务暂无可入库数量，请先报工并确认累计已报后再提交');
        if (dto.qty > can) throw new BadRequestException(`这个任务最多还能入库 ${can} 件（已扣次品和已提交的物料物流）`);
        const wip = await tx.warehouse.findUnique({ where: { code: WIP_CODE } });
        const fg = await tx.warehouse.findUnique({ where: { code: FG_WH[wsCode] } });
        if (!wip || !fg) throw new BadRequestException('仓库基础数据不完整，无法提交物流');
        fromCode = wip.code;
        fromName = wip.name;
        toCode = fg.code;
        toName = fg.name;
      } else {
        if (!fromCode || !toCode) throw new BadRequestException('原单仓库信息不完整，请重新提交新单');
        if (fromCode === toCode) throw new BadRequestException('调出仓与调入仓不能相同');
        const from = await tx.warehouse.findUnique({ where: { code: fromCode } });
        const to = await tx.warehouse.findUnique({ where: { code: toCode } });
        if (!from || !to || !from.enabled || !to.enabled || from.isVirtual || to.isVirtual) {
          throw new BadRequestException('请选择启用的实体仓库');
        }
        fromName = from.name;
        toName = to.name;
      }
      const logNo = await this.nextNo(tx, 'logistics', 'WL-');
      const note = (dto.note ?? '').trim();
      const created = await tx.materialLogistics.create({
        data: {
          logNo,
          taskId: old.taskId,
          scheduleId: old.scheduleId,
          workshopCode: old.workshopCode,
          productId: old.productId,
          productName: old.productName,
          direction: old.direction,
          logTypeName: old.logTypeName,
          fromWarehouseCode: fromCode,
          fromWarehouseName: fromName,
          toWarehouseCode: toCode,
          toWarehouseName: toName,
          qty: dto.qty,
          status: 'pending_confirm',
          submitterId: user.id,
          submittedAt: now,
          resubmitFromId: old.id,
          wmsStatus: 'pending_generate',
          createdAt: now,
          updatedAt: now,
        },
      });
      await this.audit(tx, user, 'logistics_resubmit', 'material_logistics', created.id, logNo, `被驳回物流 ${old.logNo} 修改重提为 ${logNo} ${dto.qty} 件`, {
        fromLogNo: old.logNo,
        qty: dto.qty,
        note,
      });
    });
    return this.overview(user);
  }

  // ---------- 返工任务 ----------
  async startRework(user: AuthUser, idStr: string): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const rework = await tx.reworkTask.findUnique({ where: { id: bigId(idStr, '返工任务') } });
      if (!rework) throw new NotFoundException('返工任务不存在');
      if (rework.assigneeId !== user.id) throw new ForbiddenException('只能操作本人的返工任务');
      if (rework.status !== 'pending_receive') throw new BadRequestException('只有待接收的返工任务可以开始');
      await tx.reworkTask.update({
        where: { id: rework.id },
        data: { status: 'in_progress', startedAt: now, version: { increment: 1 }, updatedAt: now },
      });
      await this.audit(tx, user, 'rework_start', 'rework_task', rework.id, rework.reworkNo, `开始返工任务 ${rework.reworkNo}`);
    });
    return this.overview(user);
  }

  async finishRework(user: AuthUser, idStr: string): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    await this.prisma.$transaction(async (tx) => {
      const rework = await tx.reworkTask.findUnique({ where: { id: bigId(idStr, '返工任务') } });
      if (!rework) throw new NotFoundException('返工任务不存在');
      if (rework.assigneeId !== user.id) throw new ForbiddenException('只能操作本人的返工任务');
      if (rework.status !== 'in_progress') throw new BadRequestException('只有进行中的返工任务可以完成');
      await tx.reworkTask.update({
        where: { id: rework.id },
        data: { status: 'completed', completedAt: now, version: { increment: 1 }, updatedAt: now },
      });
      await this.audit(tx, user, 'rework_finish', 'rework_task', rework.id, rework.reworkNo, `完成返工任务 ${rework.reworkNo}`);
    });
    return this.overview(user);
  }

  // ---------- 员工首页聚合 ----------
  async overview(user: AuthUser): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const date = this.clock.bizDate(now);
    const bizDate = this.clock.bizDateValue(now);
    const dayStartMs = bizDate.getTime() - TZ_OFFSET_MS;
    const dayEndMs = dayStartMs + 24 * HOUR_MS;
    const nowMin = Math.floor((now.getTime() - dayStartMs) / 60000);
    const curHour = Math.floor(nowMin / 60);

    const { shift, segments } = await this.shiftSegments(this.prisma, user.id, bizDate);
    const shiftSt = this.shiftStatus(shift);
    const shiftLabels: Record<string, string> = {
      not_started: '未开工',
      working: '上班中',
      resting: '休息中',
      off_duty: '已下班',
    };

    const [allTasks, defectCodes, warehouses, products, defectsAll, logisticsAll, reworks, reportsAll] = await Promise.all([
      this.prisma.productionTask.findMany({ where: { assigneeId: user.id }, orderBy: { id: 'asc' } }),
      this.prisma.defectCode.findMany({ where: { enabled: true }, orderBy: [{ sortNo: 'asc' }, { code: 'asc' }] }),
      this.prisma.warehouse.findMany({ where: { enabled: true }, orderBy: { sortNo: 'asc' } }),
      this.prisma.product.findMany({ where: { enabled: true }, orderBy: { materialCode: 'asc' } }),
      this.prisma.defectReport.findMany({ where: { ownerUserId: user.id }, orderBy: { id: 'desc' } }),
      this.prisma.materialLogistics.findMany({ where: { submitterId: user.id }, orderBy: { id: 'desc' } }),
      this.prisma.reworkTask.findMany({ where: { assigneeId: user.id, status: { not: 'cancelled' } }, orderBy: { id: 'desc' } }),
      this.prisma.workReport.findMany({ where: { ownerUserId: user.id }, orderBy: { id: 'desc' } }),
    ]);
    const reportByTask = new Map<bigint, (typeof reportsAll)[number]>();
    for (const r of reportsAll) if (!reportByTask.has(r.taskId)) reportByTask.set(r.taskId, r);

    const tasks = allTasks.filter((t) => {
      if (t.status !== 'completed') return !['cancelled'].includes(t.status);
      const at = t.completedAt ?? t.endedAt ?? t.updatedAt;
      return at.getTime() >= dayStartMs && at.getTime() < dayEndMs;
    });

    const scheIds = Array.from(new Set(tasks.map((t) => t.scheduleId)));
    const schedRows = scheIds.length ? await this.prisma.productionSchedule.findMany({ where: { id: { in: scheIds } } }) : [];
    const scheduleNoById = new Map(schedRows.map((s) => [s.id, s.scheduleNo]));
    const mlIds = Array.from(new Set(tasks.map((t) => t.machineLineId).filter((x): x is bigint => x != null)));
    const mlRows = mlIds.length ? await this.prisma.machineLine.findMany({ where: { id: { in: mlIds } } }) : [];
    const lineNameById = new Map(mlRows.map((m) => [m.id, m.lineType]));
    const taskInfo = new Map<bigint, { taskNo: string; productName: string }>();
    for (const t of allTasks) taskInfo.set(t.id, { taskNo: t.taskNo, productName: t.productName });

    const defectIds = defectsAll.map((d) => d.id);
    const defectLines = defectIds.length
      ? await this.prisma.workReportDefectLine.findMany({ where: { defectReportId: { in: defectIds } }, orderBy: { id: 'asc' } })
      : [];
    const lineByDefect = new Map<bigint, (typeof defectLines)[number]>();
    for (const l of defectLines) if (l.defectReportId && !lineByDefect.has(l.defectReportId)) lineByDefect.set(l.defectReportId, l);

    const defectViews = defectsAll.map((d) => {
      const line = lineByDefect.get(d.id);
      const info = taskInfo.get(d.taskId);
      const statusLabel =
        d.status === 'draft'
          ? '草稿'
          : d.status === 'pending_receive'
            ? '待品质接收'
            : d.status === 'pending_judge'
              ? '待判定'
              : d.status === 'returned'
                ? '已退回'
                : d.judgeResult === 'rework'
                  ? '已判返修'
                  : '已判报废';
      return {
        id: d.id.toString(),
        defectNo: d.defectNo,
        taskId: d.taskId.toString(),
        taskNo: info?.taskNo ?? '',
        qty: d.qty,
        code: d.defectCodeName,
        codeId: d.defectCodeId.toString(),
        note: line?.remark ?? '',
        hourSlot: line ? slotPlain(line.hourSlot) : null,
        status: d.status,
        statusLabel,
        received: !!d.receivedAt,
        receivedQty: d.receivedQty,
        receiveNote: d.receiveDiffReason ?? '',
        judgeResult: d.judgeResult,
        disposition: d.disposition ?? '',
        returnReason: d.returnReason ?? '',
        source: d.source,
        createdAt: fmtIso(d.createdAt),
      };
    });
    const defectsByTask = new Map<string, typeof defectViews>();
    for (const d of defectViews) {
      const arr = defectsByTask.get(d.taskId) ?? [];
      arr.push(d);
      defectsByTask.set(d.taskId, arr);
    }

    const taskViews = [] as Array<Record<string, unknown>>;
    for (const t of tasks) {
      const report = reportByTask.get(t.id) ?? null;
      const hours = await this.prisma.workReportHourly.findMany({
        where: { taskId: t.id, ...(report ? { reportId: report.id } : {}) },
        orderBy: { hourSlot: 'asc' },
      });
      const hourQty = new Map<number, { qty: number; slot: string }>();
      for (const h of hours) hourQty.set(h.hourSlot, { qty: h.qty, slot: slotPlain(h.hourSlot) });
      const { hours: slotHours, workMin } = await this.daySlots(this.prisma, t, segments, now, dayStartMs);
      const allHours = new Set<number>([...slotHours, ...Array.from(hourQty.keys())]);
      const sortedHours = Array.from(allHours).filter((h) => h >= 0 && h <= 23).sort((a, b) => a - b);
      const slots = sortedHours.map((h) => ({
        slot: slotPlain(h),
        hour: h,
        qty: hourQty.get(h)?.qty ?? null,
        workedMin: Math.round(workMin[h] ?? 0),
      }));
      const missingSlots = sortedHours
        .filter((h) => h < curHour && (workMin[h] ?? 0) > 0 && !hourQty.has(h))
        .map((h) => slotPlain(h));
      const occupied = await this.completionOccupied(this.prisma, t.id);
      const returnedHoldQty = report?.returnedHoldQty ?? 0;
      const defectAvailable = Math.max(0, t.reportedQty - t.defectQty);
      const inboundable = Math.max(0, defectAvailable - occupied);
      const reportReviewed = report?.status === 'reviewed';
      const startedAt = t.startedAt;
      const endedAt = t.endedAt;
      const elapsedMin = startedAt && endedAt ? Math.max(0, Math.round((endedAt.getTime() - startedAt.getTime()) / 60000)) : null;
      const retRole = report?.returnedRole ?? t.returnedRole ?? null;
      taskViews.push({
        id: t.id.toString(),
        taskNo: t.taskNo,
        status: t.status,
        statusLabel: TASK_STATUS_LABEL[t.status] ?? t.status,
        workshopCode: t.workshopCode,
        workshopName: WS_NAME[t.workshopCode] ?? t.workshopCode,
        scheduleNo: scheduleNoById.get(t.scheduleId) ?? '',
        lineName: t.machineLineId ? lineNameById.get(t.machineLineId) ?? '' : '',
        productCode: t.materialCode,
        productName: t.productName,
        processCode: t.processCode,
        processName: t.processName,
        smallProc: t.smallProc,
        procLabel: `${t.processName}${t.smallProc ? ` / ${t.smallProc}` : ''}`,
        machineCode: t.machineCode,
        machineName: t.machineName,
        plannedQty: t.plannedQty,
        reportedQty: t.reportedQty,
        defectQty: t.defectQty,
        returnedHoldQty,
        oweQty: t.oweQty,
        oweReason: t.oweReason,
        isOverProduced: t.isOverProduced,
        isInsert: t.isInsert,
        startedAt: fmtIso(t.startedAt),
        endedAt: fmtIso(t.endedAt),
        completedAt: fmtIso(t.completedAt),
        elapsedMin,
        hours: hours.map((h) => ({ slot: slotPlain(h.hourSlot), hour: h.hourSlot, qty: h.qty })),
        slots,
        missingSlots,
        reportNo: report?.reportNo ?? null,
        reportId: report?.id.toString() ?? null,
        reportStatus: report?.status ?? null,
        reportStatusLabel: report ? REPORT_STATUS_LABEL[report.status] ?? report.status : null,
        reportSource: report?.source ?? null,
        returnedReason: report?.returnedReason ?? t.returnedReason ?? null,
        returnedRole: retRole,
        returnedRoleLabel: retRole ? ROLE_LABEL[retRole] ?? retRole : null,
        returnedAt: fmtIso(report?.returnedAt ?? t.returnedAt),
        photoRequired: this.needCounterPhoto(t),
        photoCount: t.photoCount,
        reportReviewed,
        completionOccupied: occupied,
        defectAvailable,
        inboundable,
        canAddDefect: t.status === 'completed' && defectAvailable > 0 && occupied === 0 && !reportReviewed,
        note: t.remark,
        defects: defectsByTask.get(t.id.toString()) ?? [],
      });
    }

    const reworkViews: Array<Record<string, unknown>> = reworks.map((r) => ({
      id: r.id.toString(),
      reworkNo: r.reworkNo,
      returnOrderId: r.returnOrderId.toString(),
      productName: r.productName,
      qty: r.qty,
      status: r.status,
      statusLabel: REWORK_STATUS_LABEL[r.status] ?? r.status,
      startedAt: fmtIso(r.startedAt),
      completedAt: fmtIso(r.completedAt),
    }));
    const returnIds = reworks.map((r) => r.returnOrderId);
    const returnOrders = returnIds.length
      ? await this.prisma.returnOrder.findMany({ where: { id: { in: returnIds } } })
      : [];
    const returnById = new Map(returnOrders.map((r) => [r.id, r]));
    const taskById = new Map(allTasks.map((t) => [t.id, t]));
    for (const rv of reworkViews) {
      const ret = returnById.get(BigInt(String(rv.returnOrderId)));
      const orig = ret ? taskById.get(ret.originalTaskId) : undefined;
      rv.returnNo = ret?.returnNo ?? '';
      rv.originalTaskNo = orig?.taskNo ?? '';
      rv.reason = ret?.reason ?? '';
    }

    const logisticsViews = logisticsAll.map((l) => ({
      id: l.id.toString(),
      logNo: l.logNo,
      direction: l.direction,
      dirLabel: DIR_LABEL[l.direction] ?? l.logTypeName,
      fromCode: l.fromWarehouseCode,
      fromName: l.fromWarehouseName,
      toCode: l.toWarehouseCode,
      toName: l.toWarehouseName,
      qty: l.qty,
      status: l.status,
      statusLabel: LOG_STATUS_LABEL[l.status] ?? l.status,
      rejectReason: l.rejectReason,
      taskId: l.taskId?.toString() ?? null,
      taskNo: l.taskId ? taskInfo.get(l.taskId)?.taskNo ?? '' : '',
      productName: l.productName,
      submittedAt: fmtIso(l.submittedAt),
      confirmedAt: fmtIso(l.confirmedAt),
      wmsStatus: l.wmsStatus,
      canResubmit: l.status === 'rejected',
    }));

    const wsCode = user.workshopCode ?? '';
    const wsName = WS_NAME[wsCode] ?? '';
    const completionDirName = wsCode === 'CHAO_HAN' ? '成品入库' : '完工入库';
    const completionTarget = warehouses.find((w) => w.code === FG_WH[wsCode]) ?? null;

    return {
      date,
      now: fmtIso(now),
      clockMin: nowMin,
      user: {
        id: user.id.toString(),
        name: user.name,
        employeeNo: user.employeeNo,
        workshopCode: wsCode,
        workshopName: wsName,
      },
      rules: {
        completionDir: completionDirName,
        completionTargetName: completionTarget?.name ?? '',
        warehouses: warehouses
          .filter((w) => !w.isVirtual && w.type !== '历史仓')
          .map((w) => ({ code: w.code, name: w.name, type: w.type })),
        products: products.map((p) => ({ code: p.materialCode, name: p.name })),
      },
      attendance: {
        status: shiftSt,
        statusLabel: shiftLabels[shiftSt],
        clockInAt: fmtIso(shift?.clockInAt ?? null),
        clockOutAt: fmtIso(shift?.clockOutAt ?? null),
        workSeconds: shift?.workSeconds ?? 0,
        restSeconds: shift?.restSeconds ?? 0,
      },
      tasks: taskViews,
      defectReports: defectViews,
      defectCodes: defectCodes.map((c) => ({ id: c.id.toString(), code: c.code, name: c.name })),
      logistics: logisticsViews,
      reworkTasks: reworkViews,
    };
  }
}