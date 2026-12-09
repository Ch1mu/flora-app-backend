import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Min,
} from 'class-validator';
export class SaveUserDto {
  @IsString() @Length(1, 100) name: string;
  @IsEmail() email: string;
  @IsOptional() @IsString() @Length(12, 128) password?: string;
  @IsIn(['ADMIN', 'USUARIO', 'GESTOR']) role: 'ADMIN' | 'USUARIO' | 'GESTOR';
  @IsBoolean() isActive: boolean;
  @IsArray()
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  branchIds: number[];
}
export class SaveBranchDto {
  @IsString() @Length(1, 100) name: string;
}
