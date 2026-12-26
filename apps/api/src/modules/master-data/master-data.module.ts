import { Module } from '@nestjs/common';
import { MasterDataController } from './master-data.controller';
import { KingdeeController } from './kingdee.controller';
import { MasterDataService } from './master-data.service';

@Module({
  controllers: [MasterDataController, KingdeeController],
  providers: [MasterDataService],
})
export class MasterDataModule {}