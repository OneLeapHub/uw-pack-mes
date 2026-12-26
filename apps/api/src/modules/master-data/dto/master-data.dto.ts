import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const WORKSHOP_CODES = ['CHAO_HAN', 'BAN_BAO'] as const;
export const WAREHOUSE_TYPES = ['车间仓', '线边仓', '车间成品仓', '成品仓', '虚拟节点', '历史仓'] as const;
export const USER_ROLE_CODES = ['worker', 'leader', 'quality', 'warehouse', 'statistician', 'manager', 'admin'] as const;

export class CreateProductDto {
  @IsString()
  @Length(1, 64, { message: '物料编号长度需为 1-64 位' })
  materialCode!: string;

  @IsString()
  @Length(1, 128, { message: '产品名长度需为 1-128 位' })
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  spec?: string;

  @IsOptional()
  @IsString()
  @MaxLength(16)
  unit?: string;
}

export class UpdateProductDto {
  @IsOptional()
  @IsString()
  @Length(1, 128)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  spec?: string;

  @IsOptional()
  @IsString()
  @MaxLength(16)
  unit?: string;
}

export class CreateProcessDto {
  @IsString()
  @Length(1, 32)
  processCode!: string;

  @IsString()
  @Length(1, 64)
  name!: string;

  @IsIn(WORKSHOP_CODES as unknown as string[], { message: '车间仅支持 CHAO_HAN / BAN_BAO' })
  workshopCode!: string;

  @IsOptional()
  @IsString()
  defaultMachineId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  standardCapacity?: number;

  @IsOptional()
  @IsBoolean()
  allProducts?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  productIds?: string[];
}

export class UpdateProcessDto {
  @IsOptional()
  @IsString()
  @Length(1, 64)
  name?: string;

  @IsOptional()
  @IsString()
  defaultMachineId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  standardCapacity?: number;

  @IsOptional()
  @IsBoolean()
  allProducts?: boolean;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  productIds?: string[];
}

export class CreateMachineDto {
  @IsIn(WORKSHOP_CODES as unknown as string[], { message: '车间仅支持 CHAO_HAN / BAN_BAO' })
  workshopCode!: string;

  @IsString()
  @Length(1, 32)
  code!: string;

  @IsString()
  @Length(1, 64)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  lineType?: string;
}

export class UpdateMachineDto {
  @IsOptional()
  @IsString()
  @Length(1, 64)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  lineType?: string;
}

export class CreateWarehouseDto {
  @IsString()
  @Length(1, 32)
  code!: string;

  @IsString()
  @Length(1, 64)
  name!: string;

  @IsIn(WAREHOUSE_TYPES as unknown as string[], { message: '仓库类型不合法' })
  type!: string;

  @IsOptional()
  @IsBoolean()
  isVirtual?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  note?: string;
}

export class UpdateWarehouseDto {
  @IsOptional()
  @IsString()
  @Length(1, 64)
  name?: string;

  @IsOptional()
  @IsIn(WAREHOUSE_TYPES as unknown as string[], { message: '仓库类型不合法' })
  type?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  note?: string;
}

export class CreateDefectCodeDto {
  @IsString()
  @Length(1, 32)
  code!: string;

  @IsString()
  @Length(1, 64)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  type?: string;
}

export class UpdateDefectCodeDto {
  @IsOptional()
  @IsString()
  @Length(1, 64)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  type?: string;
}

export class CreateExceptionCodeDto {
  @IsString()
  @Length(1, 32)
  code!: string;

  @IsString()
  @Length(1, 64)
  name!: string;
}

export class UpdateExceptionCodeDto {
  @IsOptional()
  @IsString()
  @Length(1, 64)
  name?: string;
}

export class ChangeLogQueryDto {
  @IsOptional()
  @IsString()
  entityType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  query?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class KingdeeOrdersQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  query?: string;
}

export class KingdeeWorkOrdersQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  query?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  workshop?: string;

  @IsOptional()
  @IsString()
  @MaxLength(8)
  status?: string;

  @IsOptional()
  @IsIn(['mes', 'all'])
  scope?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class OperationLogsQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(64)
  query?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  module?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

// ---------- 人员与角色权限 ----------
export class CreateUserDto {
  @IsString()
  @Length(1, 32, { message: '工号长度需为 1-32 位' })
  employeeNo!: string;

  @IsString()
  @Length(1, 64, { message: '姓名长度需为 1-64 位' })
  name!: string;

  @IsIn(USER_ROLE_CODES as unknown as string[], { message: '角色不合法' })
  roleCode!: string;

  @IsOptional()
  @IsString()
  workshopCode?: string;

  @IsOptional()
  @IsBoolean()
  allWorkshops?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  feishuOpenId?: string;
}

export class UpdateUserDto {
  @IsOptional()
  @IsString()
  @Length(1, 64, { message: '姓名长度需为 1-64 位' })
  name?: string;

  @IsOptional()
  @IsIn(USER_ROLE_CODES as unknown as string[], { message: '角色不合法' })
  roleCode?: string;

  @IsOptional()
  @IsString()
  workshopCode?: string;

  @IsOptional()
  @IsBoolean()
  allWorkshops?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  feishuOpenId?: string;
}

export class ChangeLogExportDto {
  @IsString()
  @Length(1, 255)
  fileName!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  sheetCount!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  rowCount!: number;

  @IsOptional()
  @IsObject()
  filterJson?: Record<string, unknown>;
}