import { Allow } from 'class-validator';

/** 次品接收核对：数量与差异说明在 service 内按原型口径校验，保留中文错误提示 */
export class ReceiveDefectDto {
  @Allow()
  checkQty?: unknown;

  @Allow()
  checkNote?: unknown;
}

/** 次品判定处置：返修 / 报废 / 退回 */
export class JudgeDefectDto {
  @Allow()
  decision?: unknown;

  @Allow()
  dest?: unknown;

  @Allow()
  fs?: unknown;
}

/** 首样件检测 / 复检登记 */
export class CreateInspectionDto {
  @Allow()
  task?: unknown;

  @Allow()
  sampleQty?: unknown;

  @Allow()
  result?: unknown;

  @Allow()
  reason?: unknown;

  @Allow()
  disposal?: unknown;
}