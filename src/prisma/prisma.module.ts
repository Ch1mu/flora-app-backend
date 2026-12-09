import { InventoryService } from '../stock/inventory.service';
import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';

@Global()
@Module({
  providers: [PrismaService, InventoryService],
  exports: [PrismaService, InventoryService],
})
export class PrismaModule {}
