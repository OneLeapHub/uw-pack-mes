import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const WS_CODES = ['CHAO_HAN', 'BAN_BAO'] as const;
const PRIORITIES = ['normal', 'urgent', '普通', '急'] as const;

export class CreateScheduleDto {
  @IsOptional()
  @IsString({ message: '金蝶工单号格式不正确' })
  @MaxLength(32, { message: '金蝶工单号不能超过 32 字' })
  kingdeeOrderNo?: string;

  @IsOptional()
  @IsString({ message: '金蝶工单行标识格式不正确' })
  @MaxLength(128, { message: '金蝶工单行标识不能超过 128 字' })
  kingdeeLineKey?: string;

  @IsString({ message: '请选择排产车间' })
  @IsIn(WS_CODES, { message: '请选择排产车间' })
  workshopCode!: string;

  @IsString({ message: '请选择产品料号（输入关键字后从列表选择）' })
  @MaxLength(64, { message: '物料编号不能超过 64 字' })
  materialCode!: string;

  @IsInt({ message: '排产数量必须大于 0' })
  @Min(1, { message: '排产数量必须大于 0' })
  @Max(1_000_000, { message: '排产数量过大' })
  qty!: number;

  @IsString({ message: '交期不能为空' })
  @MaxLength(20, { message: '交期格式不正确' })
  due!: string;

  @IsOptional()
  @IsIn(PRIORITIES, { message: '优先级不正确' })
  priority?: string;

  @IsOptional()
  @IsString({ message: '不绑工单原因格式不正确' })
  @MaxLength(255, { message: '不绑工单原因不能超过 255 字' })
  noOrderReason?: string;

  @IsOptional()
  @IsString({ message: '备注格式不正确' })
  @MaxLength(255, { message: '备注不能超过 255 字' })
  remark?: string;
}

export class UpdateScheduleDto extends CreateScheduleDto {}

export class WithdrawScheduleDto {
  @IsOptional()
  @IsString({ message: '撤回原因格式不正确' })
  @MaxLength(255, { message: '撤回原因不能超过 255 字' })
  reason?: string;
}

export class ForceCompleteScheduleDto {
  @IsOptional()
  @IsString({ message: '强制完工原因格式不正确' })
  @MaxLength(255, { message: '强制完工原因不能超过 255 字' })
  reason?: string;
}

export class RebindScheduleDto {
  @IsOptional()
  @IsString({ message: '金蝶工单号格式不正确' })
  @MaxLength(32, { message: '金蝶工单号不能超过 32 字' })
  kingdeeOrderNo?: string;

  @IsOptional()
  @IsString({ message: '金蝶工单行标识格式不正确' })
  @MaxLength(128, { message: '金蝶工单行标识不能超过 128 字' })
  kingdeeLineKey?: string;

  @IsOptional()
  @IsString({ message: '差异/补绑原因格式不正确' })
  @MaxLength(120, { message: '差异/补绑原因不能超过 120 字' })
  diffReason?: string;
}

export class CloseExceptionDto {
  @IsOptional()
  @IsString({ message: '处理说明格式不正确' })
  @MaxLength(200, { message: '处理说明不能超过 200 字' })
  note?: string;
}