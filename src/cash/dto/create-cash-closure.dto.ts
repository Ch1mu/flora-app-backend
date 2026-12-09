import { Type } from 'class-transformer';
import {
  IsDateString,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Min,
  MaxLength,
} from 'class-validator';
export class CreateCashClosureDto {
  @Type(() => Number) @IsInt() @Min(1) branchId: number;
  @IsDateString() date: string;
  @IsObject() items: Record<string, number>;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}
