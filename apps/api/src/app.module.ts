import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { CoreModule } from './common/core.module';
import { RequestIdMiddleware } from './common/request-id.middleware';
import { ResponseInterceptor } from './common/response.interceptor';
import { AllExceptionsFilter } from './common/http-exception.filter';
import { SessionAuthGuard } from './common/auth/session-auth.guard';
import { RolesGuard } from './common/auth/roles.guard';
import { HealthController } from './modules/health/health.controller';
import { OpenApiController } from './modules/contract/openapi.controller';
import { AuthModule } from './modules/auth/auth.module';
import { MasterDataModule } from './modules/master-data/master-data.module';
import { WorkerModule } from './modules/worker/worker.module';
import { LeaderModule } from './modules/leader/leader.module';
import { StatsModule } from './modules/stats/stats.module';
import { ManagerModule } from './modules/manager/manager.module';
import { WarehouseModule } from './modules/warehouse/warehouse.module';
import { QualityModule } from './modules/quality/quality.module';
import { ReturnsModule } from './modules/returns/returns.module';

@Module({
  imports: [CoreModule, AuthModule, MasterDataModule, WorkerModule, LeaderModule, StatsModule, ManagerModule, WarehouseModule, QualityModule, ReturnsModule],
  controllers: [HealthController, OpenApiController],
  providers: [
    { provide: APP_GUARD, useClass: SessionAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes('{*path}');
  }
}