import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { OrgRole } from '@prisma/client';
import { IsEnum, IsOptional, IsString, IsUUID, Length, MaxLength, ValidateIf } from 'class-validator';

export class CreateOrganizationDto {
  @ApiProperty({ example: 'Ouaga Événements' })
  @IsString()
  @Length(2, 120)
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  legalName?: string;

  @ApiPropertyOptional({ description: 'RCCM ou IFU' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  registrationNumber?: string;
}

export class AddMemberDto {
  @ApiProperty({ example: '+22670123456' })
  @IsString()
  @MaxLength(32)
  phone: string;

  @ApiProperty({ enum: OrgRole })
  @IsEnum(OrgRole)
  role: OrgRole;

  @ApiPropertyOptional({ description: 'Restreint le membre à une agence' })
  @IsOptional()
  @IsUUID()
  agencyId?: string;
}

export class UpdateMemberDto {
  @ApiProperty({ enum: OrgRole })
  @IsEnum(OrgRole)
  role: OrgRole;

  @ApiPropertyOptional({
    description: 'Agence de rattachement ; null pour toute l’organisation',
    nullable: true,
    type: String,
  })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsUUID()
  agencyId?: string | null;
}

export class AgencyDto {
  @ApiProperty()
  @IsString()
  @Length(2, 120)
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  city?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string;
}

export class UpdateAgencyDto extends PartialType(AgencyDto) {}
