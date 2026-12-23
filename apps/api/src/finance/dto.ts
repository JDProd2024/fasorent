import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FeePayer, OwnerType, PayoutAccountKind } from '@prisma/client';
import {
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { JustifiedDto } from '../admin/dto';

const MAX_AMOUNT = 1_000_000_000_000;

export class InitiatePaymentDto {
  @ApiProperty({ enum: ['BOOKING', 'EXTENSION', 'DEPOSIT'] })
  @IsIn(['BOOKING', 'EXTENSION', 'DEPOSIT'])
  purpose: 'BOOKING' | 'EXTENSION' | 'DEPOSIT';

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  extensionId?: string;
}

export class DirectPaymentDto {
  @ApiProperty({ description: 'Preuve du paiement (média EVIDENCE : reçu, capture Mobile Money)' })
  @IsUUID()
  proofMediaId: string;
}

export class SettleDepositDto {
  @ApiProperty({ description: 'Montant retenu (0 = restitution intégrale)' })
  @IsInt()
  @Min(0)
  @Max(MAX_AMOUNT)
  retainAmount: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(10, 1000)
  reason?: string;
}

export class RefundDto extends JustifiedDto {
  @ApiProperty()
  @IsUUID()
  transactionId: string;

  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(MAX_AMOUNT)
  amount: number;

  @ApiPropertyOptional({
    description: 'Part des frais de service remboursée (par défaut : au-delà de la location)',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  serviceFeePart?: number;
}

export class PayoutAccountDto {
  @ApiProperty({ enum: PayoutAccountKind })
  @IsEnum(PayoutAccountKind)
  kind: PayoutAccountKind;

  @ApiProperty({ example: 'orange-money-bf' })
  @IsString()
  @Length(2, 40)
  providerKey: string;

  @ApiProperty()
  @IsString()
  @Length(2, 120)
  holderName: string;

  @ApiProperty({ example: '+226 70 12 34 56' })
  @Matches(/^[+\d][\d\s]{5,33}$/)
  number: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  organizationId?: string;
}

export class PayoutRequestDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(MAX_AMOUNT)
  amount: number;

  @ApiProperty()
  @IsUUID()
  payoutAccountId: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  organizationId?: string;
}

export class ReconcileDto {
  @ApiProperty()
  @IsDateString({ strict: true })
  from: string;

  @ApiProperty()
  @IsDateString({ strict: true })
  to: string;
}

export class CommissionRuleDto extends JustifiedDto {
  @ApiProperty({ example: 'BF' })
  @Matches(/^[A-Z]{2}$/)
  countryCode: string;

  @ApiPropertyOptional({ description: 'Catégorie (vide : règle par défaut du pays)' })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ enum: OwnerType, default: OwnerType.ANY })
  @IsOptional()
  @IsEnum(OwnerType)
  ownerType?: OwnerType;

  @ApiProperty({ enum: FeePayer })
  @IsEnum(FeePayer)
  payer: FeePayer;

  @ApiPropertyOptional({ description: '1000 = 10 %' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(5_000)
  rateBps?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  fixedAmount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  minAmount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  maxAmount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  priority?: number;

  @ApiPropertyOptional({ description: 'Date d’effet (par défaut : maintenant)' })
  @IsOptional()
  @IsDateString({ strict: true })
  effectiveFrom?: string;

  @ApiPropertyOptional({ description: 'Règle remplacée : elle est close à la date d’effet' })
  @IsOptional()
  @IsUUID()
  supersedesId?: string;
}

export class SandboxSimulateDto {
  @ApiProperty({ enum: ['SUCCEEDED', 'FAILED'] })
  @IsIn(['SUCCEEDED', 'FAILED'])
  status: 'SUCCEEDED' | 'FAILED';
}
