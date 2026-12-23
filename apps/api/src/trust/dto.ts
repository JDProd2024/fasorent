import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DisputeOutcome, ReportTarget } from '@prisma/client';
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
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { JustifiedDto } from '../admin/dto';

export class ReviewDto {
  @ApiProperty({ minimum: 1, maximum: 5 })
  @IsInt()
  @Min(1)
  @Max(5)
  rating: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(3, 2000)
  comment?: string;
}

export const REPORT_REASONS = [
  'fraud',
  'inappropriate',
  'misleading',
  'prohibited_item',
  'harassment',
  'spam',
  'contact_bypass',
  'other',
] as const;

export class ReportDto {
  @ApiProperty({ enum: ReportTarget })
  @IsEnum(ReportTarget)
  targetType: ReportTarget;

  @ApiProperty()
  @IsUUID()
  targetId: string;

  @ApiProperty({ enum: REPORT_REASONS })
  @IsIn(REPORT_REASONS)
  reason: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(3, 2000)
  details?: string;
}

export class ReportDecisionDto extends JustifiedDto {
  @ApiProperty({ enum: ['DISMISS', 'HIDE', 'SUSPEND', 'WARN'] })
  @IsIn(['DISMISS', 'HIDE', 'SUSPEND', 'WARN'])
  action: 'DISMISS' | 'HIDE' | 'SUSPEND' | 'WARN';
}

export const DISPUTE_TYPES = [
  'damage',
  'non_return',
  'not_as_described',
  'late_return',
  'payment',
  'deposit',
  'other',
] as const;

export class OpenDisputeDto {
  @ApiProperty({ enum: DISPUTE_TYPES })
  @IsIn(DISPUTE_TYPES)
  type: string;

  @ApiProperty()
  @IsString()
  @Length(20, 4000)
  description: string;

  @ApiPropertyOptional({ description: 'Preuves (médias EVIDENCE)' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true })
  mediaIds?: string[];
}

export class EvidenceDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  mediaId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(3, 2000)
  description?: string;
}

export class DisputeMessageDto {
  @ApiProperty()
  @IsString()
  @Length(1, 4000)
  body: string;

  @ApiPropertyOptional({ description: 'Note interne, visible des seuls agents' })
  @IsOptional()
  @IsBoolean()
  internal?: boolean;
}

export class DisputeDecisionDto {
  @ApiProperty({ enum: DisputeOutcome })
  @IsEnum(DisputeOutcome)
  outcome: DisputeOutcome;

  @ApiProperty({ description: 'Décision motivée, communiquée aux deux parties' })
  @IsString()
  @Length(30, 8000)
  decisionText: string;

  @ApiPropertyOptional({ description: 'Remboursement au locataire sur le paiement de la réservation' })
  @IsOptional()
  @IsInt()
  @Min(1)
  refundAmount?: number;

  @ApiPropertyOptional({
    description: 'Montant de caution retenu au profit du propriétaire (le reste est restitué)',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  depositRetainAmount?: number;
}

export class VerificationDocumentDto {
  @ApiProperty({ example: 'cni' })
  @IsIn(['cni', 'passeport', 'carte_consulaire', 'permis', 'selfie', 'rccm', 'ifu', 'statuts'])
  kind: string;

  @ApiProperty()
  @IsUUID()
  mediaId: string;
}

export class SubmitVerificationDto {
  @ApiProperty({ enum: ['IDENTITY', 'BUSINESS'] })
  @IsIn(['IDENTITY', 'BUSINESS'])
  kind: 'IDENTITY' | 'BUSINESS';

  @ApiPropertyOptional({ description: 'Organisation (vérification d’entreprise)' })
  @IsOptional()
  @IsUUID()
  organizationId?: string;

  @ApiProperty({ type: [VerificationDocumentDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(6)
  @ValidateNested({ each: true })
  @Type(() => VerificationDocumentDto)
  documents: VerificationDocumentDto[];
}

export class ReviewVerificationDto extends JustifiedDto {
  @ApiProperty({ enum: ['IN_REVIEW', 'VERIFIED', 'REFUSED'] })
  @IsIn(['IN_REVIEW', 'VERIFIED', 'REFUSED'])
  status: 'IN_REVIEW' | 'VERIFIED' | 'REFUSED';

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString({ strict: true })
  expiresAt?: string;
}
