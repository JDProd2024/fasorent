import { ApiProperty, ApiPropertyOptional, PartialType, OmitType } from '@nestjs/swagger';
import { AssetStatus, BookingMode, ItemCondition, PriceUnit } from '@prisma/client';
import { Type } from 'class-transformer';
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
  IsObject,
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
import { ListingStatus } from '@fasorent/types';

const MAX_AMOUNT = 1_000_000_000_000; // 1 000 milliards de F CFA : borne de saisie

export class CreateListingDto {
  @ApiProperty({ description: 'Sous-catégorie (feuille de l’arbre)' })
  @IsUUID()
  categoryId: string;

  @ApiPropertyOptional({ description: 'Publier au nom d’une organisation (capacité org.listings.manage)' })
  @IsOptional()
  @IsUUID()
  organizationId?: string;

  @ApiPropertyOptional({
    description: 'Agence de l’organisation (imposée pour un membre rattaché à une agence)',
  })
  @IsOptional()
  @IsUUID()
  agencyId?: string;

  @ApiProperty({ example: 'Chapiteau 10 × 20 m avec bâches latérales' })
  @IsString()
  @Length(5, 120)
  title: string;

  @ApiProperty()
  @IsString()
  @Length(20, 5000)
  description: string;

  @ApiPropertyOptional({ enum: ItemCondition })
  @IsOptional()
  @IsEnum(ItemCondition)
  condition?: ItemCondition;

  @ApiPropertyOptional({ enum: BookingMode, description: 'Par défaut : celui de la catégorie' })
  @IsOptional()
  @IsEnum(BookingMode)
  bookingMode?: BookingMode;

  @ApiProperty({ description: 'Prix en unité mineure de la devise (F CFA : sans décimales)', example: 75000 })
  @IsInt()
  @Min(1)
  @Max(MAX_AMOUNT)
  basePriceAmount: number;

  @ApiProperty({ enum: PriceUnit })
  @IsEnum(PriceUnit)
  basePriceUnit: PriceUnit;

