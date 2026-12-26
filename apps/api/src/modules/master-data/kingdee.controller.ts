import { Controller, Get, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, Roles } from '../../common/auth/auth-user';
import { MasterDataService } from './master-data.service';
import { KingdeeSyncService } from './kingdee-sync.service';
import { KingdeeOrdersQueryDto, KingdeeWorkOrdersQueryDto } from './dto/master-data.dto';

@Controller('kingdee')
export class KingdeeController {
  constructor(
    private readonly service: MasterDataService,
    private readonly syncService: KingdeeSyncService,
  ) {}

  @Get('orders')
  @Roles('admin', 'manager', 'statistician')
  orders(@Query() q: KingdeeOrdersQueryDto): Promise<unknown[]> {
    return this.service.listKingdeeOrders(q.query);
  }

  @Get('work-orders')
  @Roles('admin')
  workOrders(@Query() q: KingdeeWorkOrdersQueryDto): Promise<Record<string, unknown>> {
    return this.syncService.listWorkOrders(q);
  }

  @Get('sync-status')
  @Roles('admin')
  syncStatus(): Promise<Record<string, unknown>> {
    return this.syncService.getSyncStatus();
  }

  @Get('sync-runs')
  @Roles('admin', 'manager')
  syncRuns(@Query('limit') limit?: string): Promise<unknown[]> {
    const n = Number(limit);
    return this.syncService.listSyncRuns(Number.isFinite(n) && n > 0 ? n : 30);
  }

  @Post('sync')
  @Roles('admin', 'manager')
  sync(@CurrentUser() user: AuthUser): Promise<Record<string, unknown>> {
    return this.syncService.manualSync(user);
  }
}