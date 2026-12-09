import { Type } from 'class-transformer';
import { IsInt, IsOptional, Min } from 'class-validator';

export class UpdateStockUnitsDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) branchId?: number;
  @Type(() => Number)
  @IsInt()
  @Min(0)
  units: number;
}
