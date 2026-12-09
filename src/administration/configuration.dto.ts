import { Type } from 'class-transformer';
import {
  ArrayUnique,
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDefined,
  IsBoolean,
  IsIn,
  IsNumber,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
class InventoryDto {
  @IsIn(['SHARED', 'PER_BRANCH']) mode: 'SHARED' | 'PER_BRANCH';
}
class PricingDto {
  @IsNumber() @Min(0.01) @Max(1000) multiplier: number;
  @IsNumber() @Min(0.01) @Max(1000) pdfDivisor: number;
  @IsNumber() @Min(0) @Max(10000) roundingStep: number;
}
class DiscountsDto {
  @IsNumber() @Min(0) @Max(100) maxPercentage: number;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(101)
  @IsNumber({}, { each: true })
  @Min(0, { each: true })
  @Max(100, { each: true })
  percentages: number[];
}
class ConfigItemDto {
  @IsString() @Matches(/^[a-zA-Z][a-zA-Z0-9_-]{0,49}$/) code: string;
  @IsString() @Length(1, 80) label: string;
  @IsBoolean() enabled: boolean;
}
class ClosureItemDto extends ConfigItemDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsString({ each: true })
  @Matches(/^[a-zA-Z][a-zA-Z0-9_-]{0,49}$/, { each: true })
  paymentMethodCodes?: string[];
}
export class ConfigurationDto {
  @IsDefined()
  @ValidateNested()
  @Type(() => InventoryDto)
  inventory: InventoryDto;
  @IsOptional() @IsInt() @Min(1) inventoryMigrationBranchId?: number;
  @IsDefined() @ValidateNested() @Type(() => PricingDto) pricing: PricingDto;
  @IsDefined()
  @ValidateNested()
  @Type(() => DiscountsDto)
  discounts: DiscountsDto;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ConfigItemDto)
  paymentMethods: ConfigItemDto[];
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ClosureItemDto)
  closureItems: ClosureItemDto[];
}
