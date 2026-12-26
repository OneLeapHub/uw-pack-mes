import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { ClockService } from './clock.service';

@Global()
@Module({
  providers: [PrismaService, ClockService],
  exports: [PrismaService, ClockService],
})
export class CoreModule {}