  @ApiPropertyOptional({ example: 50000 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_AMOUNT)
  depositAmount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(15)
  @Max(527_040)
  minDurationMinutes?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(15)
  @Max(527_040)
  maxDurationMinutes?: number;

  @ApiPropertyOptional({ description: 'Délai de préparation entre deux locations' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_080)
  preparationMinutes?: number;

  @ApiPropertyOptional() @IsOptional() @IsBoolean() pickupEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() ownerDeliveryEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() partnerDeliveryEnabled?: boolean;

  @ApiPropertyOptional({ description: 'Conditions particulières de location' })
  @IsOptional()
  @IsString()
  @MaxLength(3000)
  conditions?: string;

  @ApiProperty({ example: 'Ouagadougou' })
  @IsString()
  @Length(2, 80)
  city: string;

  @ApiPropertyOptional({ example: 'Arrondissement 4' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  commune?: string;

  @ApiPropertyOptional({ example: 'Gounghin' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  district?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsLatitude()
  latitude?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsLongitude()
  longitude?: number;

  @ApiPropertyOptional({
    description: 'Valeurs des attributs de la catégorie, par clé ; null efface',
    example: { capacite: 200 },
  })
  @IsOptional()
  @IsObject()
  attributes?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Nombre d’unités physiques identiques à créer (§3.6)', default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  quantity?: number;
}

export class UpdateListingDto extends PartialType(
  OmitType(CreateListingDto, ['organizationId', 'agencyId', 'quantity'] as const),
) {}

export class MediaItemDto {
  @ApiProperty()
  @IsUUID()
  mediaId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isCover?: boolean;
}

export class SetMediaDto {
  @ApiProperty({ type: [MediaItemDto], description: 'Liste complète et ordonnée ; remplace la précédente' })
  @IsArray()
  @ArrayMaxSize(21)
  @ValidateNested({ each: true })
  @Type(() => MediaItemDto)
  items: MediaItemDto[];
}

export class MyListingsQuery {
  @ApiPropertyOptional({ enum: Object.values(ListingStatus) })
  @IsOptional()
  @IsIn(Object.values(ListingStatus))
  status?: ListingStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  organizationId?: string;
}

export class ReasonDto {
  @ApiProperty({ minLength: 10, example: 'Photos ne correspondant pas au bien décrit' })
  @IsString()
  @Length(10, 1000)
  reason: string;
}

export class OptionalReasonDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

export class ModerationQueueQuery {
  @ApiPropertyOptional({ enum: ['SUBMITTED', 'IN_REVIEW', 'SUSPENDED', 'PUBLISHED', 'REFUSED'] })
  @IsOptional()
  @IsIn(['SUBMITTED', 'IN_REVIEW', 'SUSPENDED', 'PUBLISHED', 'REFUSED'])
  status?: ListingStatus;

  @ApiPropertyOptional({ default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  cursor?: string;
}

// ─── inventaire ───

export class CreateAssetDto {
  @ApiPropertyOptional({ example: 'CH-0042', description: 'Numéro d’inventaire ; généré si absent' })
  @IsOptional()
  @Matches(/^[A-Za-z0-9._-]{1,40}$/)
  inventoryNumber?: string;

  @ApiPropertyOptional({ enum: ItemCondition })
  @IsOptional()
  @IsEnum(ItemCondition)
  condition?: ItemCondition;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  locationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class UpdateAssetDto extends PartialType(OmitType(CreateAssetDto, ['inventoryNumber'] as const)) {
  @ApiPropertyOptional({
    enum: [AssetStatus.AVAILABLE, AssetStatus.RETIRED],
    description: 'RETIRED : retire définitivement l’unité',
  })
  @IsOptional()
  @IsIn([AssetStatus.AVAILABLE, AssetStatus.RETIRED])
  status?: AssetStatus;
}

export class PeriodDto {
  @ApiProperty({ example: '2027-03-01T08:00:00Z' })
  @IsDateString({ strict: true })
  startsAt: string;

  @ApiProperty({ example: '2027-03-03T18:00:00Z' })
  @IsDateString({ strict: true })
  endsAt: string;
}

export class MaintenanceDto extends PeriodDto {
  @ApiProperty()
  @IsString()
  @Length(3, 1000)
  description: string;

  @ApiPropertyOptional({ description: 'Coût en unité mineure' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_AMOUNT)
  costAmount?: number;
}

export class BlockDto extends PeriodDto {
  @ApiPropertyOptional({ description: 'Unité visée ; absent = toutes les unités actives' })
  @IsOptional()
  @IsUUID()
  assetId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class InventoryLocationDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  organizationId?: string;

  @ApiProperty({ example: 'Dépôt de Kossodo' })
  @IsString()
  @Length(2, 80)
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string;

  @ApiPropertyOptional() @IsOptional() @IsLatitude() latitude?: number;
  @ApiPropertyOptional() @IsOptional() @IsLongitude() longitude?: number;
}

// ─── vérifications (revue manuelle, en attendant le prestataire KYC) ───

export class VerificationDecisionDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() userId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() organizationId?: string;

  @ApiProperty({ enum: ['IDENTITY', 'BUSINESS'] })
  @IsIn(['IDENTITY', 'BUSINESS'])
  kind: 'IDENTITY' | 'BUSINESS';

  @ApiProperty({ enum: ['VERIFIED', 'REFUSED', 'SUSPENDED'] })
  @IsIn(['VERIFIED', 'REFUSED', 'SUSPENDED'])
  status: 'VERIFIED' | 'REFUSED' | 'SUSPENDED';

  @ApiPropertyOptional({ description: 'Fin de validité' })
  @IsOptional()
  @IsDateString({ strict: true })
  expiresAt?: string;

  @ApiProperty({ minLength: 10 })
  @IsString()
  @Length(10, 500)
  justification: string;
}
