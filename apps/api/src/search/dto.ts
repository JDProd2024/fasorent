import { ApiPropertyOptional } from '@nestjs/swagger';
import { ItemCondition, PriceUnit } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const list = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.split(',').filter(Boolean) : value;
const bool = ({ value }: { value: unknown }) => (value === 'true' ? true : value === 'false' ? false : value);

export const SORTS = ['relevance', 'newest', 'price_asc', 'price_desc', 'distance'] as const;

/**
 * Paramètres connus de la recherche. Les filtres d'attributs s'écrivent a.<clé>=valeur,
 * a.<clé>.min= / a.<clé>.max= pour les nombres, a.<clé>=v1,v2 pour les listes.
 */
export class SearchQuery {
  @ApiPropertyOptional({ description: 'Mot-clé, accents facultatifs', example: 'chapiteau reception' })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  q?: string;

  @ApiPropertyOptional({
    description: 'Slug de catégorie (sous-catégories incluses)',
    example: 'evenementiel',
  })
  @IsOptional()
  @Matches(/^[a-z0-9-]{1,80}$/)
  category?: string;

  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) city?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) commune?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) district?: string;

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsLatitude() lat?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsLongitude() lng?: number;

  @ApiPropertyOptional({ description: 'Rayon en km autour de lat/lng', default: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.1)
  @Max(200)
  radiusKm?: number;

  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) priceMin?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) priceMax?: number;

  @ApiPropertyOptional({ enum: PriceUnit })
  @IsOptional()
  @IsEnum(PriceUnit)
  priceUnit?: PriceUnit;

  @ApiPropertyOptional({ description: 'États acceptés, séparés par des virgules', example: 'NEW,VERY_GOOD' })
  @IsOptional()
  @Transform(list)
  @IsArray()
  @ArrayMaxSize(4)
  @IsEnum(ItemCondition, { each: true })
  condition?: ItemCondition[];

  @ApiPropertyOptional({ description: 'Modes de remise acceptés', example: 'owner,partner' })
  @IsOptional()
  @Transform(list)
  @IsArray()
  @ArrayMaxSize(3)
  @IsIn(['pickup', 'owner', 'partner'], { each: true })
  delivery?: ('pickup' | 'owner' | 'partner')[];

  @ApiPropertyOptional({ description: 'Propriétaire à identité (ou entreprise) vérifiée' })
  @IsOptional()
  @Transform(bool)
  @IsBoolean()
  verified?: boolean;

  @ApiPropertyOptional({ description: 'Disponible du… (avec endsAt)', example: '2027-03-01T08:00:00Z' })
  @IsOptional()
  @IsDateString({ strict: true })
  startsAt?: string;

  @ApiPropertyOptional({ example: '2027-03-03T18:00:00Z' })
  @IsOptional()
  @IsDateString({ strict: true })
  endsAt?: string;

  @ApiPropertyOptional({ description: 'Nombre d’unités disponibles voulu (avec les dates)', default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  quantity?: number;

  @ApiPropertyOptional({ enum: SORTS })
  @IsOptional()
  @IsIn(SORTS)
  sort?: (typeof SORTS)[number];

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  page?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  pageSize?: number;

  @ApiPropertyOptional({ description: 'Langue des libellés' })
  @IsOptional()
  @IsIn(['fr', 'en'])
  locale?: string;
}

export class SuggestQuery {
  @ApiPropertyOptional({ example: 'chapit' })
  @IsString()
  @Length(2, 60)
  q: string;
}
