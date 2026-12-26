import { Body, Controller, Delete, Get, Param, Post, Put } from '@nestjs/common';
import { AuthUser, CurrentUser, Roles } from '../../common/auth/auth-user';
import { WorkerService } from './worker.service';
import {
  AttendanceActionDto,
  CreateDefectDto,
  CreateLogisticsDto,
  EditDefectDto,
  ResubmitLogisticsDto,
  SaveHourlyDto,
  SubmitTotalDto,
} from './dto/worker.dto';

@Controller('worker')
@Roles('worker')
export class WorkerController {
  constructor(private readonly service: WorkerService) {}

  @Get('overview')
  overview(@CurrentUser() user: AuthUser): Promise<Record<string, unknown>> {
    return this.service.overview(user);
  }

  @Post('attendance')
  attendance(@CurrentUser() user: AuthUser, @Body() dto: AttendanceActionDto): Promise<Record<string, unknown>> {
    return this.service.attendance(user, dto);
  }

  @Post('tasks/:id/start')
  startTask(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<Record<string, unknown>> {
    return this.service.startTask(user, id);
  }

  @Post('tasks/:id/finish')
  finishTask(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<Record<string, unknown>> {
    return this.service.finishTask(user, id);
  }

  @Put('tasks/:id/hourly')
  saveHourly(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: SaveHourlyDto,
  ): Promise<Record<string, unknown>> {
    return this.service.saveHourly(user, id, dto);
  }

  @Delete('tasks/:id/hourly/:slot')
  deleteHourly(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Param('slot') slot: string,
  ): Promise<Record<string, unknown>> {
    return this.service.deleteHourly(user, id, slot);
  }

  @Post('tasks/:id/submit')
  submitTotal(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: SubmitTotalDto,
  ): Promise<Record<string, unknown>> {
    return this.service.submitTotal(user, id, dto);
  }

  @Post('defects')
  createDefect(@CurrentUser() user: AuthUser, @Body() dto: CreateDefectDto): Promise<Record<string, unknown>> {
    return this.service.createDefect(user, dto);
  }

  @Post('defects/:id/withdraw')
  withdrawDefect(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<Record<string, unknown>> {
    return this.service.withdrawDefect(user, id);
  }

  @Put('defects/:id')
  editDefect(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: EditDefectDto,
  ): Promise<Record<string, unknown>> {
    return this.service.editDefect(user, id, dto);
  }

  @Post('defects/:id/resubmit')
  resubmitDefect(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<Record<string, unknown>> {
    return this.service.resubmitDefect(user, id);
  }

  @Post('logistics')
  createLogistics(@CurrentUser() user: AuthUser, @Body() dto: CreateLogisticsDto): Promise<Record<string, unknown>> {
    return this.service.createLogistics(user, dto);
  }

  @Post('logistics/:id/resubmit')
  resubmitLogistics(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() dto: ResubmitLogisticsDto,
  ): Promise<Record<string, unknown>> {
    return this.service.resubmitLogistics(user, id, dto);
  }

  @Post('rework/:id/start')
  startRework(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<Record<string, unknown>> {
    return this.service.startRework(user, id);
  }

  @Post('rework/:id/finish')
  finishRework(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<Record<string, unknown>> {
    return this.service.finishRework(user, id);
  }
}