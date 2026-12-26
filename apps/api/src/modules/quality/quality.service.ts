import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type {
  DefectReport,
  FirstArticleInspection,
  Prisma,
  ProductionTask,
  WorkReport,
} from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { ClockService } from '../../common/clock.service';
import { AuthUser } from '../../common/auth/auth-user';
import {
  CreateInspectionDto,
  JudgeDefectDto,
  ReceiveDefectDto,
} from './dto/quality.dto';

type Tx = Prisma.TransactionClient;

const TZ_OFFSET_MS = 8 * 3600_000;
const WS_LABEL: Record<string, string> = { CHAO_HAN: '超焊', BAN_BAO: '板包' };
const WS_ORDER = ['超焊', '板包'];

const TASK_STATUS_LABEL: Record<string, string> = {
  pending_receive: '待接收',
  in_progress: '进行中',
  pending_report: '待总报',
  returned_todo: '已退回待改',
  completed: '已完成',
  cancelled: '已撤回',
  withdrawn: '已撤回',
};

const REPORT_STATUS_LABEL: Record<string, string> = {
  draft: '草稿',
  pending_leader_confirm: '待班组长确认',
  pending_stats_review: '待统计复核',
  reviewed: '已复核',
  returned: '已退回',
};

const DISPOSALS = ['调机整改', '停线整改', '返工重做', '更换首样', '其他'];
const REWORK_DESTS = ['返修区', '超焊返修工位', '板包返修工位'];
const SCRAP_DEST = '报废仓';
const RETURN_REASON = '退回并作废';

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
function fmtDateShort(d: Date | null | undefined): string {
  if (!d) return '';
  return shDate(d).toISOString().slice(5, 10);
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function str(v: unknown): string {
  return v == null ? '' : String(v).trim();
}

function cleanText(v: unknown, max: number, label: string): string {
  const s = str(v);
  if (s.length > max) throw new BadRequestException(`${label}不能超过 ${max} 字`);
  return s;
}

@Injectable()
export class QualityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  // ---------------------------------------------------------------------------
  // 总览（H5 / PC 共用）
  // ---------------------------------------------------------------------------
  async overview(_user: AuthUser): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const date = fmtDateShort(now);

    const [defectRows, taskRows, scheduleRows, userRows, reportRows, remarkRows, inspectionRows, recheckLogs] =
      await Promise.all([
        this.prisma.defectReport.findMany({
          where: { status: { in: ['pending_receive', 'pending_judge', 'judged', 'returned'] } },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        }),
        this.prisma.productionTask.findMany({ orderBy: [{ id: 'asc' }] }),
        this.prisma.productionSchedule.findMany(),
        this.prisma.sysUser.findMany(),
        this.prisma.workReport.findMany({ orderBy: [{ id: 'asc' }] }),
        this.prisma.workReportDefectLine.findMany({
          where: { defectReportId: { not: null } },
          orderBy: [{ id: 'asc' }],
        }),
        this.prisma.firstArticleInspection.findMany({
          where: { inspectionType: 'first' },
          orderBy: [{ inspectedAt: 'asc' }, { id: 'asc' }],
        }),
        this.prisma.operationLog.findMany({
          where: { module: 'quality', action: 'inspection_recheck', entityType: 'first_article_inspection' },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        }),
      ]);

    const taskById = new Map<string, ProductionTask>(taskRows.map((t) => [t.id.toString(), t]));
    const taskByNo = new Map<string, ProductionTask>(taskRows.map((t) => [t.taskNo, t]));
    const scheduleById = new Map<string, (typeof scheduleRows)[number]>(scheduleRows.map((s) => [s.id.toString(), s]));
    const userName = new Map<string, string>(userRows.map((u) => [u.id.toString(), u.name]));
    const reportById = new Map<string, WorkReport>(reportRows.map((r) => [r.id.toString(), r]));
    const latestReportByTask = new Map<string, WorkReport>();
    for (const r of reportRows) latestReportByTask.set(r.taskId.toString(), r);
    const remarkByDefect = new Map<string, string>();
    for (const line of remarkRows) {
      if (!line.defectReportId) continue;
      const key = line.defectReportId.toString();
      if (!remarkByDefect.has(key) && line.remark) remarkByDefect.set(key, line.remark);
    }

    const orderOfTask = (t: ProductionTask): string => {
      const s = scheduleById.get(t.scheduleId.toString());
      return s?.kingdeeOrderNo || s?.scheduleNo || t.taskNo;
    };

    const defects = defectRows.map((d) => this.toDefectView(d, {
      task: taskById.get(d.taskId.toString()),
      order: (() => {
        const t = taskById.get(d.taskId.toString());
        return t ? orderOfTask(t) : '';
      })(),
      report: (d.reportId ? reportById.get(d.reportId.toString()) : undefined) ?? latestReportByTask.get(d.taskId.toString()),
      ownerName: userName.get(d.ownerUserId.toString()) ?? '',
      userName,
      remark: remarkByDefect.get(d.id.toString()) ?? '',
      now,
    }));

    const tasks = taskRows
      .filter((t) => ['CHAO_HAN', 'BAN_BAO'].includes(t.workshopCode))
      .map((t) => ({
        id: t.taskNo,
        taskNo: t.taskNo,
        ws: WS_LABEL[t.workshopCode] ?? t.workshopCode,
        product: `${t.materialCode} ${t.productName}`,
        process: t.processName,
        smallProc: t.smallProc ?? '',
        order: orderOfTask(t),
        schedule: scheduleById.get(t.scheduleId.toString())?.scheduleNo ?? '',
        status: TASK_STATUS_LABEL[t.status] ?? t.status,
        rawStatus: t.status,
        taskStatus: t.status,
      }))
      .sort((a, b) => {
        const wi = WS_ORDER.indexOf(a.ws) - WS_ORDER.indexOf(b.ws);
        return wi !== 0 ? wi : a.id.localeCompare(b.id);
      });

    const rechecksByBase = new Map<string, Record<string, unknown>[]>();
    for (const log of recheckLogs) {
      if (!log.entityId) continue;
      const key = log.entityId.toString();
      const row = asRecord(log.detail);
      const list = rechecksByBase.get(key) ?? [];
      list.push({
        round: Number(row.round) || list.length + 2,
        kind: '复检',
        result: row.result === 'qualified' ? '合格' : '不合格',
        reason: str(row.reason),
        disposal: str(row.disposal),
        by: str(row.by) || log.userName || '',
        date: str(row.date),
        at: str(row.at),
      });
      rechecksByBase.set(key, list);
    }

    const inspections = inspectionRows.map((i) => this.toInspectionView(i, {
      task: taskById.get(i.taskId.toString()),
      ws: WS_LABEL[i.workshopCode] ?? i.workshopCode,
      userName,
      rechecks: rechecksByBase.get(i.id.toString()) ?? [],
    }));

    return {
      date,
      bizDate: shDate(now).toISOString().slice(0, 10),
      now: fmtHM(now),
      defects,
      inspections,
      tasks,
    };
  }

  private toDefectView(
    d: DefectReport,
    ctx: {
      task?: ProductionTask;
      order: string;
      report?: WorkReport;
      ownerName: string;
      userName: Map<string, string>;
      remark: string;
      now: Date;
    },
  ): Record<string, unknown> {
    const received = d.receivedAt != null;
    const t = ctx.task;
    let status = '待品质接收';
    if (d.status === 'judged') status = d.judgeResult === 'rework' ? '已判返修' : '已判报废';
    else if (d.status === 'returned') status = '已退回';

    let decision = '';
    if (d.status === 'judged') decision = d.judgeResult === 'rework' ? '返修' : '报废';
    else if (d.status === 'returned') decision = '退回';

    const judgeUserId = d.judgedBy ?? d.returnedBy;
    const judgeAt = d.judgedAt ?? d.returnedAt;
    const resolvedReport = ctx.report;
    return {
      id: d.id.toString(),
      no: d.defectNo,
      task: t?.taskNo ?? '',
      taskId: d.taskId.toString(),
      owner: ctx.ownerName,
      qty: d.qty,
      code: d.defectCodeName,
      note: ctx.remark || '',
      status,
      received,
      checkQty: received ? (d.receivedQty ?? d.qty) : null,
      checkNote: d.receiveDiffReason ?? '',
      receivedBy: d.receivedBy ? (ctx.userName.get(d.receivedBy.toString()) ?? '') : '',
      receivedAt: fmtHM(d.receivedAt),
      createdAt: fmtHM(d.createdAt),
      date: fmtDateShort(d.createdAt),
      waitMin: Math.max(0, Math.floor((ctx.now.getTime() - d.createdAt.getTime()) / 60000)),
      decision,
      to: d.status === 'returned' ? (d.disposition || RETURN_REASON) : (d.disposition ?? ''),
      fs: d.judgeNote ?? '',
      judgeQty: d.receivedQty ?? d.qty,
      judgeBy: judgeUserId ? (ctx.userName.get(judgeUserId.toString()) ?? '') : '',
      judgeAt: fmtHM(judgeAt),
      reportNo: resolvedReport?.reportNo ?? '',
      reportLocked: resolvedReport?.status === 'reviewed',
      reportStatus: resolvedReport ? (REPORT_STATUS_LABEL[resolvedReport.status] ?? resolvedReport.status) : '',
      // 任务展示字段（H5 / PC 卡片元信息）
      ws: t ? (WS_LABEL[t.workshopCode] ?? t.workshopCode) : '',
      product: t ? `${t.materialCode} ${t.productName}` : '未知产品',
      process: t?.processName ?? '—',
      smallProc: t?.smallProc ?? '',
      order: ctx.order,
    };
  }

  private toInspectionView(
    row: FirstArticleInspection,
    ctx: {
      task?: ProductionTask;
      ws: string;
      userName: Map<string, string>;
      rechecks: Record<string, unknown>[];
    },
  ): Record<string, unknown> {
    const firstBy = ctx.userName.get(row.inspectedBy.toString()) ?? '—';
    const attempts: Record<string, unknown>[] = [
      {
        round: 1,
        kind: '首检',
        result: row.result === 'qualified' ? '合格' : '不合格',
        reason: row.defectDesc ?? '',
        disposal: row.action ?? '',
        by: firstBy,
        date: fmtDateShort(row.inspectedAt),
        at: fmtHM(row.inspectedAt),
      },
      ...ctx.rechecks,
    ];
    const last = attempts[attempts.length - 1] ?? {};
    let status = '待复检';
    if (last.result === '合格') status = attempts.length > 1 ? '复检合格' : '首检合格';
    const t = ctx.task;
    return {
      id: row.id.toString(),
      no: row.inspectionNo,
      date: fmtDateShort(row.inspectedAt),
      task: t?.taskNo ?? '',
      ws: ctx.ws,
      product: t ? `${t.materialCode} ${t.productName}` : '',
      process: t?.processName ?? '—',
      smallProc: t?.smallProc ?? '',
      machine: t?.machineName ?? '',
      batch: row.batchNo,
      sampleQty: row.sampleQty || 1,
      inspector: str(last.by) || firstBy,
      note: '首样件检测',
      createdAt: fmtHM(row.inspectedAt),
      updatedAt: str(last.at) || fmtHM(row.checkedAt ?? row.inspectedAt),
      status,
      recheckCount: Math.max(0, attempts.length - 1),
      attempts,
    };
  }

  // ---------------------------------------------------------------------------
  // 次品接收核对
  // ---------------------------------------------------------------------------
  async receiveDefect(user: AuthUser, defectNo: string, dto: ReceiveDefectDto): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const d = await this.prisma.defectReport.findUnique({ where: { defectNo } });
    if (!d) throw new NotFoundException('次品单不存在');
    if (d.status === 'judged' || d.status === 'returned') {
      throw new BadRequestException('该单已处理，不能重复判定');
    }
    if (d.status === 'pending_judge' || d.receivedAt) {
      throw new BadRequestException('该单已接收核对，可直接判定');
    }
    if (d.status !== 'pending_receive') throw new BadRequestException('该单不在待接收状态');

    const rawQty = dto.checkQty;
    const q = typeof rawQty === 'number' ? rawQty : Number(String(rawQty ?? '').trim());
    if (!Number.isInteger(q) || q <= 0 || q > 999999) {
      throw new BadRequestException('核对数量必须为大于 0 的整数');
    }
    const note = cleanText(dto.checkNote, 200, '数量差异说明');
    if (q !== d.qty && !note) {
      throw new BadRequestException('核对数量与员工上报不一致，必须填写说明');
    }

    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.defectReport.updateMany({
        where: { id: d.id, status: 'pending_receive' },
        data: {
          status: 'pending_judge',
          receivedQty: q,
          receiveDiffReason: q !== d.qty ? note : note || null,
          receivedBy: user.id,
          receivedAt: now,
          version: { increment: 1 },
          updatedAt: now,
        },
      });
      if (changed.count === 0) throw new BadRequestException('该单已接收核对，可直接判定');
      await this.audit(
        tx,
        user,
        'defect_receive',
        'defect_report',
        d.id,
        d.defectNo,
        `品质接收核对 ${d.defectNo}：核对 ${q} 件（上报 ${d.qty} 件）`,
        { qty: d.qty, checkQty: q, diff: q - d.qty, checkNote: note },
      );
    });

    return this.overview(user);
  }

  // ---------------------------------------------------------------------------
  // 次品判定处置：返修 / 报废 / 退回
  // ---------------------------------------------------------------------------
  async judgeDefect(user: AuthUser, defectNo: string, dto: JudgeDefectDto): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const d = await this.prisma.defectReport.findUnique({ where: { defectNo } });
    if (!d) throw new NotFoundException('次品单不存在');
    if (d.status === 'judged' || d.status === 'returned') {
      throw new BadRequestException('该单已处理，不能重复判定');
    }
    if (d.status === 'pending_receive' || !d.receivedAt) {
      throw new BadRequestException('先接收并核对数量，再判定');
    }
    if (d.status !== 'pending_judge') throw new BadRequestException('该单不在待判定状态');

    const decision = str(dto.decision) || 'repair';
    if (!['repair', 'scrap', 'return'].includes(decision)) {
      throw new BadRequestException('判定处置方式不正确');
    }
    const fs = cleanText(dto.fs, 64, '飞书单号');
    let dest = '';
    if (decision === 'scrap') {
      dest = SCRAP_DEST;
    } else if (decision === 'repair') {
      dest = cleanText(dto.dest, 64, '返修去向');
      if (!dest) throw new BadRequestException('判返修必须选择去向');
      if (!REWORK_DESTS.includes(dest)) throw new BadRequestException('请选择有效的返修去向');
    }

    const resultPayload: Record<string, unknown> = {};
    await this.prisma.$transaction(async (tx) => {
      const task = await tx.productionTask.findUnique({ where: { id: d.taskId } });
      const report =
        (d.reportId ? await tx.workReport.findUnique({ where: { id: d.reportId } }) : null) ??
        (await tx.workReport.findFirst({ where: { taskId: d.taskId }, orderBy: [{ id: 'desc' }] }));
      const locked = report?.status === 'reviewed';

      if (decision === 'return' && locked) {
        throw new BadRequestException('关联报工单已复核封存，不能直接退回作废；请改判返修或报废');
      }

      const qcQty = d.receivedQty ?? d.qty;
      const qcDelta = qcQty - d.qty;

      if (decision === 'return') {
        const changed = await tx.defectReport.updateMany({
          where: { id: d.id, status: 'pending_judge' },
          data: {
            status: 'returned',
            judgeResult: null,
            disposition: RETURN_REASON,
            judgeNote: null,
            returnReason: RETURN_REASON,
            judgedBy: user.id,
            judgedAt: now,
            returnedBy: user.id,
            returnedAt: now,
            version: { increment: 1 },
            updatedAt: now,
          },
        });
        if (changed.count === 0) throw new BadRequestException('该单已处理，不能重复判定');

        if (task) {
          const newTaskDefect = Math.max(0, task.defectQty - d.qty);
          await tx.productionTask.update({
            where: { id: task.id },
            data: { defectQty: newTaskDefect, version: { increment: 1 }, updatedAt: now },
          });
          if (report) {
            const newHold = report.returnedHoldQty + d.qty;
            const qualifiedQty = Math.max(0, report.totalQty - newTaskDefect - newHold);
            await tx.workReport.update({
              where: { id: report.id },
              data: {
                defectQty: newTaskDefect,
                returnedHoldQty: newHold,
                qualifiedQty,
                version: { increment: 1 },
                updatedAt: now,
              },
            });
            resultPayload.reportSynced = true;
          }
          resultPayload.taskDefectQty = newTaskDefect;
          resultPayload.holdQty = report ? report.returnedHoldQty + d.qty : d.qty;
        }
        await this.audit(
          tx,
          user,
          'defect_return',
          'defect_report',
          d.id,
          d.defectNo,
          `品质退回作废 ${d.defectNo}：暂扣 ${d.qty} 件待重报`,
          { qty: d.qty, checkQty: qcQty, returnReason: RETURN_REASON, reportSynced: !!report },
        );
      } else {
        const judgeResult = decision === 'repair' ? 'rework' : 'scrap';
        const changed = await tx.defectReport.updateMany({
          where: { id: d.id, status: 'pending_judge' },
          data: {
            status: 'judged',
            judgeResult,
            disposition: dest,
            judgeNote: fs || null,
            judgedBy: user.id,
            judgedAt: now,
            version: { increment: 1 },
            updatedAt: now,
          },
        });
        if (changed.count === 0) throw new BadRequestException('该单已处理，不能重复判定');

        if (task) {
          const newTaskDefect = Math.max(0, task.defectQty + qcDelta);
          const data: Prisma.ProductionTaskUpdateInput = {
            defectQty: newTaskDefect,
            version: { increment: 1 },
            updatedAt: now,
          };
          if (decision === 'repair') data.reworkQty = { increment: qcQty };
          else data.scrapQty = { increment: qcQty };
          await tx.productionTask.update({ where: { id: task.id }, data });

          if (report && !locked) {
            const qualifiedQty = Math.max(0, report.totalQty - newTaskDefect - report.returnedHoldQty);
            await tx.workReport.update({
              where: { id: report.id },
              data: {
                defectQty: newTaskDefect,
                qualifiedQty,
                version: { increment: 1 },
                updatedAt: now,
              },
            });
            resultPayload.reportSynced = true;
          }
          resultPayload.taskDefectQty = newTaskDefect;
        }
        await this.audit(
          tx,
          user,
          decision === 'repair' ? 'defect_repair' : 'defect_scrap',
          'defect_report',
          d.id,
          d.defectNo,
          `${d.defectNo} 判${decision === 'repair' ? '返修' : '报废'}：核对 ${qcQty} 件，去向 ${dest}`,
          {
            qty: d.qty,
            checkQty: qcQty,
            qcDelta,
            decision,
            dest,
            fs,
            reportLocked: locked,
            reportSynced: !!resultPayload.reportSynced,
          },
        );
      }
      resultPayload.qty = qcQty;
      resultPayload.delta = qcDelta;
      resultPayload.decision = decision;
    });

    const ov = await this.overview(user);
    return { ...ov, lastJudge: resultPayload };
  }

  // ---------------------------------------------------------------------------
  // 首样件检测 / 复检
  // ---------------------------------------------------------------------------
  async createInspection(user: AuthUser, dto: CreateInspectionDto): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const dateShort = fmtDateShort(now);
    const bizDateValue = this.clock.bizDateValue(now);

    const taskNo = str(dto.task);
    if (!taskNo) throw new BadRequestException('请选择检测任务');
    const task = await this.prisma.productionTask.findUnique({ where: { taskNo } });
    if (!task) throw new BadRequestException('请选择检测任务');
    if (!['CHAO_HAN', 'BAN_BAO'].includes(task.workshopCode)) {
      throw new BadRequestException('首样件检测仅支持超焊/板包任务');
    }
    if (task.status === 'cancelled' || task.status === 'withdrawn') {
      throw new BadRequestException('已撤回/已取消任务不能登记首样件检测');
    }

    const schedule = await this.prisma.productionSchedule.findUnique({ where: { id: task.scheduleId } });
    const order = schedule?.kingdeeOrderNo || schedule?.scheduleNo || task.taskNo;
    const batchNo = `${order}-${dateShort}`;

    const rawRes = str(dto.result);
    const result =
      rawRes === '合格' || rawRes === 'ok'
        ? 'qualified'
        : rawRes === '不合格' || rawRes === 'ng'
          ? 'unqualified'
          : '';
    if (!result) throw new BadRequestException('请选择首样判定结果（合格 / 不合格）');

    const reason = cleanText(dto.reason, 255, '不良描述 / 原因');
    const disposal = cleanText(dto.disposal, 32, '处置措施');
    if (result === 'unqualified') {
      if (!reason) throw new BadRequestException('判定不合格必须填写不良描述 / 原因');
      if (!disposal) throw new BadRequestException('判定不合格必须选择处置措施');
      if (!DISPOSALS.includes(disposal)) throw new BadRequestException('请选择有效的处置措施');
    }

    const existing = await this.prisma.firstArticleInspection.findFirst({
      where: { taskId: task.id, batchNo, inspectionType: 'first' },
      orderBy: [{ id: 'asc' }],
    });
    let existingStatus: 'passed' | 'pending_recheck' | null = null;
    if (existing) {
      const recheckLog = await this.prisma.operationLog.findFirst({
        where: {
          module: 'quality',
          action: 'inspection_recheck',
          entityType: 'first_article_inspection',
          entityId: existing.id,
        },
        orderBy: [{ id: 'desc' }],
      });
      const lastRecheckResult = recheckLog ? str(asRecord(recheckLog.detail).result) : '';
      if (lastRecheckResult === 'qualified') existingStatus = 'passed';
      else if (lastRecheckResult === 'unqualified') existingStatus = 'pending_recheck';
      else existingStatus = existing.status === 'passed' ? 'passed' : 'pending_recheck';
    }

    if (existing && existingStatus === 'passed') {
      throw new BadRequestException(`该任务今日已首检合格（${existing.inspectionNo}），无需重复登记`);
    }

    const isRecheck = existingStatus === 'pending_recheck';
    let sampleQty = 1;
    if (!isRecheck) {
      const rawSample = typeof dto.sampleQty === 'number' ? dto.sampleQty : Number(String(dto.sampleQty ?? '').trim());
      if (!Number.isInteger(rawSample) || rawSample <= 0 || rawSample > 999999) {
        throw new BadRequestException('首样件数必须为大于 0 的整数');
      }
      sampleQty = rawSample;
    } else if (existing) {
      sampleQty = existing.sampleQty || 1;
    }

    let action: Record<string, unknown> = {};
    await this.prisma.$transaction(async (tx) => {
      if (isRecheck && existing) {
        const round = existing.recheckCount + 2;
        const nextCount = existing.recheckCount + 1;
        // 首检原始行保留首次判定与原因/处置，复检明细写入 operation_log 作为 attempts 历史
        const updated = await tx.firstArticleInspection.updateMany({
          where: { id: existing.id, status: 'pending_recheck' },
          data: {
            status: result === 'qualified' ? 'passed' : 'pending_recheck',
            recheckCount: nextCount,
            checkedBy: user.id,
            checkedAt: now,
          },
        });
        if (updated.count === 0) {
          throw new BadRequestException(`该任务今日已首检合格（${existing.inspectionNo}），无需重复登记`);
        }
        await tx.operationLog.create({
          data: {
            userId: user.id,
            userName: user.name,
            roleCode: user.roleCode,
            workshopCode: task.workshopCode,
            module: 'quality',
            action: 'inspection_recheck',
            entityType: 'first_article_inspection',
            entityId: existing.id,
            entityNo: existing.inspectionNo,
            summary: `首样复检 ${existing.inspectionNo} 第 ${round} 次：${result === 'qualified' ? '合格' : `不合格（${disposal}）`}`,
            detail: {
              round,
              kind: '复检',
              result,
              reason: result === 'unqualified' ? reason : '',
              disposal: result === 'unqualified' ? disposal : '',
              by: user.name,
              date: dateShort,
              at: fmtHM(now),
              bizDate: bizDateValue.toISOString().slice(0, 10),
            } as Prisma.InputJsonValue,
          },
        });
        action = { no: existing.inspectionNo, recheck: true, round, result };
      } else {
        const inspectionNo = await this.nextInspectionNo(tx);
        const created = await tx.firstArticleInspection.create({
          data: {
            inspectionNo,
            taskId: task.id,
            scheduleId: task.scheduleId,
            workshopCode: task.workshopCode,
            batchNo,
            inspectionType: 'first',
            sampleQty,
            result,
            defectDesc: result === 'unqualified' ? reason : null,
            action: result === 'unqualified' ? disposal : null,
            status: result === 'qualified' ? 'passed' : 'pending_recheck',
            recheckCount: 0,
            inspectedBy: user.id,
            inspectedAt: now,
            createdAt: now,
          },
        });
        await tx.operationLog.create({
          data: {
            userId: user.id,
            userName: user.name,
            roleCode: user.roleCode,
            workshopCode: task.workshopCode,
            module: 'quality',
            action: 'inspection_create',
            entityType: 'first_article_inspection',
            entityId: created.id,
            entityNo: inspectionNo,
            summary: `首样件检测 ${inspectionNo}：${result === 'qualified' ? '首检合格' : `不合格，转待复检（${disposal}）`}`,
            detail: {
              task: task.taskNo,
              batchNo,
              sampleQty,
              result,
              reason: result === 'unqualified' ? reason : '',
              disposal: result === 'unqualified' ? disposal : '',
              by: user.name,
              date: dateShort,
              at: fmtHM(now),
            } as Prisma.InputJsonValue,
          },
        });
        action = { no: inspectionNo, recheck: false, round: 1, result };
      }
    });

    const ov = await this.overview(user);
    return { ...ov, lastInspection: action };
  }

  private async nextInspectionNo(tx: Tx): Promise<string> {
    const rows = await tx.firstArticleInspection.findMany({
      where: { inspectionNo: { startsWith: 'FX-' } },
      select: { inspectionNo: true },
    });
    let max = 0;
    for (const row of rows) {
      const seq = Number(row.inspectionNo.slice(3));
      if (Number.isFinite(seq) && seq > max) max = seq;
    }
    return `FX-${String(max + 1).padStart(4, '0')}`;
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
        module: 'quality',
        action,
        entityType,
        entityId,
        entityNo,
        summary,
        detail: detail === undefined ? undefined : (detail as Prisma.InputJsonValue),
      },
    });
  }
}