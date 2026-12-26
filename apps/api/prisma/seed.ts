/**
 * MES v0.5 演示种子（仅开发/沙盒）
 * 对应原型 reference/MES主链原型-v0.5.html seed()：业务日 2026-12-15，演示时钟 09:00（Asia/Shanghai）
 * 运行：pnpm --filter @mes-v05/api prisma:seed
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

// ---------- 安全护栏：只允许写入 mes_v05 / mes_v05_test ----------
function parseDbName(url: string): string {
  const m = /^mysql:\/\/[^/]+\/([^?]+)/.exec(url);
  if (!m) throw new Error('无法解析 DATABASE_URL 中的库名');
  return m[1];
}
const dbName = parseDbName(process.env.DATABASE_URL ?? '');
if (!['mes_v05', 'mes_v05_test'].includes(dbName)) {
  throw new Error(`拒绝执行演示 seed：当前库为 ${dbName}，仅允许 mes_v05 / mes_v05_test`);
}
if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_SEED !== 'true') {
  throw new Error('拒绝在生产环境执行演示 seed（如确需执行请显式设置 ALLOW_DEMO_SEED=true）');
}

// ---------- 时间辅助 ----------
const BIZ_DATE = new Date('2026-12-15T00:00:00.000Z'); // @db.Date（仅日期）
const at = (hhmmss: string): Date => new Date(`2026-12-15T${hhmmss}+08:00`);

type RoleCode = 'worker' | 'leader' | 'quality' | 'warehouse' | 'statistician' | 'manager' | 'admin';

async function main(): Promise<void> {
  console.log(`[seed] 目标库：${dbName}，开始清空演示表…`);

  // 清空顺序：子表 → 父表（无物理外键，按业务依赖排列）
  const cleanups = [
    prisma.exportLog, prisma.idempotencyRecord, prisma.masterChangeLog, prisma.operationLog,
    prisma.exceptionRecord, prisma.reworkTask, prisma.returnOrder,
    prisma.wmsExportRecord, prisma.wmsEntryLine, prisma.wmsEntryBatch, prisma.materialLogistics,
    prisma.firstArticleInspection, prisma.defectReport, prisma.workReportReturnLog,
    prisma.workReportEditLog, prisma.workReportDefectLine, prisma.workReportHourly, prisma.workReport,
    prisma.attendanceSegment, prisma.attendanceShift, prisma.taskLog, prisma.productionTask,
    prisma.scheduleLog, prisma.productionSchedule, prisma.kingdeeSyncRun, prisma.kingdeeOrderCache, prisma.kingdeeWorkOrderCache,
    prisma.smallProcessRecent, prisma.exceptionCode, prisma.defectCode, prisma.warehouse,
    prisma.machineLine, prisma.processProduct, prisma.process, prisma.product,
    prisma.sysSession, prisma.sysUser, prisma.workshop,
  ];
  for (const model of cleanups) await model.deleteMany();

  // ---------- 车间 ----------
  const wsCh = await prisma.workshop.create({ data: { code: 'CHAO_HAN', name: '超焊车间', enabled: true, sortNo: 1 } });
  const wsBb = await prisma.workshop.create({ data: { code: 'BAN_BAO', name: '板包车间', enabled: true, sortNo: 2 } });

  // ---------- 用户 ----------
  const userSeed: Array<{ employeeNo: string; name: string; roleCode: RoleCode; workshopCode: string | null; allWorkshops?: boolean }> = [
    { employeeNo: '1024', name: '李四', roleCode: 'worker', workshopCode: 'CHAO_HAN' },
    { employeeNo: '1025', name: '王五', roleCode: 'worker', workshopCode: 'BAN_BAO' },
    { employeeNo: '1026', name: '陈明', roleCode: 'worker', workshopCode: 'CHAO_HAN' },
    { employeeNo: '1027', name: '周强', roleCode: 'worker', workshopCode: 'CHAO_HAN' },
    { employeeNo: '1028', name: '黄伟', roleCode: 'worker', workshopCode: 'CHAO_HAN' },
    { employeeNo: '1029', name: '刘洋', roleCode: 'worker', workshopCode: 'BAN_BAO' },
    { employeeNo: '1030', name: '周敏', roleCode: 'worker', workshopCode: 'BAN_BAO' },
    { employeeNo: '1031', name: '何军', roleCode: 'worker', workshopCode: 'BAN_BAO' },
    { employeeNo: '2001', name: '张三', roleCode: 'leader', workshopCode: 'CHAO_HAN' },
    { employeeNo: '2002', name: '郑十', roleCode: 'leader', workshopCode: 'BAN_BAO' },
    { employeeNo: '3001', name: '孙七', roleCode: 'quality', workshopCode: null, allWorkshops: true },
    { employeeNo: '3002', name: '吴九', roleCode: 'warehouse', workshopCode: null, allWorkshops: true },
    { employeeNo: '3003', name: '赵六', roleCode: 'statistician', workshopCode: null, allWorkshops: true },
    { employeeNo: '3004', name: '周八', roleCode: 'manager', workshopCode: null, allWorkshops: true },
    { employeeNo: '9001', name: '系统管理员', roleCode: 'admin', workshopCode: null, allWorkshops: true },
  ];
  const users: Record<string, { id: bigint; name: string }> = {};
  for (const u of userSeed) {
    const row = await prisma.sysUser.create({
      data: {
        employeeNo: u.employeeNo,
        name: u.name,
        roleCode: u.roleCode,
        workshopCode: u.workshopCode,
        allWorkshops: u.allWorkshops ?? false,
        enabled: true,
        createdAt: at('08:00:00'),
        updatedAt: at('08:00:00'),
      },
    });
    users[u.employeeNo] = { id: row.id, name: row.name };
  }

  // ---------- 产品 ----------
  const adminId = users['9001'].id;
  const p1 = await prisma.product.create({
    data: { materialCode: 'P1', name: '水路板', spec: '标准', unit: '件', source: 'kingdee', enabled: true, createdBy: adminId, createdAt: at('08:00:00'), updatedAt: at('08:00:00') },
  });
  const p2 = await prisma.product.create({
    data: { materialCode: 'P2', name: '水路板 Pro', spec: '加强', unit: '件', source: 'kingdee', enabled: true, createdBy: adminId, createdAt: at('08:00:00'), updatedAt: at('08:00:00') },
  });

  // ---------- 机台/线体 ----------
  const machineKey = (ws: string, code: string) => `${ws}:${code}`;
  const machines: Record<string, { id: bigint; code: string; name: string }> = {};
  for (let i = 1; i <= 25; i++) {
    const code = `HJ-${String(i).padStart(2, '0')}`;
    const row = await prisma.machineLine.create({
      data: { workshopCode: 'CHAO_HAN', code, name: `超焊机 ${i} 号`, lineType: '超焊线', enabled: true, sortNo: i * 10, createdAt: at('08:00:00'), updatedAt: at('08:00:00') },
    });
    machines[machineKey('CHAO_HAN', code)] = { id: row.id, code: row.code, name: row.name };
  }
  for (let i = 1; i <= 30; i++) {
    const code = `BB-${String(i).padStart(2, '0')}`;
    const row = await prisma.machineLine.create({
      data: { workshopCode: 'BAN_BAO', code, name: `板包线 ${i} 号`, lineType: '板包线', enabled: true, sortNo: i * 10, createdAt: at('08:00:00'), updatedAt: at('08:00:00') },
    });
    machines[machineKey('BAN_BAO', code)] = { id: row.id, code: row.code, name: row.name };
  }

  // ---------- 工序字典 ----------
  const processSeed: Array<{ ws: string; code: string; name: string; std: number; machine: string; enabled: boolean; seq: number }> = [
    { ws: 'CHAO_HAN', code: 'CH2', name: '两分端盖超焊', std: 125, machine: 'HJ-01', enabled: true, seq: 10 },
    { ws: 'CHAO_HAN', code: 'CH3', name: '三分端盖超焊', std: 110, machine: 'HJ-01', enabled: true, seq: 20 },
    { ws: 'CHAO_HAN', code: 'YD', name: '压堵头', std: 180, machine: 'HJ-01', enabled: true, seq: 30 },
    { ws: 'CHAO_HAN', code: 'QD', name: '敲端盖', std: 200, machine: 'HJ-01', enabled: true, seq: 40 },
    { ws: 'BAN_BAO', code: 'ZP', name: '装配', std: 150, machine: 'BB-01', enabled: true, seq: 10 },
    { ws: 'BAN_BAO', code: 'JY', name: '质检', std: 200, machine: 'BB-01', enabled: true, seq: 20 },
    { ws: 'BAN_BAO', code: 'QJ', name: '清洁打包', std: 200, machine: 'BB-02', enabled: true, seq: 30 },
    { ws: 'BAN_BAO', code: 'SKO', name: '上卡爪O型圈', std: 150, machine: 'BB-01', enabled: false, seq: 110 },
    { ws: 'BAN_BAO', code: 'ZPD', name: '组装转盘固定座打螺丝', std: 160, machine: 'BB-01', enabled: false, seq: 120 },
    { ws: 'BAN_BAO', code: 'DLS', name: '打螺丝', std: 170, machine: 'BB-01', enabled: false, seq: 130 },
    { ws: 'BAN_BAO', code: 'JGDB', name: '激光打标', std: 180, machine: 'BB-01', enabled: false, seq: 140 },
    { ws: 'BAN_BAO', code: 'ZPTQ', name: '转盘套圈', std: 170, machine: 'BB-01', enabled: false, seq: 150 },
    { ws: 'BAN_BAO', code: 'JCQC', name: '检测贴QC标', std: 200, machine: 'BB-01', enabled: false, seq: 160 },
    { ws: 'BAN_BAO', code: 'CXQJ', name: '吹洗清洁贴标装箱', std: 190, machine: 'BB-02', enabled: false, seq: 170 },
    { ws: 'BAN_BAO', code: 'CS', name: '吹水', std: 210, machine: 'BB-02', enabled: false, seq: 180 },
    { ws: 'BAN_BAO', code: 'DZ', name: '总打包', std: 200, machine: 'BB-02', enabled: false, seq: 190 },
  ];
  const procs: Record<string, { id: bigint; code: string; name: string }> = {};
  for (const p of processSeed) {
    const m = machines[machineKey(p.ws, p.machine)];
    const row = await prisma.process.create({
      data: {
        processCode: p.code,
        name: p.name,
        workshopCode: p.ws,
        defaultMachineId: m.id,
        standardCapacity: p.std,
        allProducts: true,
        enabled: p.enabled,
        sortNo: p.seq,
        createdAt: at('08:00:00'),
        updatedAt: at('08:00:00'),
      },
    });
    procs[`${p.ws}:${p.code}`] = { id: row.id, code: row.code, name: row.name };
  }

  // ---------- 仓库（10 节点：8 启用 + 2 历史） ----------
  const warehouseSeed: Array<{ code: string; name: string; type: string; isVirtual?: boolean; enabled: boolean; sortNo: number; note: string }> = [
    { code: 'WH-WELD', name: '焊接车间仓', type: '车间仓', enabled: true, sortNo: 10, note: 'MES 用名；原材料/焊接件来源。WMS 侧虚拟仓仍叫“超焊车间仓”，第一版导出保留 MES 原仓名，由仓储人工对应' },
    { code: 'WH-INJ', name: '注塑车间仓', type: '车间仓', enabled: true, sortNo: 20, note: '注塑领料调出仓；MES 原始仓名。不新增注塑车间角色/班组/工序' },
    { code: 'WH-HJ-LINE', name: '超焊线边仓', type: '线边仓', enabled: true, sortNo: 30, note: '超焊工位来料/待加工暂存节点；不做库存结存' },
    { code: 'WH-HJ-FG', name: '超焊成品仓', type: '车间成品仓', enabled: true, sortNo: 40, note: '超焊完工成品节点，也是板包领料来源' },
    { code: 'WH-BB-LINE', name: '板包线边仓', type: '线边仓', enabled: true, sortNo: 50, note: '板包工位来料/待加工暂存节点；按虚拟线边仓只记流水，不做库存结存' },
    { code: 'WH-BB-FG', name: '板包成品仓', type: '车间成品仓', enabled: true, sortNo: 60, note: '板包完工成品节点' },
    { code: 'WH-FG', name: '成品仓', type: '成品仓', enabled: true, sortNo: 70, note: '最终成品入库节点' },
    { code: 'WH-WIP', name: '车间在制', type: '虚拟节点', isVirtual: true, enabled: true, sortNo: 80, note: '任务口径虚拟在制节点；不作为手工物流调出/调入仓选择' },
    { code: 'WH-HJ-SEMI', name: '超焊半成品仓', type: '历史仓', enabled: false, sortNo: 90, note: '旧演示仓名，仅保留历史流水，新单据默认使用“超焊线边仓”' },
    { code: 'WH-BB-SEMI', name: '板包半成品仓', type: '历史仓', enabled: false, sortNo: 100, note: '旧演示仓名，仅保留历史流水，新单据默认使用“板包线边仓”' },
  ];
  const whs: Record<string, { code: string; name: string }> = {};
  for (const w of warehouseSeed) {
    const row = await prisma.warehouse.create({
      data: { code: w.code, name: w.name, type: w.type, isVirtual: w.isVirtual ?? false, enabled: w.enabled, note: w.note, sortNo: w.sortNo, createdAt: at('08:00:00'), updatedAt: at('08:00:00') },
    });
    whs[w.code] = { code: row.code, name: row.name };
  }

  // ---------- 不良代码 / 异常代码 ----------
  const defectSeed = [
    { code: 'QX', name: '虚焊', type: '品质', sortNo: 10 },
    { code: 'LH', name: '漏焊', type: '品质', sortNo: 20 },
    { code: 'QP', name: '缺件', type: '品质', sortNo: 30 },
    { code: 'WM', name: '外观', type: '品质', sortNo: 40 },
    { code: 'QT', name: '其他', type: '其他', sortNo: 50 },
  ];
  const defects: Record<string, { id: bigint; code: string; name: string }> = {};
  for (const d of defectSeed) {
    const row = await prisma.defectCode.create({ data: { ...d, enabled: true, createdAt: at('08:00:00'), updatedAt: at('08:00:00') } });
    defects[d.code] = { id: row.id, code: row.code, name: row.name };
  }
  const exCodeSeed = [
    { code: 'STOP', name: '停机', sortNo: 10 },
    { code: 'CHG', name: '换型', sortNo: 20 },
    { code: 'LACK', name: '缺料', sortNo: 30 },
    { code: 'QUAL', name: '品质异常', sortNo: 40 },
    { code: 'OTHER', name: '其他', sortNo: 50 },
  ];
  const exCodes: Record<string, { id: bigint; name: string }> = {};
  for (const e of exCodeSeed) {
    const row = await prisma.exceptionCode.create({ data: { ...e, enabled: true, createdAt: at('08:00:00'), updatedAt: at('08:00:00') } });
    exCodes[e.code] = { id: row.id, name: row.name };
  }

  // ---------- 板包小工序常用词 ----------
  await prisma.smallProcessRecent.createMany({
    data: [
      { workshopCode: 'BAN_BAO', bigProcessCode: 'ZP', displayName: '上卡爪O型圈', normalizedName: '上卡爪o型圈', useCount: 1, lastUsedAt: at('08:00:00'), updatedAt: at('08:00:00') },
      { workshopCode: 'BAN_BAO', bigProcessCode: 'JY', displayName: '检测贴QC标', normalizedName: '检测贴qc标', useCount: 1, lastUsedAt: at('08:10:00'), updatedAt: at('08:10:00') },
    ],
  });

  // ---------- 金蝶缓存与同步批次 ----------
  const orderSeed = [
    { orderNo: 'W001', product: p1, ws: 'CHAO_HAN', planned: 500, completed: 300, remaining: 200, due: '2026-12-18', planStart: '08:00:00', planFinish: '18:00:00', protoStatus: '生产中' },
    { orderNo: 'W002', product: p1, ws: 'BAN_BAO', planned: 300, completed: 120, remaining: 180, due: '2026-12-19', planStart: '08:00:00', planFinish: '18:00:00', protoStatus: '生产中' },
    { orderNo: 'W003', product: p2, ws: 'CHAO_HAN', planned: 200, completed: 0, remaining: 200, due: '2026-12-22', planStart: '09:00:00', planFinish: '18:00:00', protoStatus: '待排产' },
  ];
  for (const o of orderSeed) {
    const lineKey = `${o.orderNo}::ROW1`;
    const dueDate = new Date(`${o.due}T00:00:00.000Z`);
    await prisma.kingdeeOrderCache.create({
      data: {
        orderNo: o.orderNo,
        materialCode: o.product.materialCode,
        materialName: o.product.name,
        workshopCode: o.ws,
        plannedQty: o.planned,
        completedQty: o.completed,
        remainingQty: o.remaining,
        orderStatus: 'open',
        dueDate,
        planStartAt: at(o.planStart),
        planFinishAt: at(o.planFinish),
        rawPayload: { source: 'seed-demo', protoStatus: o.protoStatus },
        syncedAt: at('09:00:00'),
        updatedAt: at('09:00:00'),
      },
    });
    await prisma.kingdeeWorkOrderCache.create({
      data: {
        lineKey,
        billNo: o.orderNo,
        rowId: 'ROW1',
        bizDate: dueDate,
        materialCode: o.product.materialCode,
        materialName: o.product.name,
        spec: o.product.spec,
        unit: '件',
        workshopName: o.ws === 'CHAO_HAN' ? '超声焊车间' : '板包装车间',
        workshopCode: o.ws,
        plannedQty: o.planned,
        completedQty: o.completed,
        docStatus: 'C',
        bizStatus: o.protoStatus === '待排产' ? '1' : '3',
        dueDate,
        planStartAt: at(o.planStart),
        planFinishAt: at(o.planFinish),
        rawPayload: { source: 'seed-demo', protoStatus: o.protoStatus },
        syncedAt: at('09:00:00'),
        updatedAt: at('09:00:00'),
      },
    });
  }
  await prisma.kingdeeSyncRun.create({
    data: {
      runNo: 'KS-20261215-001', triggerType: 'scheduled', resource: 'order', status: 'success',
      totalCount: 3, successCount: 3, failedCount: 0, startedAt: at('09:00:00'), finishedAt: at('09:00:02'), createdAt: at('09:00:00'),
    },
  });

  // ---------- 排产单 ----------
  const zhang = users['2001'];
  const zheng = users['2002'];
  const s1 = await prisma.productionSchedule.create({
    data: {
      scheduleNo: 'PS-20261215-01', productId: p1.id, materialCode: p1.materialCode, productName: p1.name, spec: p1.spec,
      workshopCode: 'CHAO_HAN', qty: 500, dueDate: new Date('2026-12-18T00:00:00.000Z'), kingdeeOrderNo: 'W001', kingdeeLineKey: 'W001::ROW1',
      status: 'in_progress', priority: 0, source: 'kingdee', createdBy: zhang.id, issuedBy: zhang.id, issuedAt: at('08:00:00'),
      receivedBy: zhang.id, receivedAt: at('08:05:00'), createdAt: at('08:00:00'), updatedAt: at('08:05:00'),
    },
  });
  const s2 = await prisma.productionSchedule.create({
    data: {
      scheduleNo: 'PS-20261215-02', productId: p1.id, materialCode: p1.materialCode, productName: p1.name, spec: p1.spec,
      workshopCode: 'BAN_BAO', qty: 300, dueDate: new Date('2026-12-19T00:00:00.000Z'), kingdeeOrderNo: 'W002', kingdeeLineKey: 'W002::ROW1',
      status: 'in_progress', priority: 0, source: 'kingdee', createdBy: zheng.id, issuedBy: zheng.id, issuedAt: at('08:00:00'),
      receivedBy: zheng.id, receivedAt: at('08:06:00'), createdAt: at('08:00:00'), updatedAt: at('08:06:00'),
    },
  });
  const s3 = await prisma.productionSchedule.create({
    data: {
      scheduleNo: 'PS-20261215-03', productId: p2.id, materialCode: p2.materialCode, productName: p2.name, spec: p2.spec,
      workshopCode: 'CHAO_HAN', qty: 200, dueDate: new Date('2026-12-22T00:00:00.000Z'), kingdeeOrderNo: 'W003', kingdeeLineKey: 'W003::ROW1',
      status: 'pending_receive', priority: 0, source: 'kingdee', createdBy: zhang.id, issuedBy: zhang.id, issuedAt: at('09:00:00'),
      createdAt: at('09:00:00'), updatedAt: at('09:00:00'),
    },
  });
  const scheduleLogs = [
    { scheduleId: s1.id, action: 'issue', fromStatus: 'draft', toStatus: 'pending_receive', operatorId: zhang.id, operatorRole: 'leader', createdAt: at('08:00:00') },
    { scheduleId: s1.id, action: 'receive', fromStatus: 'pending_receive', toStatus: 'received', operatorId: zhang.id, operatorRole: 'leader', createdAt: at('08:05:00') },
    { scheduleId: s2.id, action: 'issue', fromStatus: 'draft', toStatus: 'pending_receive', operatorId: zheng.id, operatorRole: 'leader', createdAt: at('08:00:00') },
    { scheduleId: s2.id, action: 'receive', fromStatus: 'pending_receive', toStatus: 'received', operatorId: zheng.id, operatorRole: 'leader', createdAt: at('08:06:00') },
    { scheduleId: s3.id, action: 'issue', fromStatus: 'draft', toStatus: 'pending_receive', operatorId: zhang.id, operatorRole: 'leader', createdAt: at('09:00:00') },
  ];
  await prisma.scheduleLog.createMany({ data: scheduleLogs });

  // ---------- 生产任务 ----------
  const li = users['1024'];
  const wang = users['1025'];
  const mHJ01 = machines[machineKey('CHAO_HAN', 'HJ-01')];
  const mBB01 = machines[machineKey('BAN_BAO', 'BB-01')];
  const t1 = await prisma.productionTask.create({
    data: {
      taskNo: 'T-001', scheduleId: s1.id, workshopCode: 'CHAO_HAN', productId: p1.id, materialCode: p1.materialCode, productName: p1.name,
      processId: procs['CHAO_HAN:CH2'].id, processCode: 'CH2', processName: procs['CHAO_HAN:CH2'].name,
      assigneeId: li.id, assigneeName: li.name, machineLineId: mHJ01.id, machineCode: mHJ01.code, machineName: mHJ01.name,
      plannedQty: 300, status: 'pending_receive', assignedBy: zhang.id, assignedAt: at('08:05:00'),
      createdAt: at('08:05:00'), updatedAt: at('08:05:00'),
    },
  });
  const t2 = await prisma.productionTask.create({
    data: {
      taskNo: 'T-002', scheduleId: s2.id, workshopCode: 'BAN_BAO', productId: p1.id, materialCode: p1.materialCode, productName: p1.name,
      processId: procs['BAN_BAO:ZP'].id, processCode: 'ZP', processName: procs['BAN_BAO:ZP'].name,
      smallProc: '上卡爪O型圈', smallProcNorm: '上卡爪o型圈',
      assigneeId: wang.id, assigneeName: wang.name, machineLineId: mBB01.id, machineCode: mBB01.code, machineName: mBB01.name,
      plannedQty: 150, reportedQty: 120, defectQty: 1, totalReportQty: 120, oweQty: 30, oweReason: '来料批次不足',
      status: 'completed', assignedBy: zheng.id, assignedAt: at('08:00:00'), startedAt: at('08:00:00'), endedAt: at('09:00:00'), completedAt: at('09:00:00'),
      createdAt: at('08:00:00'), updatedAt: at('09:00:00'),
    },
  });
  const t3 = await prisma.productionTask.create({
    data: {
      taskNo: 'T-003', scheduleId: s2.id, workshopCode: 'BAN_BAO', productId: p1.id, materialCode: p1.materialCode, productName: p1.name,
      processId: procs['BAN_BAO:JY'].id, processCode: 'JY', processName: procs['BAN_BAO:JY'].name,
      smallProc: '检测贴QC标', smallProcNorm: '检测贴qc标',
      assigneeId: wang.id, assigneeName: wang.name, machineLineId: mBB01.id, machineCode: mBB01.code, machineName: mBB01.name,
      plannedQty: 50, status: 'pending_receive', assignedBy: zheng.id, assignedAt: at('08:10:00'),
      createdAt: at('08:10:00'), updatedAt: at('08:10:00'),
    },
  });
  await prisma.taskLog.createMany({
    data: [
      { taskId: t1.id, action: 'dispatch', operatorId: zhang.id, operatorRole: 'leader', toStatus: 'pending_receive', qty: 300, createdAt: at('08:05:00') },
      { taskId: t2.id, action: 'dispatch', operatorId: zheng.id, operatorRole: 'leader', toStatus: 'pending_receive', qty: 150, createdAt: at('08:00:00') },
      { taskId: t2.id, action: 'start', operatorId: wang.id, operatorRole: 'worker', fromStatus: 'pending_receive', toStatus: 'in_progress', createdAt: at('08:00:00') },
      { taskId: t2.id, action: 'end', operatorId: wang.id, operatorRole: 'worker', fromStatus: 'in_progress', toStatus: 'pending_report', createdAt: at('09:00:00') },
      { taskId: t2.id, action: 'submit_report', operatorId: wang.id, operatorRole: 'worker', toStatus: 'completed', qty: 120, reason: '来料批次不足', createdAt: at('09:00:00') },
      { taskId: t3.id, action: 'dispatch', operatorId: zheng.id, operatorRole: 'leader', toStatus: 'pending_receive', qty: 50, createdAt: at('08:10:00') },
    ],
  });

  // ---------- 王五出勤（08:00–09:00 已下班） ----------
  const shift = await prisma.attendanceShift.create({
    data: {
      userId: wang.id, bizDate: BIZ_DATE, workshopCode: 'BAN_BAO', status: 'off_duty',
      clockInAt: at('08:00:00'), clockOutAt: at('09:00:00'), workSeconds: 3600, restSeconds: 0,
      createdAt: at('08:00:00'), updatedAt: at('09:00:00'),
    },
  });
  await prisma.attendanceSegment.create({
    data: { shiftId: shift.id, type: 'work', startAt: at('08:00:00'), endAt: at('09:00:00'), createdAt: at('08:00:00') },
  });

  // ---------- 报工 BG-0001（T-002 王五 120 件，待班组长确认） ----------
  const report = await prisma.workReport.create({
    data: {
      reportNo: 'BG-0001', taskId: t2.id, scheduleId: s2.id, workshopCode: 'BAN_BAO', ownerUserId: wang.id, ownerRole: 'worker',
      reportDate: BIZ_DATE, totalQty: 120, defectQty: 1, returnedHoldQty: 0, qualifiedQty: 119, hourlyTotalQty: 120,
      workHours: 1.0, status: 'pending_leader_confirm', source: 'normal', submittedAt: at('09:00:00'),
      createdAt: at('08:00:00'), updatedAt: at('09:00:00'),
    },
  });
  const hourly = await prisma.workReportHourly.create({
    data: { reportId: report.id, taskId: t2.id, reportDate: BIZ_DATE, hourSlot: 8, qty: 120, createdBy: wang.id, updatedAt: at('09:00:00') },
  });

  // ---------- 次品 CP-0001（随 BG-0001 小时行 08 时段提交，待品质接收） ----------
  const defect = await prisma.defectReport.create({
    data: {
      defectNo: 'CP-0001', taskId: t2.id, scheduleId: s2.id, workshopCode: 'BAN_BAO', reportId: report.id, ownerUserId: wang.id,
      defectCodeId: defects.QX.id, defectCodeName: defects.QX.name, qty: 1, status: 'pending_receive', source: 'hourly',
      createdAt: at('08:40:00'), updatedAt: at('09:00:00'),
    },
  });
  await prisma.workReportDefectLine.create({
    data: {
      reportId: report.id, hourlyId: hourly.id, taskId: t2.id, reportDate: BIZ_DATE, hourSlot: 8,
      defectCodeId: defects.QX.id, defectCodeName: defects.QX.name, qty: 1, remark: '焊缝气孔', defectReportId: defect.id,
      createdAt: at('08:40:00'), updatedAt: at('09:00:00'),
    },
  });

  // ---------- 首样件检测 ----------
  const sun = users['3001'];
  const zhou = users['3004'];
  await prisma.firstArticleInspection.create({
    data: {
      inspectionNo: 'FX-0001', taskId: t2.id, scheduleId: s2.id, workshopCode: 'BAN_BAO', batchNo: 'W002-12-15', inspectionType: 'first',
      sampleQty: 1, result: 'qualified', status: 'passed', recheckCount: 0, inspectedBy: sun.id, inspectedAt: at('08:35:00'), createdAt: at('08:35:00'),
    },
  });
  await prisma.firstArticleInspection.create({
    data: {
      inspectionNo: 'FX-0002', taskId: t1.id, scheduleId: s1.id, workshopCode: 'CHAO_HAN', batchNo: 'W001-12-15', inspectionType: 'first',
      sampleQty: 1, result: 'unqualified', defectDesc: '焊线偏位，端盖压合不实', action: '调机整改', status: 'pending_recheck',
      recheckCount: 0, inspectedBy: sun.id, inspectedAt: at('08:52:00'), createdAt: at('08:52:00'),
    },
  });

  // ---------- 物料物流（有效流水：待确认 + 已确认） ----------
  const wu = users['3002'];
  await prisma.materialLogistics.create({
    data: {
      logNo: 'WL-0001', taskId: t1.id, scheduleId: s1.id, workshopCode: 'CHAO_HAN', productId: p1.id, productName: p1.name,
      direction: 'picking', logTypeName: '领料',
      fromWarehouseCode: whs['WH-WELD'].code, fromWarehouseName: whs['WH-WELD'].name,
      toWarehouseCode: whs['WH-HJ-LINE'].code, toWarehouseName: whs['WH-HJ-LINE'].name,
      qty: 300, status: 'confirmed', submitterId: li.id, submittedAt: at('08:10:00'),
      confirmedBy: wu.id, confirmedAt: at('08:12:00'), wmsStatus: 'pending_generate',
      createdAt: at('08:10:00'), updatedAt: at('08:12:00'),
    },
  });
  await prisma.materialLogistics.create({
    data: {
      logNo: 'WL-0002', taskId: t1.id, scheduleId: s1.id, workshopCode: 'CHAO_HAN', productId: p1.id, productName: p1.name,
      direction: 'return_material', logTypeName: '退料',
      fromWarehouseCode: whs['WH-HJ-LINE'].code, fromWarehouseName: whs['WH-HJ-LINE'].name,
      toWarehouseCode: whs['WH-WELD'].code, toWarehouseName: whs['WH-WELD'].name,
      qty: 20, status: 'pending_confirm', submitterId: li.id, submittedAt: at('10:20:00'), wmsStatus: 'pending_generate',
      createdAt: at('10:20:00'), updatedAt: at('10:20:00'),
    },
  });

  // ---------- 异常单 YC-0001（已关闭） ----------
  await prisma.exceptionRecord.create({
    data: {
      exceptionNo: 'YC-0001', scheduleId: s2.id, taskId: t2.id, workshopCode: 'BAN_BAO', type: '设备',
      exceptionCodeId: exCodes.STOP.id, exceptionCodeName: exCodes.STOP.name, occurredAt: at('08:45:00'),
      durationMinutes: 10, responsibleProcess: procs['BAN_BAO:ZP'].name, affectedQty: 10, remark: '设备点检停机 10 分钟',
      status: 'closed', markedBy: sun.id, markedAt: at('08:55:00'), closedBy: zhou.id, closedAt: at('09:10:00'),
      createdAt: at('08:55:00'), updatedAt: at('09:10:00'),
    },
  });

  // ---------- 基础变更记录（示例：seed 初始化） ----------
  await prisma.masterChangeLog.create({
    data: {
      entityType: 'product', entityId: p1.id, entityNo: 'P1', entityName: p1.name, action: 'import',
      changes: { seed: { from: null, to: 'v0.5 演示基线' } }, summary: '演示种子导入基础数据',
      operatorId: adminId, operatorName: users['9001'].name, createdAt: at('08:00:00'),
    },
  });

  const counts: Record<string, number> = {
    workshop: await prisma.workshop.count(),
    sys_user: await prisma.sysUser.count(),
    product: await prisma.product.count(),
    process: await prisma.process.count(),
    machine_line: await prisma.machineLine.count(),
    warehouse: await prisma.warehouse.count(),
    defect_code: await prisma.defectCode.count(),
    exception_code: await prisma.exceptionCode.count(),
    kingdee_order_cache: await prisma.kingdeeOrderCache.count(),
    kingdee_work_order_cache: await prisma.kingdeeWorkOrderCache.count(),
    production_schedule: await prisma.productionSchedule.count(),
    production_task: await prisma.productionTask.count(),
    attendance_shift: await prisma.attendanceShift.count(),
    work_report: await prisma.workReport.count(),
    work_report_hourly: await prisma.workReportHourly.count(),
    defect_report: await prisma.defectReport.count(),
    first_article_inspection: await prisma.firstArticleInspection.count(),
    material_logistics: await prisma.materialLogistics.count(),
    exception_record: await prisma.exceptionRecord.count(),
  };
  console.log('[seed] 完成：', counts);
}

main()
  .catch((e) => {
    console.error('[seed] 失败：', e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });