import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { ClockService } from '../../common/clock.service';
import { Public } from '../../common/auth/auth-user';

const APP_VERSION = '0.5.0';

@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
  ) {}

  @Public()
  @Get()
  async health(): Promise<{
    status: string;
    db: string;
    version: string;
    time: string;
    bizDate: string;
    authMode: string;
  }> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      throw new ServiceUnavailableException('数据库不可用');
    }
    const now = this.clock.now();
    return {
      status: 'ok',
      db: 'up',
      version: APP_VERSION,
      time: now.toISOString(),
      bizDate: this.clock.bizDate(now),
      authMode: (process.env.AUTH_MODE ?? 'mock').toLowerCase(),
    };
  }
}