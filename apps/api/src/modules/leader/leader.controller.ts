import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { Roles, CurrentUser, type AuthUser } from '../../common/auth/auth-user';
import { LeaderService } from './leader.service';
import { DispatchTaskDto, ReturnReportDto } from './dto/leader.dto';

@Controller('leader')
@Roles('leader')
export class LeaderController {
  constructor(private readonly leader: LeaderService) {}

  @Get('overview')
  overview(@CurrentUser() user: AuthUser) {
    return this.leader.overview(user);
  }

  @Post('schedules/:id/receive')
  receiveSchedule(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.leader.receiveSchedule(user, id);
  }

  @Post('dispatch')
  dispatchTask(@CurrentUser() user: AuthUser, @Body() dto: DispatchTaskDto) {
    return this.leader.dispatchTask(user, dto);
  }

  @Post('tasks/:id/withdraw')
  withdrawTask(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.leader.withdrawTask(user, id);
  }

  @Post('reports/:id/confirm')
  confirmReport(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.leader.confirmReport(user, id);
  }

  @Post('reports/:id/return')
  returnReport(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ReturnReportDto) {
    return this.leader.returnReport(user, id, dto);
  }

  @Post('schedules/:id/complete')
  completeSchedule(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.leader.completeSchedule(user, id);
  }
}