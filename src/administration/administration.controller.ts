import { withClosurePaymentMappings } from '../platform/closure-prefill';
import { InventoryService } from '../stock/inventory.service';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Put,
  Post,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { currentTenant } from '../platform/context';
import { ConfigurationDto } from './configuration.dto';
import { SaveUserDto } from './administration.dto';

const userSelect = {
  id: true,
  name: true,
  email: true,
  isActive: true,
  role: true,
  branches: { select: { branchId: true } },
} as const;
@Controller('administration')
export class AdministrationController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
  ) {}
  @Get('configuration')
  configuration() {
    const { tenant, settings } = currentTenant();
    return {
      tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name },
      plan: tenant.plan,
      features: tenant.features,
      settings,
    };
  }
  @Put('configuration')
  async saveConfiguration(@Body() dto: ConfigurationDto) {
    for (const items of [dto.paymentMethods, dto.closureItems]) {
      if (
        !items.some((item) => item.enabled) ||
        new Set(items.map((item) => item.code)).size !== items.length
      )
        throw new BadRequestException(
          'Debe haber opciones activas y códigos únicos',
        );
    }
    if (
      !dto.discounts.percentages.includes(0) ||
      dto.discounts.percentages.some(
        (value) => value > dto.discounts.maxPercentage,
      ) ||
      new Set(dto.discounts.percentages).size !==
        dto.discounts.percentages.length
    )
      throw new BadRequestException(
        'Los descuentos deben incluir cero, ser únicos y respetar el máximo',
      );
    const { inventoryMigrationBranchId, ...provided } = dto;
    const settings = withClosurePaymentMappings(provided);
    const assigned = settings.closureItems
      .filter((item) => item.enabled)
      .flatMap((item) => item.paymentMethodCodes ?? []);
    if (new Set(assigned).size !== assigned.length)
      throw new BadRequestException(
        'Cada medio de pago puede precargar un solo ítem de cierre habilitado',
      );
    await this.prisma.$transaction(
      async (tx) => {
        await this.inventory.configure(
          tx,
          settings.inventory.mode,
          inventoryMigrationBranchId,
        );
        await tx.tenantConfiguration.update({
          where: { id: 'default' },
          data: { settings: JSON.parse(JSON.stringify(settings)) },
        });
      },
      { timeout: 15000 },
    );
    return settings;
  }

  @Get('users')
  async users() {
    return (
      await this.prisma.user.findMany({
        select: userSelect,
        orderBy: { id: 'asc' },
      })
    ).map(({ branches, ...user }) => ({
      ...user,
      branchIds: branches.map((branch) => branch.branchId),
    }));
  }
  @Post('users')
  async createUser(@Body() dto: SaveUserDto) {
    if (!dto.password) throw new BadRequestException('Se requiere contraseña');
    return this.saveUser(dto);
  }
  @Put('users/:id')
  updateUser(@Param('id', ParseIntPipe) id: number, @Body() dto: SaveUserDto) {
    return this.saveUser(dto, id);
  }

  private async saveUser(dto: SaveUserDto, id?: number) {
    if (dto.role !== 'ADMIN' && !dto.branchIds.length)
      throw new BadRequestException('Asigne al menos una sucursal');
    const passwordHash = dto.password
      ? await bcrypt.hash(dto.password, 12)
      : undefined;
    return this.prisma.$transaction(
      async (tx) => {
        if (
          (await tx.branch.count({ where: { id: { in: dto.branchIds } } })) !==
          dto.branchIds.length
        )
          throw new BadRequestException('Sucursal inválida');
        const previous = id
          ? await tx.user.findUnique({ where: { id } })
          : undefined;
        if (id && !previous)
          throw new NotFoundException('Usuario no encontrado');
        if (
          previous?.role === 'ADMIN' &&
          previous.isActive &&
          (dto.role !== 'ADMIN' || !dto.isActive) &&
          (await tx.user.count({ where: { role: 'ADMIN', isActive: true } })) <=
            1
        )
          throw new ConflictException('Debe quedar al menos un ADMIN activo');
        const data = {
          name: dto.name.trim(),
          email: dto.email.trim().toLowerCase(),
          role: dto.role,
          isActive: dto.isActive,
          ...(passwordHash ? { passwordHash } : {}),
        };
        const user = id
          ? await tx.user.update({ where: { id }, data })
          : await tx.user.create({
              data: { ...data, passwordHash: passwordHash! },
            });
        await tx.userBranch.deleteMany({ where: { userId: user.id } });
        await tx.userBranch.createMany({
          data: dto.branchIds.map((branchId) => ({
            userId: user.id,
            branchId,
          })),
        });
        return {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          isActive: user.isActive,
          branchIds: dto.branchIds,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  }
}
