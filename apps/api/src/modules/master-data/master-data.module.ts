import { Module } from '@nestjs/common';
import { MasterDataController } from './master-data.controller';
import { KingdeeController } from './kingdee.controller';
import { MasterDataService } from './master-data.service';
import { KingdeeSyncService } from './kingdee-sync.service';

@Module({
  controllers: [MasterDataController, KingdeeController],
  providers: [MasterDataService, KingdeeSyncService],
})
export class MasterDataModule {}