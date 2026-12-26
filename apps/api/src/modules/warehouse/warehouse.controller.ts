import {
  Body,
  Controller,
  Get,
  Param,
  Post,
} from '@nestjs/common';
import { CurrentUser, Roles, type AuthUser } from '../../common/auth/auth-user';
import { WarehouseService } from './warehouse.service';
import {
  BulkEnteredDto,
  CreateWarehouseExportDto,
  ReasonDto,
} from './dto/warehouse.dto';

@Controller('warehouse')
@Roles('warehouse', 'statistician')
export class WarehouseController {
  constructor(private readonly warehouse: WarehouseService) {}

  /** 仓储总览：仓储全部；统计员只读 */
  @Get('overview')
  overview(@CurrentUser() user: AuthUser) {
    return this.warehouse.overview(user);
  }

  @Post('logistics/:id/confirm')
  @Roles('warehouse')
  confirm(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.warehouse.confirm(user, id);
  }

  @Post('logistics/:id/reject')
  @Roles('warehouse')
  reject(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.warehouse.reject(user, id, dto);
  }

  @Post('logistics/:id/void')
  @Roles('warehouse')
  voidLog(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.warehouse.voidLog(user, id, dto);
  }

  @Post('logistics/:id/difference')
  @Roles('warehouse')
  difference(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ReasonDto) {
    return this.warehouse.difference(user, id, dto);
  }

  @Post('logistics/:id/mark-entered')
  @Roles('warehouse')
  markEntered(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.warehouse.markEntered(user, id);
  }

  @Post('logistics/mark-entered-bulk')
  @Roles('warehouse')
  markEnteredBulk(@CurrentUser() user: AuthUser, @Body() dto: BulkEnteredDto) {
    return this.warehouse.markEnteredBulk(user, dto);
  }

  @Post('batches/generate')
  @Roles('warehouse')
  generateBatch(@CurrentUser() user: AuthUser) {
    return this.warehouse.generateBatch(user);
  }

  @Post('exports')
  @Roles('warehouse')
  exportXlsx(@CurrentUser() user: AuthUser, @Body() dto: CreateWarehouseExportDto) {
    return this.warehouse.exportXlsx(user, dto);
  }
}