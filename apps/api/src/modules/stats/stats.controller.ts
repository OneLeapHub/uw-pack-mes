import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { Roles, CurrentUser, type AuthUser } from '../../common/auth/auth-user';
import { StatsService } from './stats.service';
import {
  BatchReviewStatsDto,
  CreateStatsExportDto,
  EditStatsReportDto,
  ReturnStatsReportDto,
} from './dto/stats.dto';

@Controller('stats')
@Roles('statistician')
export class StatsController {
  constructor(private readonly stats: StatsService) {}

  @Get('overview')
  overview(@CurrentUser() user: AuthUser) {
    return this.stats.overview(user);
  }

  @Post('reports/batch-review')
  batchReview(@CurrentUser() user: AuthUser, @Body() dto: BatchReviewStatsDto) {
    return this.stats.batchReview(user, dto);
  }

  @Post('reports/:id/review')
  reviewReport(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.stats.reviewReport(user, id);
  }

  @Post('reports/:id/return')
  returnReport(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ReturnStatsReportDto) {
    return this.stats.returnReport(user, id, dto);
  }

  @Post('reports/:id/edit')
  editReport(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: EditStatsReportDto) {
    return this.stats.editReport(user, id, dto);
  }

  @Post('exports')
  logExport(@CurrentUser() user: AuthUser, @Body() dto: CreateStatsExportDto) {
    return this.stats.logExport(user, dto);
  }
}