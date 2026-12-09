import { Global, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { PlatformService } from './platform.service';
import { TenantMiddleware } from './tenant.middleware';
@Global()
@Module({
  providers: [PlatformService, TenantMiddleware],
  exports: [PlatformService],
})
export class PlatformModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(TenantMiddleware).forRoutes('*');
  }
}
