import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma.service';
import { ClockService } from '../../common/clock.service';
import { AuthUser } from '../../common/auth/auth-user';
import {
  ChangeLogExportDto,
  ChangeLogQueryDto,
  CreateDefectCodeDto,
  CreateExceptionCodeDto,
  CreateMachineDto,
  CreateProcessDto,
  CreateProductDto,
  CreateUserDto,
  CreateWarehouseDto,
  KingdeeOrdersQueryDto,
  OperationLogsQueryDto,
  UpdateDefectCodeDto,
  UpdateExceptionCodeDto,
  UpdateMachineDto,
  UpdateProcessDto,
  UpdateProductDto,
  UpdateUserDto,
  UpdateWarehouseDto,
  USER_ROLE_CODES,
  WORKSHOP_CODES,
} from './dto/master-data.dto';
import { KingdeeSyncService } from './kingdee-sync.service';

type Tx = Prisma.TransactionClient;

const ENTITY_LABEL: Record<string, string> = {
  product: '产品主数据',
  process: '工序字典',
  machine: '机台/线体',
  warehouse: '仓库字典',
  defect_code: '不良代码',
  exception_code: '异常代码',
  sys_user: '人员账号',
  master_change_log: '主数据变更记录',
  export_log: '导出日志',
  kingdee_work_order_cache: '金蝶工单缓存',
  production_schedule: '排产单',
  production_task: '生产任务',
  work_report: '报工记录',
  defect_report: '次品单',
  material_logistics: '物料物流',
  rework_task: '返工任务',
  exception_record: '异常记录',
  return_order: '退货单',
  attendance_shift: '考勤班次',
  first_article_inspection: '首样检测',
  wms_entry_batch: 'WMS 入库批次',
};

const MODULE_LABEL: Record<string, string> = {
  'master-data': '主数据',
  kingdee: '金蝶同步',
  manager: '主管排产',
  leader: '班组长',
  worker: '员工',
  quality: '品质',
  warehouse: '仓储',
  returns: '退货',
  stats: '统计',
  auth: '登录',
};

const ACTION_LABEL: Record<string, string> = {
  create: '新增',
  update: '修改',
  delete: '删除',
  enable: '启用',
  disable: '停用',
  sync: '同步',
  import: '导入',
  export_change_log: '导出变更记录',
  export_log: '导出日志',
  submit: '提交',
  approve: '通过',
  reject: '驳回',
  withdraw: '撤回',
  confirm: '确认',
  void: '作废',
  close: '关闭',
  cancel: '取消',
  assign: '派工',
  complete: '完工',
  // 排产 / 任务
  schedule_create: '新建排产',
  schedule_update: '修改排产',
  schedule_delete: '删除排产',
  schedule_issue: '下发排产',
  schedule_withdraw: '撤回排产',
  schedule_force_complete: '强制完工',
  schedule_rebind: '后补绑工单',
  receive_schedule: '接收排产',
  dispatch_task: '派工',
  withdraw_task: '撤回派工',
  complete_schedule: '完工结单',
  close_exception: '关闭异常',
  // 员工 / 班组长
  attendance_start: '出勤开始',
  attendance_rest: '出勤休息',
  attendance_resume: '出勤继续',
  task_start: '开始任务',
  task_finish: '结束任务',
  hourly_save: '保存小时报工',
  hourly_delete: '删除小时报工',
  submit_total: '提交总报',
  submit_report: '提交报工',
  confirm_report: '确认报工',
  review_report: '复核报工',
  batch_review_reports: '批量复核报工',
  leader_confirm: '班组长确认报工',
  leader_return: '班组长退回报工',
  return_report: '退回报工',
  edit_report_qty: '修改报工数量',
  reopen: '重开报工',
  stats_review: '统计复核',
  stats_return: '统计退回',
  stats_edit_qty: '统计改数',
  logistics_submit: '提交物料物流',
  logistics_resubmit: '重提物料物流',
  rework_start: '开始返工',
  rework_finish: '完成返工',
  // 品质 / 仓储 / 退货
  defect_create: '登记次品',
  defect_edit: '修改次品',
  defect_withdraw: '撤下次品',
  defect_resubmit: '重提次品',
  defect_receive: '接收次品',
  defect_return: '退回次品',
  defect_repair: '判定返修',
  defect_scrap: '判定报废',
  inspection_create: '首样检测',
  inspection_recheck: '首样复检',
  warehouse_bulk_entered: '批量确认入库',
  warehouse_confirm: '确认物料物流',
  warehouse_reject: '驳回物料物流',
  warehouse_void: '作废物料物流',
  warehouse_generate_batch: '生成 WMS 批次',
  warehouse_mark_entered: '标记已入 WMS',
  warehouse_mark_difference: '标记差异',
  create_return: '创建退货单',
  confirm_return: '确认退货单',
  withdraw_return: '撤回退货单',
  reject_return: '驳回退货单',
  assign_rework: '派返工任务',
  cancel_rework: '取消返工派工',
};

export const ROLE_META: Array<{
  roleCode: string;
  label: string;
  terminal: string;
  scope: string;
  permissions: string[];
}> = [
  { roleCode: 'worker', label: '员工', terminal: '仅 H5', scope: '本车间本人', permissions: ['出勤与今日任务', '小时报工 / 总报', '次品登记', '物料物流', '返工任务', '任务详情'] },
  { roleCode: 'leader', label: '班组长', terminal: 'H5 / PC', scope: '仅本车间', permissions: ['接收排产', '派工 / 撤回', '报工复核 / 退回', '返工派工', '完工结单'] },
  { roleCode: 'quality', label: '品质员', terminal: 'PC / H5', scope: '全部车间', permissions: ['次品接收核对与判定', '首样检测 / 复检', '退货单创建', '品质记录'] },
  { roleCode: 'warehouse', label: '仓储员', terminal: 'PC / H5', scope: '全部车间', permissions: ['物流确认 / 驳回 / 作废', '退货确认与线下冲减', 'WMS 批次与导出', '8 仓只读核对'] },
  { roleCode: 'statistician', label: '统计员', terminal: '仅 PC', scope: '全部车间', permissions: ['报工复核 / 统计改数', '报工台账 / 车间考勤', '台账中心 / XLSX 导出', '异常关闭'] },
  { roleCode: 'manager', label: '主管', terminal: 'PC / H5', scope: '全部车间', permissions: ['工单池 / 排产单', '下发 / 撤回', '强制完工 / 补绑工单', '异常处理 / 金蝶刷新'] },
  { roleCode: 'admin', label: '系统管理员', terminal: '仅 PC', scope: '全系统', permissions: ['系统概览 / 金蝶同步中心', '产品 / 工序 / 机台 / 仓库字典（增改删停）', '不良代码 / 异常代码', '金蝶工单查询 / XLSX 产品导入', '人员与角色权限', '变更记录 / 操作日志'] },
];

const ROLE_LABELS: Record<string, string> = Object.fromEntries(ROLE_META.map((r) => [r.roleCode, r.label]));

function bigId(v: string | number | bigint, label = '记录'): bigint {
  try {
    const id = BigInt(v);
    if (id <= 0n) throw new Error('bad');
    return id;
  } catch {
    throw new NotFoundException(`${label}不存在`);
  }
}

function diffFields(
  oldObj: Record<string, unknown>,
  patch: Record<string, unknown>,
  fields: string[],
): Record<string, { from: unknown; to: unknown }> {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const f of fields) {
    if (patch[f] === undefined) continue;
    const before = oldObj[f] ?? null;
    const after = patch[f] ?? null;
    if (before !== after) changes[f] = { from: before, to: after };
  }
  return changes;
}

