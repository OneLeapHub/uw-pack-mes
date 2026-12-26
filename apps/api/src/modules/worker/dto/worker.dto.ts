import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class AttendanceActionDto {
  @IsIn(['start', 'rest', 'resume', 'end'], { message: '不支持的操作' })
  action!: 'start' | 'rest' | 'resume' | 'end';
}

export class HourlyDefectDto {
  @IsOptional()
  @IsString()
  defectNo?: string;

  @IsString()
  code!: string;

  @IsInt({ message: '次品数量必须为大于 0 的整数' })
  @Min(1, { message: '次品数量必须为大于 0 的整数' })
  qty!: number;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  note?: string;
}

export class SaveHourlyDto {
  @IsString()
  @Matches(/^\d{2}:00-\d{2}:00$/, { message: '报工时段格式应为 HH:00-HH:00' })
  slot!: string;

  @IsInt({ message: '请输入非负整数完工数' })
  @Min(0, { message: '请输入非负整数完工数' })
  qty!: number;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  note?: string;

  @IsOptional()
  @IsBoolean()
  defectOn?: boolean;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => HourlyDefectDto)
  defects?: HourlyDefectDto[];
}

export class SubmitTotalDto {
  @IsInt({ message: '总报数量需为非负整数' })
  @Min(0, { message: '总报数量需为非负整数' })
  totalQty!: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  oweReason?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  photoCount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(200000)
  photoDataUrl?: string;
}

export class CreateDefectDto {
  @IsString()
  taskId!: string;

  @IsString()
  code!: string;

  @IsInt({ message: '次品数量必须为大于 0 的整数' })
  @Min(1, { message: '次品数量必须为大于 0 的整数' })
  qty!: number;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  note?: string;
}

export class EditDefectDto {
  @IsString()
  code!: string;

  @IsInt({ message: '次品数量必须为大于 0 的整数' })
  @Min(1, { message: '次品数量必须为大于 0 的整数' })
  qty!: number;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  note?: string;
}

export class CreateLogisticsDto {
  @IsIn(['领料', '退料', '成品入库', '完工入库'], { message: '不支持的物料物流类型' })
  dir!: '领料' | '退料' | '成品入库' | '完工入库';

  @IsOptional()
  @IsString()
  taskId?: string;

  @IsOptional()
  @IsString()
  fromCode?: string;

  @IsOptional()
  @IsString()
  toCode?: string;

  @IsOptional()
  @IsString()
  productCode?: string;

  @IsInt({ message: '数量必须为大于 0 的整数' })
  @Min(1, { message: '数量必须为大于 0 的整数' })
  qty!: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class ResubmitLogisticsDto {
  @IsInt({ message: '数量必须为大于 0 的整数' })
  @Min(1, { message: '数量必须为大于 0 的整数' })
  qty!: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}