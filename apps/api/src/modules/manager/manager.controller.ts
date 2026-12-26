import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { CurrentUser, Roles, type AuthUser } from '../../common/auth/auth-user';
import { ManagerService } from './manager.service';
import {
  CloseExceptionDto,
  CreateScheduleDto,
  ForceCompleteScheduleDto,
  RebindScheduleDto,
  UpdateScheduleDto,
  WithdrawScheduleDto,
} from './dto/manager.dto';

@Controller('manager')
@Roles('manager')
export class ManagerController {
  constructor(private readonly manager: ManagerService) {}

  @Get('overview')
  overview(@CurrentUser() user: AuthUser) {
    return this.manager.overview(user);
  }

  @Post('schedules')
  createSchedule(@CurrentUser() user: AuthUser, @Body() dto: CreateScheduleDto) {
    return this.manager.createSchedule(user, dto);
  }

  @Put('schedules/:id')
  updateSchedule(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: UpdateScheduleDto,
  ) {
    return this.manager.updateSchedule(user, id, dto);
  }

  @Delete('schedules/:id')
  deleteSchedule(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.manager.deleteSchedule(user, id);
  }

  @Post('schedules/:id/issue')
  issueSchedule(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.manager.issueSchedule(user, id);
  }

  @Post('schedules/:id/withdraw')
  withdrawSchedule(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: WithdrawScheduleDto,
  ) {
    return this.manager.withdrawSchedule(user, id, dto);
  }

  @Post('schedules/:id/force-complete')
  forceCompleteSchedule(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ForceCompleteScheduleDto,
  ) {
    return this.manager.forceCompleteSchedule(user, id, dto);
  }

  @Post('schedules/:id/rebind')
  rebindSchedule(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: RebindScheduleDto,
  ) {
    return this.manager.rebindSchedule(user, id, dto);
  }

  @Post('exceptions/:id/close')
  closeException(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: CloseExceptionDto,
  ) {
    return this.manager.closeException(user, id, dto);
  }
}