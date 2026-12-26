import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { CurrentUser, Roles, type AuthUser } from '../../common/auth/auth-user';
import { ReturnsService } from './returns.service';
import {
  AssignReworkDto,
  CancelReworkDto,
  CancelReturnDto,
  ConfirmReturnDto,
  CreateReturnDto,
} from './dto/returns.dto';

@Controller('returns')
export class ReturnsController {
  constructor(private readonly returns: ReturnsService) {}

  /** 退货返工总览：品质（可发起）、仓储（待确认退货单）、班组长（本车间返工派工） */
  @Get('overview')
  @Roles('quality', 'warehouse', 'leader')
  overview(@CurrentUser() user: AuthUser) {
    return this.returns.overview(user);
  }

  /** 品质发起退货单：必须关联已完成转序/入库的原任务，同步生成品质异常 */
  @Post()
  @Roles('quality')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateReturnDto) {
    return this.returns.create(user, dto);
  }

  /** 仓储确认退货：原物流已入 WMS 时必须登记线下冲减结果和备注 */
  @Post(':id/confirm')
  @Roles('warehouse')
  confirm(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ConfirmReturnDto) {
    return this.returns.confirm(user, id, dto);
  }

  /** 品质撤回 / 仓储驳回：仅待确认退货单，必须填写原因，取消后释放可退数量 */
  @Post(':id/cancel')
  @Roles('quality', 'warehouse')
  cancel(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: CancelReturnDto) {
    return this.returns.cancel(user, id, dto);
  }

  /** 班组长为已确认退货单创建返工任务并派给本车间员工 */
  @Post(':id/rework')
  @Roles('leader')
  rework(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: AssignReworkDto) {
    return this.returns.rework(user, id, dto);
  }

  /** 班组长取消待接收返工派工（已开始/已完成不可取消），取消后可重新派工 */
  @Post('rework/:reworkId/cancel')
  @Roles('leader')
  cancelRework(
    @CurrentUser() user: AuthUser,
    @Param('reworkId') reworkId: string,
    @Body() dto: CancelReworkDto,
  ) {
    return this.returns.cancelRework(user, reworkId, dto);
  }
}