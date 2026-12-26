import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class DispatchTaskDto {
  @IsString()
  @Matches(/^\d+$/, { message: '排产单参数不正确' })
  scheduleId!: string;

  @IsString()
  @Matches(/^\d+$/, { message: '员工参数不正确' })
  assigneeId!: string;

  @IsString()
  @Matches(/^\d+$/, { message: '工序参数不正确' })
  processId!: string;

  @IsString()
  @Matches(/^\d+$/, { message: '机台/线体参数不正确' })
  machineLineId!: string;

  @IsInt({ message: '派工数量必须大于 0' })
  @Min(1, { message: '派工数量必须大于 0' })
  @Max(1_000_000, { message: '派工数量过大' })
  plannedQty!: number;

  @IsOptional()
  @IsString()
  @MaxLength(64, { message: '计划时间最多 64 个字' })
  planTime?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: '派工备注最多 200 个字' })
  note?: string;

  @IsOptional()
  @IsBoolean()
  isInsert?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  smallProc?: string;
}

export class ReturnReportDto {
  @IsString({ message: '退回原因必填' })
  @MaxLength(255, { message: '退回原因不能超过 255 字' })
  reason!: string;
}