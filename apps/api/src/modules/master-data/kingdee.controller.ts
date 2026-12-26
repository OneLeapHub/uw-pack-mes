import { Controller, Get, Post, Query } from '@nestjs/common';
import { AuthUser, CurrentUser, Roles } from '../../common/auth/auth-user';
import { MasterDataService } from './master-data.service';
import { KingdeeOrdersQueryDto } from './dto/master-data.dto';

@Controller('kingdee')
export class KingdeeController {
  constructor(private readonly service: MasterDataService) {}

  @Get('orders')
  @Roles('admin', 'manager', 'statistician')
  orders(@Query() q: KingdeeOrdersQueryDto): Promise<unknown[]> {
    return this.service.listKingdeeOrders(q.query);
  }

  @Get('sync-runs')
  @Roles('admin', 'manager')
  syncRuns(): Promise<unknown[]> {
    return this.service.listKingdeeSyncRuns();
  }

  @Post('sync')
  @Roles('admin', 'manager')
  sync(@CurrentUser() user: AuthUser): Promise<unknown> {
    return this.service.manualKingdeeSync(user);
  }
}