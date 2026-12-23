import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CancellationReason, DeliveryMode, DeliveryStatus, PaymentMethod, PriceUnit } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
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
import { BookingStatus } from '@fasorent/types';

const MAX_AMOUNT = 1_000_000_000_000;

export class BookingItemDto {
  @ApiProperty()
  @IsUUID()
  listingId: string;

  @ApiPropertyOptional({ default: 1, minimum: 1, maximum: 500 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  quantity?: number;
}

export class DeliveryRequestDto {
  @ApiProperty({ enum: DeliveryMode })
  @IsEnum(DeliveryMode)
  mode: DeliveryMode;

  @ApiPropertyOptional({ description: 'Zone de livraison du propriétaire (obligatoire hors retrait)' })
  @IsOptional()
  @IsUUID()
  zoneId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(5, 500)
  address?: string;

  @ApiPropertyOptional({ description: 'Prévoir aussi le retour par le même mode' })
  @IsOptional()
  @IsBoolean()
  withReturn?: boolean;
}

/** Demande de devis ou de réservation. Aucun montant n'est accepté du client (§4.4). */
export class QuoteDto {
  @ApiProperty({ type: [BookingItemDto], description: 'Annonces d’un même propriétaire (A-04)' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => BookingItemDto)
  items: BookingItemDto[];

  @ApiProperty({ example: '2027-03-01T08:00:00Z' })
  @IsDateString({ strict: true })
  startsAt: string;

  @ApiProperty({ example: '2027-03-03T08:00:00Z' })
  @IsDateString({ strict: true })
  endsAt: string;

  @ApiPropertyOptional({ enum: PaymentMethod, default: PaymentMethod.PLATFORM })
  @IsOptional()
  @IsEnum(PaymentMethod)
  paymentMethod?: PaymentMethod;

  @ApiPropertyOptional({ type: DeliveryRequestDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => DeliveryRequestDto)
  delivery?: DeliveryRequestDto;
}

export class CreateBookingDto extends QuoteDto {
  @ApiPropertyOptional({ description: 'Message au propriétaire' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  message?: string;
}

export class BookingsQuery {
  @ApiPropertyOptional({ enum: ['renter', 'owner'], default: 'renter' })
  @IsOptional()
  @IsIn(['renter', 'owner'])
  as?: 'renter' | 'owner';

  @ApiPropertyOptional({ enum: Object.values(BookingStatus) })
  @IsOptional()
  @IsIn(Object.values(BookingStatus))
  status?: BookingStatus;

  @ApiPropertyOptional({ description: 'Réservations d’une organisation (capacité org.bookings.manage)' })
  @IsOptional()
  @IsUUID()
  organizationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  cursor?: string;
}

export class CancelBookingDto {
  @ApiPropertyOptional({ enum: CancellationReason })
  @IsOptional()
  @IsEnum(CancellationReason)
  reason?: CancellationReason;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  details?: string;
}

export class RejectBookingDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

export class ExtensionDto {
  @ApiProperty()
  @IsDateString({ strict: true })
  newEndsAt: string;
}

export class SignDto {
  @ApiProperty({ example: '123456' })
  @Matches(/^\d{6}$/)
  code: string;
}

export class HandoverDto {
  @ApiPropertyOptional({ description: 'Par défaut : maintenant' })
  @IsOptional()
  @IsDateString({ strict: true })
  occurredAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  place?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  presentPersons?: string;

  @ApiProperty({ description: 'État constaté, par unité ou élément', example: { 'U-001': 'bon état' } })
  @IsObject()
  conditionReport: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  damagesDeclared?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comments?: string;

  @ApiProperty({ type: [String], description: 'Photos du constat (1 au moins, 30 au plus)' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(30)
  @IsUUID('all', { each: true })
  mediaIds: string[];
}

// ───────────── Calendrier et tarifs de l'annonce (propriétaire) ─────────────

export class AvailabilityRuleDto {
  @ApiProperty({ type: [Number], example: [1, 2, 3, 4, 5], description: '1 = lundi … 7 = dimanche' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(7, { each: true })
  weekdays: number[];

  @ApiProperty({ example: '08:00' })
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  startTime: string;

  @ApiProperty({ example: '18:00' })
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/)
  endTime: string;

  @ApiPropertyOptional({ example: '2027-01-01' })
  @IsOptional()
  @IsDateString({ strict: true })
  validFrom?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString({ strict: true })
  validTo?: string;
}

export class AvailabilityRulesDto {
  @ApiProperty({
    type: [AvailabilityRuleDto],
    description: 'Remplace toutes les plages ; vide = toujours ouvert',
  })
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => AvailabilityRuleDto)
  rules: AvailabilityRuleDto[];
}

export class PricingRuleDto {
  @ApiProperty({ enum: ['DEGRESSIVE', 'LONG_TERM', 'CUSTOM'] })
  @IsIn(['DEGRESSIVE', 'LONG_TERM', 'CUSTOM'])
  kind: 'DEGRESSIVE' | 'LONG_TERM' | 'CUSTOM';

  @ApiProperty({ enum: PriceUnit })
  @IsEnum(PriceUnit)
  unit: PriceUnit;

  @ApiPropertyOptional({ description: 'Durée minimale (remises)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(527_040)
  minDurationMinutes?: number;

  @ApiPropertyOptional({ description: 'Prix unitaire (tarif personnalisé)' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_AMOUNT)
  amount?: number;

  @ApiPropertyOptional({ description: 'Remise en points de base (1000 = 10 %)' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(9_000)
  percentOffBps?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  priority?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString({ strict: true })
  validFrom?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString({ strict: true })
  validTo?: string;
}

export class SeasonalPriceDto {
  @ApiPropertyOptional({ example: 'Saison des mariages' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;

  @ApiProperty({ example: '2027-12-15' })
  @IsDateString({ strict: true })
  startsOn: string;

  @ApiProperty({ example: '2028-01-05' })
  @IsDateString({ strict: true })
  endsOn: string;

  @ApiProperty({ enum: PriceUnit })
  @IsEnum(PriceUnit)
  unit: PriceUnit;

  @ApiProperty()
  @IsInt()
  @Min(0)
  @Max(MAX_AMOUNT)
  amount: number;
}

export class DeliveryZoneDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  organizationId?: string;

  @ApiProperty({ example: 'Ouaga centre' })
  @IsString()
  @Length(2, 80)
  name: string;

  @ApiProperty({ example: 'Ouagadougou' })
  @IsString()
  @Length(2, 80)
  city: string;

  @ApiProperty()
  @IsInt()
  @Min(0)
  @Max(MAX_AMOUNT)
  feeAmount: number;

  @ApiPropertyOptional({ default: 24 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(720)
  leadTimeHours?: number;
}

export class DeliveryUpdateDto {
  @ApiProperty({ enum: [DeliveryStatus.IN_TRANSIT, DeliveryStatus.DELIVERED, DeliveryStatus.FAILED] })
  @IsIn([DeliveryStatus.IN_TRANSIT, DeliveryStatus.DELIVERED, DeliveryStatus.FAILED])
  status: DeliveryStatus;

  @ApiPropertyOptional({ description: 'Photo de remise (obligatoire pour DELIVERED)' })
  @IsOptional()
  @IsUUID()
  proofMediaId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  partnerOrgId?: string;
}

export class AssignPartnerDto {
  @ApiProperty({ description: 'Organisation partenaire de livraison' })
  @IsUUID()
  partnerOrgId: string;
}
