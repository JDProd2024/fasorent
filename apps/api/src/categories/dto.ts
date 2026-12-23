import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AttributeType, BookingMode, RegulationLevel, TimeGranularity } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { IsLabels, Labels } from '../common/validation/labels';

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const KEY = /^[a-z][a-z0-9_]{1,40}$/;

export class TranslationDto {
  @ApiProperty({ example: 'fr' })
  @Matches(/^[a-z]{2}$/)
  locale: string;

  @ApiProperty({ example: 'Événementiel' })
  @IsString()
  @Length(2, 80)
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;
}

class CategorySettingsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  position?: number;

  @ApiPropertyOptional({ enum: RegulationLevel })
  @IsOptional()
  @IsEnum(RegulationLevel)
  regulationLevel?: RegulationLevel;

  @ApiPropertyOptional({ enum: TimeGranularity })
  @IsOptional()
  @IsEnum(TimeGranularity)
  timeGranularity?: TimeGranularity;

  @ApiPropertyOptional({ enum: BookingMode })
  @IsOptional()
  @IsEnum(BookingMode)
  defaultBookingMode?: BookingMode;

  @ApiPropertyOptional({ description: 'A-09 : blocage temporaire (minutes)' })
  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(120)
  holdMinutes?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(168)
  acceptHours?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(72)
  paymentHours?: number;

  @ApiPropertyOptional({ description: 'A-16' })
  @IsOptional()
  @IsBoolean()
  allowDirectPayment?: boolean;

  @ApiPropertyOptional({ description: 'Obligatoire pour changer le niveau de réglementation ou désactiver' })
  @IsOptional()
  @IsString()
  @Length(10, 500)
  justification?: string;
}

export class CreateCategoryDto extends CategorySettingsDto {
  @ApiProperty({ example: 'tentes-chapiteaux' })
  @Matches(SLUG)
  @MaxLength(80)
  slug: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  parentId?: string;

  @ApiProperty({ type: [TranslationDto], description: 'Le français est obligatoire' })
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => TranslationDto)
  translations: TranslationDto[];
}

export class UpdateCategoryDto extends CategorySettingsDto {
  @ApiPropertyOptional({ nullable: true, description: 'null = catégorie racine' })
  @IsOptional()
  @IsUUID()
  parentId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class OptionDto {
  @ApiProperty({ example: 'diesel' })
  @Matches(KEY)
  value: string;

  @ApiProperty({ example: { fr: 'Diesel' } })
  @IsLabels()
  labels: Labels;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  position?: number;
}

class AttributeFlagsDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isRequired?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isFilterable?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isVisible?: boolean;
  @ApiPropertyOptional({ description: 'Jamais affiché publiquement' })
  @IsOptional()
  @IsBoolean()
  isSensitive?: boolean;
  @ApiPropertyOptional({ description: 'Valeur validée par la modération' })
  @IsOptional()
  @IsBoolean()
  requiresValidation?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) position?: number;
  @ApiPropertyOptional({ example: 'm²' }) @IsOptional() @IsString() @MaxLength(20) unit?: string;
}

export class CreateAttributeDto extends AttributeFlagsDto {
  @ApiProperty({ example: 'places' })
  @Matches(KEY)
  key: string;

  @ApiProperty({ enum: AttributeType })
  @IsEnum(AttributeType)
  type: AttributeType;

  @ApiProperty({ example: { fr: 'Nombre de places' } })
  @IsLabels()
  labels: Labels;

  @ApiPropertyOptional({ type: [OptionDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => OptionDto)
  options?: OptionDto[];
}

export class UpdateAttributeDto extends AttributeFlagsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsLabels()
  labels?: Labels;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateOptionDto {
  @ApiPropertyOptional() @IsOptional() @IsLabels() labels?: Labels;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) position?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}
