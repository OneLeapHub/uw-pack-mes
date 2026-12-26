import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { CurrentUser, Roles, type AuthUser } from '../../common/auth/auth-user';
import { QualityService } from './quality.service';
import {
  CreateInspectionDto,
  JudgeDefectDto,
  ReceiveDefectDto,
} from './dto/quality.dto';

@Controller('quality')
@Roles('quality', 'statistician')
export class QualityController {
  constructor(private readonly quality: QualityService) {}

  /** 品质总览：品质全部；统计员只读 */
  @Get('overview')
  overview(@CurrentUser() user: AuthUser) {
    return this.quality.overview(user);
  }

  /** 次品接收核对（仅品质） */
  @Post('defects/:no/receive')
  @Roles('quality')
  receive(
    @CurrentUser() user: AuthUser,
    @Param('no') no: string,
    @Body() dto: ReceiveDefectDto,
  ) {
    return this.quality.receiveDefect(user, no, dto);
  }

  /** 次品判定处置：返修 / 报废 / 退回（仅品质） */
  @Post('defects/:no/judge')
  @Roles('quality')
  judge(
    @CurrentUser() user: AuthUser,
    @Param('no') no: string,
    @Body() dto: JudgeDefectDto,
  ) {
    return this.quality.judgeDefect(user, no, dto);
  }

  /** 首样件检测登记 / 待复检任务复检登记（仅品质） */
  @Post('inspections')
  @Roles('quality')
  createInspection(@CurrentUser() user: AuthUser, @Body() dto: CreateInspectionDto) {
    return this.quality.createInspection(user, dto);
  }
}