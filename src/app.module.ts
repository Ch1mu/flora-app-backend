import { AuditModule } from './audit/audit.module';
import { AuditInterceptor } from './audit/audit.interceptor';
import { PlatformModule } from './platform/platform.module';
import { AdministrationModule } from './administration/administration.module';
import { AccessGuard } from './platform/access.guard';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { AuthModule } from './auth/auth.module';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard';
import { BranchesModule } from './branches/branches.module';
import { OrdersModule } from './orders/orders.module';
import { PrismaModule } from './prisma/prisma.module';
import { ReportsModule } from './reports/reports.module';
import { SalesModule } from './sales/sales.module';
import { StockModule } from './stock/stock.module';
import { UsersModule } from './users/users.module';
import { AppController } from './app.controller';
import { ExpensesModule } from './expenses/expenses.module';
import { CategoriesModule } from './categories/categories.module';
import { CashModule } from './cash/cash.module';
import { SuppliersModule } from './suppliers/suppliers.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: '.env.develop' }),
    PlatformModule,
    AuditModule,
    AdministrationModule,
    PrismaModule,
    UsersModule,
    AuthModule,
    BranchesModule,
    StockModule,
    SalesModule,
    OrdersModule,
    ReportsModule,
    ExpensesModule,
    CategoriesModule,
    CashModule,
    SuppliersModule,
  ],
  controllers: [AppController],
  providers: [
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: AccessGuard },
  ],
})
export class AppModule {}
