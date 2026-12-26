import { Allow } from 'class-validator';

/** 创建退货单（品质）：转序/入库后批量不良，字段业务校验在 service 内完成以保留中文错误提示 */
export class CreateReturnDto {
  @Allow()
  taskId?: unknown;

  @Allow()
  qty?: unknown;

  @Allow()
  reason?: unknown;

  @Allow()
  defectCodeId?: unknown;

  @Allow()
  originalLogisticsId?: unknown;
}

/** 仓储确认退货单：原物流已入 WMS 时必须登记线下冲减结果和备注 */
export class ConfirmReturnDto {
  @Allow()
  wmsOfflineResult?: unknown;

  @Allow()
  wmsOfflineNote?: unknown;
}

/** 班组长基于已确认退货单创建返工任务并派工 */
export class AssignReworkDto {
  @Allow()
  assigneeId?: unknown;

  @Allow()
  remark?: unknown;
}

/** 品质撤回 / 仓储驳回待确认退货单 */
export class CancelReturnDto {
  @Allow()
  reason?: unknown;
}

/** 班组长取消待接收返工派工（取消后可重新派工） */
export class CancelReworkDto {
  @Allow()
  reason?: unknown;
}