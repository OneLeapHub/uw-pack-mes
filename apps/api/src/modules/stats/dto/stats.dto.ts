import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class ReturnStatsReportDto {
  @IsString({ message: '退回原因必填' })
  @MaxLength(255, { message: '退回原因不能超过 255 字' })
  reason!: string;
}

export class EditStatsReportDto {
  @IsInt({ message: '改后总报必须为非负整数' })
  @Min(0, { message: '改后总报必须为非负整数' })
  @Max(1_000_000, { message: '改后总报过大' })
  toTotalQty!: number;

  @IsString({ message: '改数原因必填' })
  @MaxLength(255, { message: '改数原因不能超过 255 字' })
  reason!: string;
}

export class BatchReviewStatsDto {
  @IsArray({ message: '请选择待复核报工单' })
  @ArrayNotEmpty({ message: '请选择待复核报工单' })
  @ArrayMaxSize(200, { message: '单次批量复核不能超过 200 张' })
  @IsString({ each: true })
  ids!: string[];
}

export class CreateStatsExportDto {
  @IsString()
  @Matches(/^[a-zA-Z0-9_]{1,32}$/, { message: '导出类型不正确' })
  exportType!: string;

  @IsString()
  @MaxLength(255)
  fileName!: string;

  @IsInt()
  @Min(1)
  @Max(200)
  sheetCount!: number;

  @IsInt()
  @Min(0)
  @Max(100_000)
  rowCount!: number;

  @IsOptional()
  filterJson?: Record<string, unknown>;
}