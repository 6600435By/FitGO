import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsISO8601,
  IsOptional,
  IsString,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export class SplitSessionMemberInputDto {
  @IsOptional()
  @IsString()
  clientId?: string;

  @ValidateIf((o: SplitSessionMemberInputDto) => !o.clientId?.trim())
  @IsString()
  @MinLength(5)
  phone?: string;

  @ValidateIf((o: SplitSessionMemberInputDto) => !o.clientId?.trim())
  @IsString()
  @MinLength(1)
  firstName?: string;

  @ValidateIf((o: SplitSessionMemberInputDto) => !o.clientId?.trim())
  @IsString()
  @MinLength(1)
  lastName?: string;

  @IsOptional()
  @IsString()
  clientExternalId?: string;
}

export class CreateSplitSessionDto {
  @IsISO8601()
  startAt!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(2)
  @ValidateNested({ each: true })
  @Type(() => SplitSessionMemberInputDto)
  members!: SplitSessionMemberInputDto[];
}

export class UpdateSplitSessionDto {
  @IsOptional()
  @IsISO8601()
  startAt?: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(2)
  @ValidateNested({ each: true })
  @Type(() => SplitSessionMemberInputDto)
  members?: SplitSessionMemberInputDto[];
}