@Injectable()
export class MasterDataService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly kingdeeSync: KingdeeSyncService,
  ) {}

  // ---------- 通用审计 ----------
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
        module: 'master-data',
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

  private async changeLog(
    tx: Tx,
    user: AuthUser,
    data: {
      entityType: string;
      entityId: bigint | null;
      entityNo: string;
      entityName: string | null;
      workshopCode: string | null;
      action: string;
      changes?: Record<string, { from: unknown; to: unknown }>;
      summary: string;
    },
  ): Promise<void> {
    await tx.masterChangeLog.create({
      data: {
        entityType: data.entityType,
        entityId: data.entityId,
        entityNo: data.entityNo,
        entityName: data.entityName,
        workshopCode: data.workshopCode,
        action: data.action,
        changes: (data.changes ?? undefined) as Prisma.InputJsonValue | undefined,
        summary: data.summary,
        operatorId: user.id,
        operatorName: user.name,
        createdAt: this.clock.now(),
      },
    });
  }

  // ---------- 启动数据（全角色读取） ----------
  async bootstrap(): Promise<Record<string, unknown>> {
    const [workshops, products, processes, processProducts, machines, warehouses, defectCodes, exceptionCodes] =
      await Promise.all([
        this.prisma.workshop.findMany({ orderBy: { sortNo: 'asc' } }),
        this.prisma.product.findMany({ orderBy: [{ materialCode: 'asc' }] }),
        this.prisma.process.findMany({ orderBy: [{ workshopCode: 'asc' }, { sortNo: 'asc' }] }),
        this.prisma.processProduct.findMany(),
        this.prisma.machineLine.findMany({ orderBy: [{ workshopCode: 'asc' }, { sortNo: 'asc' }] }),
        this.prisma.warehouse.findMany({ orderBy: { sortNo: 'asc' } }),
        this.prisma.defectCode.findMany({ orderBy: { sortNo: 'asc' } }),
        this.prisma.exceptionCode.findMany({ orderBy: { sortNo: 'asc' } }),
      ]);
    const productMap = new Map<string, string[]>();
    for (const pp of processProducts) {
      const k = pp.processId.toString();
      productMap.set(k, [...(productMap.get(k) ?? []), pp.productId.toString()]);
    }
    return {
      workshops,
      products,
      processes: processes.map((p) => ({ ...p, productIds: productMap.get(p.id.toString()) ?? [] })),
      machines,
      warehouses,
      defectCodes,
      exceptionCodes,
    };
  }

  // ---------- 产品 ----------
  async listProducts(enabled?: boolean, query?: string): Promise<unknown[]> {
    const where: Prisma.ProductWhereInput = {};
    if (enabled !== undefined) where.enabled = enabled;
    if (query?.trim()) {
      where.OR = [{ materialCode: { contains: query.trim() } }, { name: { contains: query.trim() } }];
    }
    return this.prisma.product.findMany({ where, orderBy: { materialCode: 'asc' } });
  }

  async createProduct(dto: CreateProductDto, user: AuthUser): Promise<unknown> {
    const materialCode = dto.materialCode.trim();
    const name = dto.name.trim();
    if (!materialCode || !name) throw new BadRequestException('物料编号和产品名不能为空');
    return this.prisma.$transaction(async (tx) => {
      const exists = await tx.product.findFirst({ where: { materialCode } });
      if (exists) throw new ConflictException(`物料编号 ${materialCode} 已存在`);
      const now = this.clock.now();
      const row = await tx.product.create({
        data: {
          materialCode,
          name,
          spec: dto.spec?.trim() || null,
          unit: dto.unit?.trim() || '件',
          source: 'manual',
          enabled: true,
          createdBy: user.id,
          createdAt: now,
          updatedAt: now,
        },
      });
      await this.changeLog(tx, user, {
        entityType: 'product',
        entityId: row.id,
        entityNo: row.materialCode,
        entityName: row.name,
        workshopCode: null,
        action: 'create',
        changes: { materialCode: { from: null, to: row.materialCode }, name: { from: null, to: row.name } },
        summary: `新增产品 ${row.materialCode} ${row.name}`,
      });
      await this.audit(tx, user, 'create', 'product', row.id, row.materialCode, `新增产品 ${row.materialCode}`);
      return row;
    });
  }

  async updateProduct(idRaw: string, dto: UpdateProductDto, user: AuthUser): Promise<unknown> {
    const id = bigId(idRaw, '产品');
    return this.prisma.$transaction(async (tx) => {
      const old = await tx.product.findUnique({ where: { id } });
      if (!old) throw new NotFoundException('产品不存在');
      const patch = {
        name: dto.name !== undefined ? dto.name.trim() : undefined,
        spec: dto.spec !== undefined ? dto.spec.trim() || null : undefined,
        unit: dto.unit !== undefined ? dto.unit.trim() || '件' : undefined,
      };
      if (patch.name === '') throw new BadRequestException('产品名不能为空');
      const changes = diffFields(old as unknown as Record<string, unknown>, patch, ['name', 'spec', 'unit']);
      if (Object.keys(changes).length === 0) throw new BadRequestException('没有需要保存的修改');
      const row = await tx.product.update({ where: { id }, data: patch });
      await this.changeLog(tx, user, {
        entityType: 'product',
        entityId: row.id,
        entityNo: row.materialCode,
        entityName: row.name,
        workshopCode: null,
        action: 'update',
        changes,
        summary: `编辑产品 ${row.materialCode}：${Object.keys(changes).join('、')}`,
      });
      await this.audit(tx, user, 'update', 'product', row.id, row.materialCode, `编辑产品 ${row.materialCode}`, changes);
      return row;
    });
  }

  async setProductEnabled(idRaw: string, enabled: boolean, user: AuthUser): Promise<unknown> {
    const id = bigId(idRaw, '产品');
    return this.prisma.$transaction(async (tx) => {
      const old = await tx.product.findUnique({ where: { id } });
      if (!old) throw new NotFoundException('产品不存在');
      if (old.enabled === enabled) return old;
      if (!enabled) {
        const others = await tx.product.count({ where: { enabled: true, id: { not: id } } });
        if (others === 0) throw new ConflictException('至少保留 1 个启用的产品');
      }
      const row = await tx.product.update({ where: { id }, data: { enabled, updatedAt: this.clock.now() } });
      await this.changeLog(tx, user, {
        entityType: 'product',
        entityId: row.id,
        entityNo: row.materialCode,
        entityName: row.name,
        workshopCode: null,
        action: enabled ? 'enable' : 'disable',
        changes: { enabled: { from: old.enabled, to: enabled } },
        summary: `${enabled ? '启用' : '停用'}产品 ${row.materialCode} ${row.name}`,
      });
      await this.audit(tx, user, enabled ? 'enable' : 'disable', 'product', row.id, row.materialCode, `产品 ${row.materialCode} ${enabled ? '启用' : '停用'}`);
      return row;
    });
  }

  // ---------- 工序字典 ----------
  private async attachProcessProductIds<T extends { id: bigint }>(rows: T[]): Promise<Array<T & { productIds: string[] }>> {
    const links = await this.prisma.processProduct.findMany();
    const map = new Map<string, string[]>();
    for (const l of links) {
      const k = l.processId.toString();
      map.set(k, [...(map.get(k) ?? []), l.productId.toString()]);
    }
    return rows.map((r) => ({ ...r, productIds: map.get(r.id.toString()) ?? [] }));
  }

  async listProcesses(workshopCode?: string, enabled?: boolean, query?: string): Promise<unknown[]> {
    const where: Prisma.ProcessWhereInput = {};
    if (workshopCode) where.workshopCode = workshopCode;
    if (enabled !== undefined) where.enabled = enabled;
    if (query?.trim()) where.OR = [{ processCode: { contains: query.trim() } }, { name: { contains: query.trim() } }];
    const rows = await this.prisma.process.findMany({
      where,
      orderBy: [{ workshopCode: 'asc' }, { sortNo: 'asc' }, { id: 'asc' }],
    });
    return this.attachProcessProductIds(rows);
  }

  private async validateMachineForWorkshop(tx: Tx, machineIdRaw: string, workshopCode: string): Promise<bigint> {
    const id = bigId(machineIdRaw, '机台/线体');
    const m = await tx.machineLine.findUnique({ where: { id } });
    if (!m) throw new NotFoundException('默认机台/线体不存在');
    if (m.workshopCode !== workshopCode) throw new BadRequestException('默认机台/线体必须属于同一车间');
    return id;
  }

  private async validateProductIds(tx: Tx, productIds: string[]): Promise<bigint[]> {
    const ids: bigint[] = [];
    for (const raw of productIds) {
      const pid = bigId(raw, '产品');
      const p = await tx.product.findUnique({ where: { id: pid } });
      if (!p) throw new BadRequestException('适用产品中存在无效产品');
      ids.push(pid);
    }
    return Array.from(new Set(ids.map((i) => i.toString()))).map((s) => BigInt(s));
  }

  async createProcess(dto: CreateProcessDto, user: AuthUser): Promise<unknown> {
    const processCode = dto.processCode.trim();
    const name = dto.name.trim();
    if (!processCode || !name) throw new BadRequestException('工序编码和名称不能为空');
    return this.prisma.$transaction(async (tx) => {
      const dup = await tx.process.findFirst({
        where: { workshopCode: dto.workshopCode, OR: [{ processCode }, { name }] },
      });
      if (dup) throw new ConflictException(`本车间已存在相同工序编码或名称（${dup.processCode} ${dup.name}）`);
      let machineId: bigint | null = null;
      if (dto.defaultMachineId) machineId = await this.validateMachineForWorkshop(tx, dto.defaultMachineId, dto.workshopCode);
      const allProducts = dto.allProducts ?? true;
      const productIds = allProducts ? [] : await this.validateProductIds(tx, dto.productIds ?? []);
      const maxSort = await tx.process.aggregate({ where: { workshopCode: dto.workshopCode }, _max: { sortNo: true } });
      const now = this.clock.now();
      const row = await tx.process.create({
        data: {
          processCode,
          name,
          workshopCode: dto.workshopCode,
          defaultMachineId: machineId,
          standardCapacity: dto.standardCapacity ?? 120,
          allProducts,
          enabled: true,
          sortNo: (maxSort._max.sortNo ?? 0) + 10,
          createdAt: now,
          updatedAt: now,
        },
      });
      if (!allProducts && productIds.length > 0) {
        await tx.processProduct.createMany({ data: productIds.map((pid) => ({ processId: row.id, productId: pid })) });
      }
      await this.changeLog(tx, user, {
        entityType: 'process', entityId: row.id, entityNo: row.processCode, entityName: row.name, workshopCode: row.workshopCode,
        action: 'create',
        changes: { processCode: { from: null, to: row.processCode }, name: { from: null, to: row.name } },
        summary: `新增工序 ${row.processCode} ${row.name}`,
      });
      await this.audit(tx, user, 'create', 'process', row.id, row.processCode, `新增工序 ${row.processCode}`);
      return { ...row, productIds: productIds.map((p) => p.toString()) };
    });
  }

  async updateProcess(idRaw: string, dto: UpdateProcessDto, user: AuthUser): Promise<unknown> {
    const id = bigId(idRaw, '工序');
    return this.prisma.$transaction(async (tx) => {
      const old = await tx.process.findUnique({ where: { id } });
      if (!old) throw new NotFoundException('工序不存在');
      const name = dto.name !== undefined ? dto.name.trim() : undefined;
      if (name === '') throw new BadRequestException('工序名称不能为空');
      if (name && name !== old.name) {
        const dup = await tx.process.findFirst({ where: { workshopCode: old.workshopCode, name, id: { not: id } } });
        if (dup) throw new ConflictException(`本车间已存在同名工序 ${dup.processCode} ${dup.name}`);
      }
      const patch: Prisma.ProcessUpdateInput = {};
      if (name !== undefined) patch.name = name;
      if (dto.defaultMachineId !== undefined) {
        patch.defaultMachineId = dto.defaultMachineId
          ? await this.validateMachineForWorkshop(tx, dto.defaultMachineId, old.workshopCode)
          : null;
      }
      if (dto.standardCapacity !== undefined) patch.standardCapacity = dto.standardCapacity;
      if (dto.allProducts !== undefined) patch.allProducts = dto.allProducts;
      const changes = diffFields(
        old as unknown as Record<string, unknown>,
        {
          name,
          defaultMachineId: dto.defaultMachineId !== undefined ? patch.defaultMachineId : undefined,
          standardCapacity: dto.standardCapacity,
          allProducts: dto.allProducts,
        },
        ['name', 'defaultMachineId', 'standardCapacity', 'allProducts'],
      );
      const touchingProducts = dto.allProducts !== undefined || dto.productIds !== undefined;
      if (Object.keys(changes).length === 0 && !touchingProducts) throw new BadRequestException('没有需要保存的修改');
      const now = this.clock.now();
      const row = await tx.process.update({ where: { id }, data: { ...patch, updatedAt: now } });
      let productIds: bigint[];
      if (dto.allProducts === true) {
        await tx.processProduct.deleteMany({ where: { processId: id } });
        productIds = [];
      } else if (dto.productIds !== undefined) {
        productIds = await this.validateProductIds(tx, dto.productIds);
        await tx.processProduct.deleteMany({ where: { processId: id } });
        if (productIds.length > 0) {
          await tx.processProduct.createMany({ data: productIds.map((pid) => ({ processId: id, productId: pid })) });
        }
        changes.productIds = { from: undefined, to: productIds.map((p) => p.toString()) };
      } else {
        productIds = (await tx.processProduct.findMany({ where: { processId: id } })).map((l) => l.productId);
      }
      await this.changeLog(tx, user, {
        entityType: 'process', entityId: row.id, entityNo: row.processCode, entityName: row.name, workshopCode: row.workshopCode,
        action: 'update', changes, summary: `编辑工序 ${row.processCode}：${Object.keys(changes).join('、') || '适用产品'}`,
      });
      await this.audit(tx, user, 'update', 'process', row.id, row.processCode, `编辑工序 ${row.processCode}`, changes);
      return { ...row, productIds: productIds.map((p) => p.toString()) };
    });
  }

  async setProcessEnabled(idRaw: string, enabled: boolean, user: AuthUser): Promise<unknown> {
    const id = bigId(idRaw, '工序');
    return this.prisma.$transaction(async (tx) => {
      const old = await tx.process.findUnique({ where: { id } });
      if (!old) throw new NotFoundException('工序不存在');
      if (old.enabled === enabled) return old;
      if (!enabled) {
        const others = await tx.process.count({ where: { workshopCode: old.workshopCode, enabled: true, id: { not: id } } });
        if (others === 0) throw new ConflictException('每个车间至少保留 1 个启用的工序');
      }
      const row = await tx.process.update({ where: { id }, data: { enabled, updatedAt: this.clock.now() } });
      await this.changeLog(tx, user, {
        entityType: 'process', entityId: row.id, entityNo: row.processCode, entityName: row.name, workshopCode: row.workshopCode,
        action: enabled ? 'enable' : 'disable', changes: { enabled: { from: old.enabled, to: enabled } },
        summary: `${enabled ? '启用' : '停用'}工序 ${row.processCode} ${row.name}`,
      });
      await this.audit(tx, user, enabled ? 'enable' : 'disable', 'process', row.id, row.processCode, `工序 ${row.processCode} ${enabled ? '启用' : '停用'}`);
      return row;
    });
  }

  // ---------- 机台/线体 ----------
  async listMachines(workshopCode?: string, enabled?: boolean, query?: string, page = 1, pageSize = 50): Promise<unknown> {
    const where: Prisma.MachineLineWhereInput = {};
    if (workshopCode) where.workshopCode = workshopCode;
    if (enabled !== undefined) where.enabled = enabled;
    if (query?.trim()) where.OR = [{ code: { contains: query.trim() } }, { name: { contains: query.trim() } }];
    const [total, list] = await Promise.all([
      this.prisma.machineLine.count({ where }),
      this.prisma.machineLine.findMany({ where, orderBy: [{ workshopCode: 'asc' }, { sortNo: 'asc' }], skip: (page - 1) * pageSize, take: pageSize }),
    ]);
    return { total, page, pageSize, list };
  }

  async createMachine(dto: CreateMachineDto, user: AuthUser): Promise<unknown> {
    const code = dto.code.trim();
    const name = dto.name.trim();
    if (!code || !name) throw new BadRequestException('编码和名称不能为空');
    return this.prisma.$transaction(async (tx) => {
      const dup = await tx.machineLine.findFirst({ where: { workshopCode: dto.workshopCode, OR: [{ code }, { name }] } });
      if (dup) throw new ConflictException(`本车间已存在相同编码或名称（${dup.code} ${dup.name}）`);
      const maxSort = await tx.machineLine.aggregate({ where: { workshopCode: dto.workshopCode }, _max: { sortNo: true } });
      const now = this.clock.now();
      const row = await tx.machineLine.create({
        data: {
          workshopCode: dto.workshopCode, code, name, lineType: dto.lineType?.trim() || (dto.workshopCode === 'CHAO_HAN' ? '超焊线' : '板包线'),
          enabled: true, sortNo: (maxSort._max.sortNo ?? 0) + 10, createdAt: now, updatedAt: now,
        },
      });
      await this.changeLog(tx, user, {
        entityType: 'machine', entityId: row.id, entityNo: row.code, entityName: row.name, workshopCode: row.workshopCode,
        action: 'create', changes: { code: { from: null, to: row.code }, name: { from: null, to: row.name } },
        summary: `新增机台/线体 ${row.code} ${row.name}`,
      });
      await this.audit(tx, user, 'create', 'machine', row.id, row.code, `新增机台/线体 ${row.code}`);
      return row;
    });
  }

  async updateMachine(idRaw: string, dto: UpdateMachineDto, user: AuthUser): Promise<unknown> {
    const id = bigId(idRaw, '机台/线体');
    return this.prisma.$transaction(async (tx) => {
      const old = await tx.machineLine.findUnique({ where: { id } });
      if (!old) throw new NotFoundException('机台/线体不存在');
      const patch = {
        name: dto.name !== undefined ? dto.name.trim() : undefined,
        lineType: dto.lineType !== undefined ? dto.lineType.trim() : undefined,
      };
      if (patch.name === '') throw new BadRequestException('名称不能为空');
      if (patch.name && patch.name !== old.name) {
        const dup = await tx.machineLine.findFirst({ where: { workshopCode: old.workshopCode, name: patch.name, id: { not: id } } });
        if (dup) throw new ConflictException(`本车间已存在同名机台/线体 ${dup.code} ${dup.name}`);
      }
      const changes = diffFields(old as unknown as Record<string, unknown>, patch, ['name', 'lineType']);
      if (Object.keys(changes).length === 0) throw new BadRequestException('没有需要保存的修改');
      const row = await tx.machineLine.update({ where: { id }, data: { ...patch, updatedAt: this.clock.now() } });
      await this.changeLog(tx, user, {
        entityType: 'machine', entityId: row.id, entityNo: row.code, entityName: row.name, workshopCode: row.workshopCode,
        action: 'update', changes, summary: `编辑机台/线体 ${row.code}：${Object.keys(changes).join('、')}`,
      });
      await this.audit(tx, user, 'update', 'machine', row.id, row.code, `编辑机台/线体 ${row.code}`, changes);
      return row;
    });
  }

  async setMachineEnabled(idRaw: string, enabled: boolean, user: AuthUser): Promise<unknown> {
    const id = bigId(idRaw, '机台/线体');
    return this.prisma.$transaction(async (tx) => {
      const old = await tx.machineLine.findUnique({ where: { id } });
      if (!old) throw new NotFoundException('机台/线体不存在');
      if (old.enabled === enabled) return old;
      if (!enabled) {
        const others = await tx.machineLine.count({ where: { workshopCode: old.workshopCode, enabled: true, id: { not: id } } });
        if (others === 0) throw new ConflictException('每个车间至少保留 1 个启用的机台/线体');
      }
      const row = await tx.machineLine.update({ where: { id }, data: { enabled, updatedAt: this.clock.now() } });
      await this.changeLog(tx, user, {
        entityType: 'machine', entityId: row.id, entityNo: row.code, entityName: row.name, workshopCode: row.workshopCode,
        action: enabled ? 'enable' : 'disable', changes: { enabled: { from: old.enabled, to: enabled } },
        summary: `${enabled ? '启用' : '停用'}机台/线体 ${row.code} ${row.name}`,
      });
      await this.audit(tx, user, enabled ? 'enable' : 'disable', 'machine', row.id, row.code, `机台/线体 ${row.code} ${enabled ? '启用' : '停用'}`);
      return row;
    });
  }

  // ---------- 仓库字典 ----------
  async listWarehouses(enabled?: boolean, query?: string): Promise<unknown[]> {
    const where: Prisma.WarehouseWhereInput = {};
    if (enabled !== undefined) where.enabled = enabled;
    if (query?.trim()) where.OR = [{ code: { contains: query.trim() } }, { name: { contains: query.trim() } }];
    return this.prisma.warehouse.findMany({ where, orderBy: { sortNo: 'asc' } });
  }

  async createWarehouse(dto: CreateWarehouseDto, user: AuthUser): Promise<unknown> {
    const code = dto.code.trim();
    const name = dto.name.trim();
    if (!code || !name) throw new BadRequestException('仓库编码和名称不能为空');
    return this.prisma.$transaction(async (tx) => {
      const dup = await tx.warehouse.findFirst({ where: { OR: [{ code }, { name }] } });
      if (dup) throw new ConflictException(`仓库编码或名称已存在（${dup.code} ${dup.name}）`);
      const maxSort = await tx.warehouse.aggregate({ _max: { sortNo: true } });
      const now = this.clock.now();
      const row = await tx.warehouse.create({
        data: {
          code, name, type: dto.type, isVirtual: dto.isVirtual ?? dto.type === '虚拟节点', enabled: true,
          note: dto.note?.trim() || null, sortNo: (maxSort._max.sortNo ?? 0) + 10, createdAt: now, updatedAt: now,
        },
      });
      await this.changeLog(tx, user, {
        entityType: 'warehouse', entityId: row.id, entityNo: row.code, entityName: row.name, workshopCode: null,
        action: 'create', changes: { code: { from: null, to: row.code }, name: { from: null, to: row.name }, type: { from: null, to: row.type } },
        summary: `新增仓库 ${row.code} ${row.name}`,
      });
      await this.audit(tx, user, 'create', 'warehouse', row.id, row.code, `新增仓库 ${row.code}`);
      return row;
    });
  }

  async updateWarehouse(idRaw: string, dto: UpdateWarehouseDto, user: AuthUser): Promise<unknown> {
    const id = bigId(idRaw, '仓库');
    return this.prisma.$transaction(async (tx) => {
      const old = await tx.warehouse.findUnique({ where: { id } });
      if (!old) throw new NotFoundException('仓库不存在');
      const patch = {
        name: dto.name !== undefined ? dto.name.trim() : undefined,
        type: dto.type,
        note: dto.note !== undefined ? dto.note.trim() || null : undefined,
      };
      if (patch.name === '') throw new BadRequestException('仓库名称不能为空');
      if (patch.name && patch.name !== old.name) {
        const dup = await tx.warehouse.findFirst({ where: { name: patch.name, id: { not: id } } });
        if (dup) throw new ConflictException(`仓库名称已被 ${dup.code} 使用`);
      }
      const changes = diffFields(old as unknown as Record<string, unknown>, patch, ['name', 'type', 'note']);
      if (Object.keys(changes).length === 0) throw new BadRequestException('没有需要保存的修改');
      const now = this.clock.now();
      const row = await tx.warehouse.update({ where: { id }, data: { ...patch, updatedAt: now } });
      if (patch.name && patch.name !== old.name) {
        // 名称修改同步历史流水展示（PRD 10.1 仓库字典口径）
        await tx.materialLogistics.updateMany({ where: { fromWarehouseCode: old.code }, data: { fromWarehouseName: row.name, updatedAt: now } });
        await tx.materialLogistics.updateMany({ where: { toWarehouseCode: old.code }, data: { toWarehouseName: row.name, updatedAt: now } });
        await tx.wmsEntryLine.updateMany({ where: { fromWarehouseName: old.name }, data: { fromWarehouseName: row.name, updatedAt: now } });
        await tx.wmsEntryLine.updateMany({ where: { toWarehouseName: old.name }, data: { toWarehouseName: row.name, updatedAt: now } });
      }
      await this.changeLog(tx, user, {
        entityType: 'warehouse', entityId: row.id, entityNo: row.code, entityName: row.name, workshopCode: null,
        action: 'update', changes, summary: `编辑仓库 ${row.code}：${Object.keys(changes).join('、')}`,
      });
      await this.audit(tx, user, 'update', 'warehouse', row.id, row.code, `编辑仓库 ${row.code}`, changes);
      return row;
    });
  }

  async setWarehouseEnabled(idRaw: string, enabled: boolean, user: AuthUser): Promise<unknown> {
    const id = bigId(idRaw, '仓库');
    return this.prisma.$transaction(async (tx) => {
      const old = await tx.warehouse.findUnique({ where: { id } });
      if (!old) throw new NotFoundException('仓库不存在');
      if (old.enabled === enabled) return old;
      if (!enabled && !old.isVirtual) {
        const others = await tx.warehouse.count({ where: { enabled: true, isVirtual: false, id: { not: id } } });
        if (others === 0) throw new ConflictException('至少保留 1 个启用的非虚拟仓库');
      }
      const row = await tx.warehouse.update({ where: { id }, data: { enabled, updatedAt: this.clock.now() } });
      await this.changeLog(tx, user, {
        entityType: 'warehouse', entityId: row.id, entityNo: row.code, entityName: row.name, workshopCode: null,
        action: enabled ? 'enable' : 'disable', changes: { enabled: { from: old.enabled, to: enabled } },
        summary: `${enabled ? '启用' : '停用'}仓库 ${row.code} ${row.name}`,
      });
      await this.audit(tx, user, enabled ? 'enable' : 'disable', 'warehouse', row.id, row.code, `仓库 ${row.code} ${enabled ? '启用' : '停用'}`);
      return row;
    });
  }

  // ---------- 不良代码 ----------
  async listDefectCodes(enabled?: boolean, query?: string): Promise<unknown[]> {
    const where: Prisma.DefectCodeWhereInput = {};
    if (enabled !== undefined) where.enabled = enabled;
    if (query?.trim()) where.OR = [{ code: { contains: query.trim() } }, { name: { contains: query.trim() } }];
    return this.prisma.defectCode.findMany({ where, orderBy: { sortNo: 'asc' } });
  }

  async createDefectCode(dto: CreateDefectCodeDto, user: AuthUser): Promise<unknown> {
    const code = dto.code.trim();
    const name = dto.name.trim();
    if (!code || !name) throw new BadRequestException('不良编码和名称不能为空');
    return this.prisma.$transaction(async (tx) => {
      const dup = await tx.defectCode.findFirst({ where: { OR: [{ code }, { name }] } });
      if (dup) throw new ConflictException(`不良编码或名称已存在（${dup.code} ${dup.name}）`);
      const maxSort = await tx.defectCode.aggregate({ _max: { sortNo: true } });
      const now = this.clock.now();
      const row = await tx.defectCode.create({
        data: { code, name, type: dto.type?.trim() || '品质', enabled: true, sortNo: (maxSort._max.sortNo ?? 0) + 10, createdAt: now, updatedAt: now },
      });
      await this.changeLog(tx, user, {
        entityType: 'defect_code', entityId: row.id, entityNo: row.code, entityName: row.name, workshopCode: null,
        action: 'create', changes: { code: { from: null, to: row.code }, name: { from: null, to: row.name } },
        summary: `新增不良代码 ${row.code} ${row.name}`,
      });
      await this.audit(tx, user, 'create', 'defect_code', row.id, row.code, `新增不良代码 ${row.code}`);
      return row;
    });
  }

  async updateDefectCode(idRaw: string, dto: UpdateDefectCodeDto, user: AuthUser): Promise<unknown> {
    const id = bigId(idRaw, '不良代码');
    return this.prisma.$transaction(async (tx) => {
      const old = await tx.defectCode.findUnique({ where: { id } });
      if (!old) throw new NotFoundException('不良代码不存在');
      const patch = {
        name: dto.name !== undefined ? dto.name.trim() : undefined,
        type: dto.type !== undefined ? dto.type.trim() || '品质' : undefined,
      };
      if (patch.name === '') throw new BadRequestException('不良名称不能为空');
      if (patch.name && patch.name !== old.name) {
        const dup = await tx.defectCode.findFirst({ where: { name: patch.name, id: { not: id } } });
        if (dup) throw new ConflictException(`不良名称已被 ${dup.code} 使用`);
      }
      const changes = diffFields(old as unknown as Record<string, unknown>, patch, ['name', 'type']);
      if (Object.keys(changes).length === 0) throw new BadRequestException('没有需要保存的修改');
      const now = this.clock.now();
      const row = await tx.defectCode.update({ where: { id }, data: { ...patch, updatedAt: now } });
      if (patch.name && patch.name !== old.name) {
        // 名称修改同步历史次品单展示（PRD 10.1 不良代码口径）
        await tx.defectReport.updateMany({ where: { defectCodeId: id }, data: { defectCodeName: row.name, updatedAt: now } });
        await tx.workReportDefectLine.updateMany({ where: { defectCodeId: id }, data: { defectCodeName: row.name, updatedAt: now } });
      }
      await this.changeLog(tx, user, {
        entityType: 'defect_code', entityId: row.id, entityNo: row.code, entityName: row.name, workshopCode: null,
        action: 'update', changes, summary: `编辑不良代码 ${row.code}：${Object.keys(changes).join('、')}`,
      });
      await this.audit(tx, user, 'update', 'defect_code', row.id, row.code, `编辑不良代码 ${row.code}`, changes);
      return row;
    });
  }

  async setDefectCodeEnabled(idRaw: string, enabled: boolean, user: AuthUser): Promise<unknown> {
    const id = bigId(idRaw, '不良代码');
    return this.prisma.$transaction(async (tx) => {
      const old = await tx.defectCode.findUnique({ where: { id } });
      if (!old) throw new NotFoundException('不良代码不存在');
      if (old.enabled === enabled) return old;
      if (!enabled) {
        const others = await tx.defectCode.count({ where: { enabled: true, id: { not: id } } });
        if (others === 0) throw new ConflictException('至少保留 1 个启用的不良代码');
      }
      const row = await tx.defectCode.update({ where: { id }, data: { enabled, updatedAt: this.clock.now() } });
      await this.changeLog(tx, user, {
        entityType: 'defect_code', entityId: row.id, entityNo: row.code, entityName: row.name, workshopCode: null,
        action: enabled ? 'enable' : 'disable', changes: { enabled: { from: old.enabled, to: enabled } },
        summary: `${enabled ? '启用' : '停用'}不良代码 ${row.code} ${row.name}`,
      });
      await this.audit(tx, user, enabled ? 'enable' : 'disable', 'defect_code', row.id, row.code, `不良代码 ${row.code} ${enabled ? '启用' : '停用'}`);
      return row;
    });
  }

  // ---------- 异常代码 ----------
  async listExceptionCodes(enabled?: boolean, query?: string): Promise<unknown[]> {
    const where: Prisma.ExceptionCodeWhereInput = {};
    if (enabled !== undefined) where.enabled = enabled;
    if (query?.trim()) where.OR = [{ code: { contains: query.trim() } }, { name: { contains: query.trim() } }];
    return this.prisma.exceptionCode.findMany({ where, orderBy: { sortNo: 'asc' } });
  }

  async createExceptionCode(dto: CreateExceptionCodeDto, user: AuthUser): Promise<unknown> {
    const code = dto.code.trim();
    const name = dto.name.trim();
    if (!code || !name) throw new BadRequestException('异常编码和名称不能为空');
    return this.prisma.$transaction(async (tx) => {
      const dup = await tx.exceptionCode.findFirst({ where: { OR: [{ code }, { name }] } });
      if (dup) throw new ConflictException(`异常编码或名称已存在（${dup.code} ${dup.name}）`);
      const maxSort = await tx.exceptionCode.aggregate({ _max: { sortNo: true } });
      const now = this.clock.now();
      const row = await tx.exceptionCode.create({
        data: { code, name, enabled: true, sortNo: (maxSort._max.sortNo ?? 0) + 10, createdAt: now, updatedAt: now },
      });
      await this.changeLog(tx, user, {
        entityType: 'exception_code', entityId: row.id, entityNo: row.code, entityName: row.name, workshopCode: null,
        action: 'create', changes: { code: { from: null, to: row.code }, name: { from: null, to: row.name } },
        summary: `新增异常代码 ${row.code} ${row.name}`,
      });
      await this.audit(tx, user, 'create', 'exception_code', row.id, row.code, `新增异常代码 ${row.code}`);
      return row;
    });
  }

  async updateExceptionCode(idRaw: string, dto: UpdateExceptionCodeDto, user: AuthUser): Promise<unknown> {
    const id = bigId(idRaw, '异常代码');
    return this.prisma.$transaction(async (tx) => {
      const old = await tx.exceptionCode.findUnique({ where: { id } });
      if (!old) throw new NotFoundException('异常代码不存在');
      const name = dto.name !== undefined ? dto.name.trim() : undefined;
      if (name === '') throw new BadRequestException('异常名称不能为空');
      if (name && name !== old.name) {
        const dup = await tx.exceptionCode.findFirst({ where: { name, id: { not: id } } });
        if (dup) throw new ConflictException(`异常名称已被 ${dup.code} 使用`);
      }
      const changes = diffFields(old as unknown as Record<string, unknown>, { name }, ['name']);
      if (Object.keys(changes).length === 0) throw new BadRequestException('没有需要保存的修改');
      const row = await tx.exceptionCode.update({ where: { id }, data: { name, updatedAt: this.clock.now() } });
      await this.changeLog(tx, user, {
        entityType: 'exception_code', entityId: row.id, entityNo: row.code, entityName: row.name, workshopCode: null,
        action: 'update', changes, summary: `编辑异常代码 ${row.code}`,
      });
      await this.audit(tx, user, 'update', 'exception_code', row.id, row.code, `编辑异常代码 ${row.code}`, changes);
      return row;
    });
  }

  async setExceptionCodeEnabled(idRaw: string, enabled: boolean, user: AuthUser): Promise<unknown> {
    const id = bigId(idRaw, '异常代码');
    return this.prisma.$transaction(async (tx) => {
      const old = await tx.exceptionCode.findUnique({ where: { id } });
      if (!old) throw new NotFoundException('异常代码不存在');
      if (old.enabled === enabled) return old;
      const row = await tx.exceptionCode.update({ where: { id }, data: { enabled, updatedAt: this.clock.now() } });
      await this.changeLog(tx, user, {
        entityType: 'exception_code', entityId: row.id, entityNo: row.code, entityName: row.name, workshopCode: null,
        action: enabled ? 'enable' : 'disable', changes: { enabled: { from: old.enabled, to: enabled } },
        summary: `${enabled ? '启用' : '停用'}异常代码 ${row.code} ${row.name}`,
      });
      await this.audit(tx, user, enabled ? 'enable' : 'disable', 'exception_code', row.id, row.code, `异常代码 ${row.code} ${enabled ? '启用' : '停用'}`);
      return row;
    });
  }

  // ---------- 变更记录 ----------
  private changeLogWhere(q: { entityType?: string; query?: string }): Prisma.MasterChangeLogWhereInput {
    const where: Prisma.MasterChangeLogWhereInput = {};
    if (q.entityType) where.entityType = q.entityType;
    if (q.query?.trim()) {
      const kw = q.query.trim();
      where.OR = [{ entityNo: { contains: kw } }, { entityName: { contains: kw } }, { summary: { contains: kw } }, { operatorName: { contains: kw } }];
    }
    return where;
  }

  private mapChangeLog(l: { entityType: string } & Record<string, unknown>): Record<string, unknown> {
    return { ...l, entityTypeLabel: ENTITY_LABEL[l.entityType] ?? l.entityType };
  }

  async listChangeLogs(q: ChangeLogQueryDto): Promise<unknown> {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const where = this.changeLogWhere(q);
    const [total, list] = await Promise.all([
      this.prisma.masterChangeLog.count({ where }),
      this.prisma.masterChangeLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    ]);
    return {
      total,
      page,
      pageSize,
      list: list.map((l) => this.mapChangeLog(l as unknown as { entityType: string } & Record<string, unknown>)),
    };
  }

  async exportChangeLogs(q: Pick<ChangeLogQueryDto, 'entityType' | 'query'>): Promise<{ total: number; list: unknown[] }> {
    const where = this.changeLogWhere(q);
    const total = await this.prisma.masterChangeLog.count({ where });
    if (total > 10000) throw new BadRequestException('变更记录超过 10000 条，请缩小字典类型或关键词筛选后再导出');
    const list = await this.prisma.masterChangeLog.findMany({ where, orderBy: { createdAt: 'desc' }, take: 10000 });
    return {
      total,
      list: list.map((l) => this.mapChangeLog(l as unknown as { entityType: string } & Record<string, unknown>)),
    };
  }

  async logChangeLogExport(dto: ChangeLogExportDto, user: AuthUser): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const fileName = dto.fileName.trim();
    if (!fileName) throw new BadRequestException('导出文件名不能为空');
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.exportLog.create({
        data: {
          exportType: 'change_log',
          fileName: fileName.slice(0, 255),
          sheetCount: dto.sheetCount,
          rowCount: dto.rowCount,
          filterJson: (dto.filterJson ?? {}) as Prisma.InputJsonValue,
          operatorId: user.id,
          operatorName: user.name,
          createdAt: now,
        },
      });
      await this.audit(tx, user, 'export_change_log', 'master_change_log', null, null, `导出主数据变更记录 ${dto.rowCount} 行（${fileName}）`, {
        fileName,
        rowCount: dto.rowCount,
        filter: dto.filterJson ?? {},
      });
      return { id: row.id.toString() };
    });
  }

  // ---------- 人员与角色权限 ----------
  listRoles(): typeof ROLE_META {
    return ROLE_META;
  }

  async listUsers(q: { roleCode?: string; workshopCode?: string; enabled?: boolean; query?: string }): Promise<unknown[]> {
    const where: Prisma.SysUserWhereInput = {};
    if (q.roleCode) where.roleCode = q.roleCode;
    if (q.workshopCode) where.workshopCode = q.workshopCode;
    if (q.enabled !== undefined) where.enabled = q.enabled;
    if (q.query?.trim()) {
      const kw = q.query.trim();
      where.OR = [{ employeeNo: { contains: kw } }, { name: { contains: kw } }, { feishuOpenId: { contains: kw } }];
    }
    const [users, workshops] = await Promise.all([
      this.prisma.sysUser.findMany({ where, orderBy: [{ roleCode: 'asc' }, { workshopCode: 'asc' }, { employeeNo: 'asc' }] }),
      this.prisma.workshop.findMany(),
    ]);
    const wsName = new Map(workshops.map((w) => [w.code, w.name]));
    const roleOrder = new Map(USER_ROLE_CODES.map((r, i) => [r as string, i]));
    const wsOrder = new Map(WORKSHOP_CODES.map((c, i) => [c as string, i]));
    return users
      .sort((a, b) => {
        const r = (roleOrder.get(a.roleCode) ?? 99) - (roleOrder.get(b.roleCode) ?? 99);
        if (r !== 0) return r;
        const w = (wsOrder.get(a.workshopCode ?? '') ?? 9) - (wsOrder.get(b.workshopCode ?? '') ?? 9);
        if (w !== 0) return w;
        return a.employeeNo.localeCompare(b.employeeNo);
      })
      .map((u) => ({
        id: u.id.toString(),
        employeeNo: u.employeeNo,
        name: u.name,
        roleCode: u.roleCode,
        roleLabel: ROLE_LABELS[u.roleCode] ?? u.roleCode,
        workshopCode: u.workshopCode,
        workshopName: u.workshopCode ? wsName.get(u.workshopCode) ?? u.workshopCode : null,
        allWorkshops: u.allWorkshops,
        feishuOpenId: u.feishuOpenId,
        enabled: u.enabled,
        createdAt: u.createdAt,
        updatedAt: u.updatedAt,
      }));
  }

  private resolveUserScope(
    roleCode: string,
    workshopInput: string | undefined,
    allWorkshopsInput: boolean | undefined,
    fallback?: { workshopCode: string | null; allWorkshops: boolean },
  ): { workshopCode: string | null; allWorkshops: boolean } {
    if (!USER_ROLE_CODES.includes(roleCode as (typeof USER_ROLE_CODES)[number])) {
      throw new BadRequestException('角色不合法');
    }
    const needsWorkshop = roleCode === 'worker' || roleCode === 'leader';
    const rawWs = workshopInput !== undefined ? workshopInput.trim() : fallback?.workshopCode ?? '';
    const allWsRaw = allWorkshopsInput !== undefined ? allWorkshopsInput : fallback?.allWorkshops ?? !needsWorkshop;
    if (needsWorkshop) {
      if (!rawWs) throw new BadRequestException('员工与班组长必须指定所属车间');
      if (!WORKSHOP_CODES.includes(rawWs as (typeof WORKSHOP_CODES)[number])) throw new BadRequestException('车间仅支持超焊 / 板包');
      return { workshopCode: rawWs, allWorkshops: false };
    }
    if (allWsRaw) return { workshopCode: null, allWorkshops: true };
    if (!rawWs || !WORKSHOP_CODES.includes(rawWs as (typeof WORKSHOP_CODES)[number])) {
      throw new BadRequestException('未勾选全部车间时必须指定所属车间（超焊 / 板包）');
    }
    return { workshopCode: rawWs, allWorkshops: false };
  }

  async createUser(dto: CreateUserDto, user: AuthUser): Promise<unknown> {
    const employeeNo = dto.employeeNo.trim();
    const name = dto.name.trim();
    if (!employeeNo || !name) throw new BadRequestException('工号和姓名不能为空');
    const roleCode = dto.roleCode.trim();
    const scope = this.resolveUserScope(roleCode, dto.workshopCode, dto.allWorkshops);
    const feishuOpenId = dto.feishuOpenId?.trim() || null;
    return this.prisma.$transaction(async (tx) => {
      const dup = await tx.sysUser.findUnique({ where: { employeeNo } });
      if (dup) throw new ConflictException(`工号 ${employeeNo} 已存在（${dup.name}）`);
      if (feishuOpenId) {
        const dupOpen = await tx.sysUser.findUnique({ where: { feishuOpenId } });
        if (dupOpen) throw new ConflictException(`飞书 Open ID 已被 ${dupOpen.employeeNo} ${dupOpen.name} 绑定`);
      }
      const now = this.clock.now();
      const row = await tx.sysUser.create({
        data: {
          employeeNo,
          name,
          roleCode,
          workshopCode: scope.workshopCode,
          allWorkshops: scope.allWorkshops,
          feishuOpenId,
          enabled: true,
          createdAt: now,
          updatedAt: now,
        },
      });
      await this.audit(tx, user, 'create', 'sys_user', row.id, row.employeeNo, `新增账号 ${row.employeeNo} ${row.name}（${ROLE_LABELS[roleCode] ?? roleCode}）`, {
        employeeNo, name, roleCode, workshopCode: scope.workshopCode, allWorkshops: scope.allWorkshops,
      });
      return this.mapUserRow(row);
    });
  }

  private mapUserRow(u: {
    id: bigint; employeeNo: string; name: string; roleCode: string; workshopCode: string | null;
    allWorkshops: boolean; feishuOpenId: string | null; enabled: boolean; createdAt: Date; updatedAt: Date;
  }): Record<string, unknown> {
    return {
      id: u.id.toString(),
      employeeNo: u.employeeNo,
      name: u.name,
      roleCode: u.roleCode,
      roleLabel: ROLE_LABELS[u.roleCode] ?? u.roleCode,
      workshopCode: u.workshopCode,
      allWorkshops: u.allWorkshops,
      feishuOpenId: u.feishuOpenId,
      enabled: u.enabled,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
    };
  }

  private async ensureEnabledAdminRemains(tx: Tx, excludeId: bigint): Promise<void> {
    const others = await tx.sysUser.count({ where: { roleCode: 'admin', enabled: true, id: { not: excludeId } } });
    if (others === 0) throw new ConflictException('至少保留 1 个启用的系统管理员');
  }

  async updateUser(idRaw: string, dto: UpdateUserDto, user: AuthUser): Promise<unknown> {
    const id = bigId(idRaw, '账号');
    return this.prisma.$transaction(async (tx) => {
      const old = await tx.sysUser.findUnique({ where: { id } });
      if (!old) throw new NotFoundException('账号不存在');
      const name = dto.name !== undefined ? dto.name.trim() : old.name;
      if (!name) throw new BadRequestException('姓名不能为空');
      const roleCode = dto.roleCode !== undefined ? dto.roleCode.trim() : old.roleCode;
      if (!USER_ROLE_CODES.includes(roleCode as (typeof USER_ROLE_CODES)[number])) throw new BadRequestException('角色不合法');
      if (id === user.id && roleCode !== old.roleCode) throw new BadRequestException('不能修改当前登录账号的角色');
      const scope = this.resolveUserScope(roleCode, dto.workshopCode, dto.allWorkshops, {
        workshopCode: old.workshopCode,
        allWorkshops: old.allWorkshops,
      });
      const feishuOpenId = dto.feishuOpenId !== undefined ? dto.feishuOpenId.trim() || null : old.feishuOpenId;
      if (feishuOpenId && feishuOpenId !== old.feishuOpenId) {
        const dupOpen = await tx.sysUser.findUnique({ where: { feishuOpenId } });
        if (dupOpen && dupOpen.id !== id) throw new ConflictException(`飞书 Open ID 已被 ${dupOpen.employeeNo} ${dupOpen.name} 绑定`);
      }
      const next = { name, roleCode, workshopCode: scope.workshopCode, allWorkshops: scope.allWorkshops, feishuOpenId };
      const changes = diffFields(old as unknown as Record<string, unknown>, next, ['name', 'roleCode', 'workshopCode', 'allWorkshops', 'feishuOpenId']);
      if (Object.keys(changes).length === 0) throw new BadRequestException('没有需要保存的修改');
      if (old.roleCode === 'admin' && old.enabled && roleCode !== 'admin') {
        await this.ensureEnabledAdminRemains(tx, id);
      }
      const row = await tx.sysUser.update({ where: { id }, data: { ...next, updatedAt: this.clock.now() } });
      const permChanged = old.roleCode !== row.roleCode || old.workshopCode !== row.workshopCode || old.allWorkshops !== row.allWorkshops;
      if (permChanged && id !== user.id) {
        await tx.sysSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: this.clock.now() } });
      }
      await this.audit(tx, user, 'update', 'sys_user', row.id, row.employeeNo, `编辑账号 ${row.employeeNo} ${row.name}`, changes);
      return this.mapUserRow(row);
    });
  }

  async setUserEnabled(idRaw: string, enabled: boolean, user: AuthUser): Promise<unknown> {
    const id = bigId(idRaw, '账号');
    return this.prisma.$transaction(async (tx) => {
      const old = await tx.sysUser.findUnique({ where: { id } });
      if (!old) throw new NotFoundException('账号不存在');
      if (old.enabled === enabled) throw new BadRequestException(`账号已是${enabled ? '启用' : '停用'}状态`);
      if (!enabled) {
        if (id === user.id) throw new BadRequestException('不能停用当前登录账号');
        if (old.roleCode === 'admin') await this.ensureEnabledAdminRemains(tx, id);
      }
      const now = this.clock.now();
      const row = await tx.sysUser.update({ where: { id }, data: { enabled, updatedAt: now } });
      if (!enabled) {
        await tx.sysSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: now } });
      }
      await this.audit(tx, user, enabled ? 'enable' : 'disable', 'sys_user', row.id, row.employeeNo, `账号 ${row.employeeNo} ${row.name} ${enabled ? '启用' : '停用'}`, {
        enabled: { from: old.enabled, to: enabled },
      });
      return this.mapUserRow(row);
    });
  }

  // ---------- 金蝶缓存（只读，供主管工单池） ----------
  async listKingdeeOrders(query?: string): Promise<unknown[]> {
    const where: Prisma.KingdeeOrderCacheWhereInput = {};
    if (query?.trim()) {
      const kw = query.trim();
      where.OR = [{ orderNo: { contains: kw } }, { materialCode: { contains: kw } }, { materialName: { contains: kw } }];
    }
    return this.prisma.kingdeeOrderCache.findMany({ where, orderBy: [{ dueDate: 'asc' }, { orderNo: 'asc' }] });
  }

  // ---------- 删除（仅未引用记录可物理删除，已引用引导停用） ----------
  async deleteProduct(idRaw: string, user: AuthUser): Promise<Record<string, unknown>> {
    const id = bigId(idRaw, '产品');
    return this.prisma.$transaction(async (tx) => {
      const old = await tx.product.findUnique({ where: { id } });
      if (!old) throw new NotFoundException('产品不存在');
      const [schedules, tasks, logistics, returns, reworks] = await Promise.all([
        tx.productionSchedule.count({ where: { productId: id } }),
        tx.productionTask.count({ where: { productId: id } }),
        tx.materialLogistics.count({ where: { productId: id } }),
        tx.returnOrder.count({ where: { productId: id } }),
        tx.reworkTask.count({ where: { productId: id } }),
      ]);
      if (schedules + tasks + logistics + returns + reworks > 0) {
        throw new ConflictException('该产品已被排产/任务/物流/退货/返工记录引用，不能删除，只能停用');
      }
      if (old.enabled) {
        const others = await tx.product.count({ where: { enabled: true, id: { not: id } } });
        if (others === 0) throw new ConflictException('至少保留 1 个启用的产品');
      }
      const linkCount = await tx.processProduct.count({ where: { productId: id } });
      await tx.processProduct.deleteMany({ where: { productId: id } });
      await tx.product.delete({ where: { id } });
      const summary = `删除产品 ${old.materialCode} ${old.name}${linkCount ? `（同步移除 ${linkCount} 条工序适用产品关联）` : ''}`;
      await this.changeLog(tx, user, {
        entityType: 'product',
        entityId: old.id,
        entityNo: old.materialCode,
        entityName: old.name,
        workshopCode: null,
        action: 'delete',
        changes: {
          materialCode: { from: old.materialCode, to: null },
          name: { from: old.name, to: null },
          spec: { from: old.spec, to: null },
          enabled: { from: old.enabled, to: null },
        },
        summary,
      });
      await this.audit(tx, user, 'delete', 'product', old.id, old.materialCode, summary, {
        materialCode: old.materialCode,
        name: old.name,
        source: old.source,
        removedProcessLinks: linkCount,
      });
      return { ok: true, id: old.id.toString() };
    });
  }

  async deleteProcess(idRaw: string, user: AuthUser): Promise<Record<string, unknown>> {
    const id = bigId(idRaw, '工序');
    return this.prisma.$transaction(async (tx) => {
      const old = await tx.process.findUnique({ where: { id } });
      if (!old) throw new NotFoundException('工序不存在');
      const taskRefs = await tx.productionTask.count({ where: { processId: id } });
      if (taskRefs > 0) throw new ConflictException('该工序已被生产任务引用，不能删除，只能停用');
      if (old.enabled) {
        const others = await tx.process.count({ where: { workshopCode: old.workshopCode, enabled: true, id: { not: id } } });
        if (others === 0) throw new ConflictException('每个车间至少保留 1 个启用的工序');
      }
      const linkCount = await tx.processProduct.count({ where: { processId: id } });
      await tx.processProduct.deleteMany({ where: { processId: id } });
      await tx.process.delete({ where: { id } });
      const summary = `删除工序 ${old.processCode} ${old.name}${linkCount ? `（同步移除 ${linkCount} 条适用产品关联）` : ''}`;
      await this.changeLog(tx, user, {
        entityType: 'process',
        entityId: old.id,
        entityNo: old.processCode,
        entityName: old.name,
        workshopCode: old.workshopCode,
        action: 'delete',
        changes: {
          processCode: { from: old.processCode, to: null },
          name: { from: old.name, to: null },
          workshopCode: { from: old.workshopCode, to: null },
        },
        summary,
      });
      await this.audit(tx, user, 'delete', 'process', old.id, old.processCode, summary, {
        processCode: old.processCode,
        name: old.name,
        workshopCode: old.workshopCode,
        removedProductLinks: linkCount,
      });
      return { ok: true, id: old.id.toString() };
    });
  }

  async deleteMachine(idRaw: string, user: AuthUser): Promise<Record<string, unknown>> {
    const id = bigId(idRaw, '机台/线体');
    return this.prisma.$transaction(async (tx) => {
      const old = await tx.machineLine.findUnique({ where: { id } });
      if (!old) throw new NotFoundException('机台/线体不存在');
      const [processRefs, taskRefs] = await Promise.all([
        tx.process.count({ where: { defaultMachineId: id } }),
        tx.productionTask.count({ where: { machineLineId: id } }),
      ]);
      if (processRefs + taskRefs > 0) {
        const parts: string[] = [];
        if (processRefs) parts.push(`${processRefs} 道工序默认机台`);
        if (taskRefs) parts.push(`${taskRefs} 条生产任务`);
        throw new ConflictException(`该机台/线体已被${parts.join('、')}引用，不能删除，只能停用`);
      }
      if (old.enabled) {
        const others = await tx.machineLine.count({ where: { workshopCode: old.workshopCode, enabled: true, id: { not: id } } });
        if (others === 0) throw new ConflictException('每个车间至少保留 1 个启用的机台/线体');
      }
      await tx.machineLine.delete({ where: { id } });
      const summary = `删除机台/线体 ${old.code} ${old.name}`;
      await this.changeLog(tx, user, {
        entityType: 'machine',
        entityId: old.id,
        entityNo: old.code,
        entityName: old.name,
        workshopCode: old.workshopCode,
        action: 'delete',
        changes: {
          code: { from: old.code, to: null },
          name: { from: old.name, to: null },
          workshopCode: { from: old.workshopCode, to: null },
          lineType: { from: old.lineType, to: null },
        },
        summary,
      });
      await this.audit(tx, user, 'delete', 'machine', old.id, old.code, summary, {
        code: old.code,
        name: old.name,
        workshopCode: old.workshopCode,
        lineType: old.lineType,
      });
      return { ok: true, id: old.id.toString() };
    });
  }

  async deleteWarehouse(idRaw: string, user: AuthUser): Promise<Record<string, unknown>> {
    const id = bigId(idRaw, '仓库');
    return this.prisma.$transaction(async (tx) => {
      const old = await tx.warehouse.findUnique({ where: { id } });
      if (!old) throw new NotFoundException('仓库不存在');
      const [logisticsRefs, wmsRefs] = await Promise.all([
        tx.materialLogistics.count({ where: { OR: [{ fromWarehouseCode: old.code }, { toWarehouseCode: old.code }] } }),
        tx.wmsEntryLine.count({ where: { OR: [{ fromWarehouseName: old.name }, { toWarehouseName: old.name }] } }),
      ]);
      if (logisticsRefs + wmsRefs > 0) {
        throw new ConflictException('该仓库已被物流记录或 WMS 批次明细引用，不能删除，只能停用');
      }
      if (old.enabled && !old.isVirtual) {
        const others = await tx.warehouse.count({ where: { enabled: true, isVirtual: false, id: { not: id } } });
        if (others === 0) throw new ConflictException('至少保留 1 个启用的非虚拟仓库');
      }
      await tx.warehouse.delete({ where: { id } });
      const summary = `删除仓库 ${old.code} ${old.name}`;
      await this.changeLog(tx, user, {
        entityType: 'warehouse',
        entityId: old.id,
        entityNo: old.code,
        entityName: old.name,
        workshopCode: null,
        action: 'delete',
        changes: {
          code: { from: old.code, to: null },
          name: { from: old.name, to: null },
          type: { from: old.type, to: null },
          isVirtual: { from: old.isVirtual, to: null },
        },
        summary,
      });
      await this.audit(tx, user, 'delete', 'warehouse', old.id, old.code, summary, {
        code: old.code,
        name: old.name,
        type: old.type,
        isVirtual: old.isVirtual,
      });
      return { ok: true, id: old.id.toString() };
    });
  }

  async deleteDefectCode(idRaw: string, user: AuthUser): Promise<Record<string, unknown>> {
    const id = bigId(idRaw, '不良代码');
    return this.prisma.$transaction(async (tx) => {
      const old = await tx.defectCode.findUnique({ where: { id } });
      if (!old) throw new NotFoundException('不良代码不存在');
      const [defectReports, reportLines, returns] = await Promise.all([
        tx.defectReport.count({ where: { defectCodeId: id } }),
        tx.workReportDefectLine.count({ where: { defectCodeId: id } }),
        tx.returnOrder.count({ where: { defectCodeId: id } }),
      ]);
      if (defectReports + reportLines + returns > 0) {
        throw new ConflictException('该不良代码已被次品登记/报工/退货单引用，不能删除，只能停用');
      }
      if (old.enabled) {
        const others = await tx.defectCode.count({ where: { enabled: true, id: { not: id } } });
        if (others === 0) throw new ConflictException('至少保留 1 个启用的不良代码');
      }
      await tx.defectCode.delete({ where: { id } });
      const summary = `删除不良代码 ${old.code} ${old.name}`;
      await this.changeLog(tx, user, {
        entityType: 'defect_code',
        entityId: old.id,
        entityNo: old.code,
        entityName: old.name,
        workshopCode: null,
        action: 'delete',
        changes: {
          code: { from: old.code, to: null },
          name: { from: old.name, to: null },
          type: { from: old.type, to: null },
        },
        summary,
      });
      await this.audit(tx, user, 'delete', 'defect_code', old.id, old.code, summary, {
        code: old.code,
        name: old.name,
        type: old.type,
      });
      return { ok: true, id: old.id.toString() };
    });
  }

  async deleteExceptionCode(idRaw: string, user: AuthUser): Promise<Record<string, unknown>> {
    const id = bigId(idRaw, '异常代码');
    return this.prisma.$transaction(async (tx) => {
      const old = await tx.exceptionCode.findUnique({ where: { id } });
      if (!old) throw new NotFoundException('异常代码不存在');
      const exceptionRefs = await tx.exceptionRecord.count({ where: { exceptionCodeId: id } });
      if (exceptionRefs > 0) throw new ConflictException('该异常代码已被异常单引用，不能删除，只能停用');
      if (old.enabled) {
        const others = await tx.exceptionCode.count({ where: { enabled: true, id: { not: id } } });
        if (others === 0) throw new ConflictException('至少保留 1 个启用的异常代码');
      }
      await tx.exceptionCode.delete({ where: { id } });
      const summary = `删除异常代码 ${old.code} ${old.name}`;
      await this.changeLog(tx, user, {
        entityType: 'exception_code',
        entityId: old.id,
        entityNo: old.code,
        entityName: old.name,
        workshopCode: null,
        action: 'delete',
        changes: {
          code: { from: old.code, to: null },
          name: { from: old.name, to: null },
        },
        summary,
      });
      await this.audit(tx, user, 'delete', 'exception_code', old.id, old.code, summary, {
        code: old.code,
        name: old.name,
      });
      return { ok: true, id: old.id.toString() };
    });
  }

  async deleteUser(idRaw: string, user: AuthUser): Promise<Record<string, unknown>> {
    const id = bigId(idRaw, '账号');
    return this.prisma.$transaction(async (tx) => {
      const old = await tx.sysUser.findUnique({ where: { id } });
      if (!old) throw new NotFoundException('账号不存在');
      if (id === user.id) throw new BadRequestException('不能删除当前登录账号');
      if (old.roleCode === 'admin' && old.enabled) await this.ensureEnabledAdminRemains(tx, id);
      const [
        tasks,
        workReports,
        defectReports,
        logistics,
        attendance,
        returns,
        reworks,
        exceptions,
      ] = await Promise.all([
        tx.productionTask.count({ where: { assigneeId: id } }),
        tx.workReport.count({ where: { ownerUserId: id } }),
        tx.defectReport.count({ where: { ownerUserId: id } }),
        tx.materialLogistics.count({ where: { submitterId: id } }),
        tx.attendanceShift.count({ where: { userId: id } }),
        tx.returnOrder.count({ where: { createdBy: id } }),
        tx.reworkTask.count({ where: { OR: [{ assigneeId: id }, { createdBy: id }] } }),
        tx.exceptionRecord.count({ where: { OR: [{ markedBy: id }, { closedBy: id }] } }),
      ]);
      if (tasks + workReports + defectReports + logistics + attendance + returns + reworks + exceptions > 0) {
        throw new ConflictException('该账号已有生产任务、报工、考勤或异常等业务记录，不能删除，只能停用');
      }
      await tx.sysSession.deleteMany({ where: { userId: id } });
      await tx.sysUser.delete({ where: { id } });
      await this.audit(
        tx,
        user,
        'delete',
        'sys_user',
        old.id,
        old.employeeNo,
        `删除账号 ${old.employeeNo} ${old.name}（${ROLE_LABELS[old.roleCode] ?? old.roleCode}）`,
        { employeeNo: old.employeeNo, name: old.name, roleCode: old.roleCode, workshopCode: old.workshopCode },
      );
      return { ok: true, id: old.id.toString() };
    });
  }

  // ---------- 系统概览 / 操作日志 ----------
  async overview(): Promise<Record<string, unknown>> {
    const now = this.clock.now();
    const [
      productTotal, productEnabled, productKingdee,
      processTotal, processEnabled,
      machineTotal, machineEnabled,
      warehouseTotal, warehouseEnabled, warehouseRealEnabled,
      defectTotal, defectEnabled,
      exceptionTotal, exceptionEnabled,
      userTotal, userEnabled,
      changeLogTotal, operationLogTotal,
      recentChanges, recentOperations,
      kingdeeRaw,
    ] = await Promise.all([
      this.prisma.product.count(),
      this.prisma.product.count({ where: { enabled: true } }),
      this.prisma.product.count({ where: { source: 'kingdee' } }),
      this.prisma.process.count(),
      this.prisma.process.count({ where: { enabled: true } }),
      this.prisma.machineLine.count(),
      this.prisma.machineLine.count({ where: { enabled: true } }),
      this.prisma.warehouse.count(),
      this.prisma.warehouse.count({ where: { enabled: true } }),
      this.prisma.warehouse.count({ where: { enabled: true, isVirtual: false } }),
      this.prisma.defectCode.count(),
      this.prisma.defectCode.count({ where: { enabled: true } }),
      this.prisma.exceptionCode.count(),
      this.prisma.exceptionCode.count({ where: { enabled: true } }),
      this.prisma.sysUser.count(),
      this.prisma.sysUser.count({ where: { enabled: true } }),
      this.prisma.masterChangeLog.count(),
      this.prisma.operationLog.count(),
      this.prisma.masterChangeLog.findMany({ orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 5 }),
      this.prisma.operationLog.findMany({ orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 6 }),
      this.kingdeeSync.getSyncStatus(),
    ]);
    const kd = kingdeeRaw as {
      mode: string;
      autoSyncEnabled: boolean;
      intervalSeconds: number;
      running: boolean;
      lastRun: unknown;
      lastSyncedAt: unknown;
      stats: unknown;
      runs?: unknown[];
    };
    return {
      now,
      bizDate: this.clock.bizDate(now),
      counts: {
        products: { total: productTotal, enabled: productEnabled, kingdee: productKingdee },
        processes: { total: processTotal, enabled: processEnabled },
        machines: { total: machineTotal, enabled: machineEnabled },
        warehouses: { total: warehouseTotal, enabled: warehouseEnabled, realEnabled: warehouseRealEnabled },
        defects: { total: defectTotal, enabled: defectEnabled },
        exceptions: { total: exceptionTotal, enabled: exceptionEnabled },
        users: { total: userTotal, enabled: userEnabled },
        changeLogs: changeLogTotal,
        operationLogs: operationLogTotal,
      },
      kingdee: {
        mode: kd.mode,
        autoSyncEnabled: kd.autoSyncEnabled,
        intervalSeconds: kd.intervalSeconds,
        running: kd.running,
        lastRun: kd.lastRun,
        lastSyncedAt: kd.lastSyncedAt,
        stats: kd.stats,
        recentRuns: (kd.runs ?? []).slice(0, 6),
      },
      recentChanges: recentChanges.map((l) => this.mapChangeLog(l)),
      recentOperations: recentOperations.map((l) => this.mapOperationLog(l)),
    };
  }

  async listOperationLogs(q: OperationLogsQueryDto): Promise<Record<string, unknown>> {
    const page = Math.max(1, q.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, q.pageSize ?? 15));
    const where: Prisma.OperationLogWhereInput = {};
    if (q.module?.trim()) where.module = q.module.trim();
    const kw = q.query?.trim();
    if (kw) {
      where.OR = [
        { summary: { contains: kw } },
        { entityNo: { contains: kw } },
        { userName: { contains: kw } },
        { action: { contains: kw } },
      ];
    }
    const [total, rows] = await Promise.all([
      this.prisma.operationLog.count({ where }),
      this.prisma.operationLog.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return {
      total,
      page,
      pageSize,
      list: rows.map((r) => this.mapOperationLog(r)),
    };
  }

  private mapOperationLog(log: {
    id: bigint;
    userId: bigint | null;
    userName: string | null;
    roleCode: string | null;
    workshopCode: string | null;
    module: string;
    action: string;
    entityType: string | null;
    entityId: bigint | null;
    entityNo: string | null;
    summary: string | null;
    detail: Prisma.JsonValue | null;
    result: string;
    createdAt: Date;
  }): Record<string, unknown> {
    return {
      id: log.id.toString(),
      userId: log.userId?.toString() ?? null,
      userName: log.userName ?? '系统',
      roleCode: log.roleCode,
      roleLabel: log.roleCode ? ROLE_LABELS[log.roleCode] ?? log.roleCode : '系统',
      workshopCode: log.workshopCode,
      module: log.module,
      moduleLabel: MODULE_LABEL[log.module] ?? log.module,
      action: log.action,
      actionLabel: ACTION_LABEL[log.action] ?? log.action,
      entityType: log.entityType,
      entityTypeLabel: log.entityType ? ENTITY_LABEL[log.entityType] ?? log.entityType : '',
      entityId: log.entityId?.toString() ?? null,
      entityNo: log.entityNo,
      summary: log.summary,
      detail: log.detail,
      result: log.result,
      resultLabel: log.result === 'success' ? '成功' : log.result === 'fail' || log.result === 'failed' ? '失败' : log.result,
      createdAt: log.createdAt,
    };
  }
}