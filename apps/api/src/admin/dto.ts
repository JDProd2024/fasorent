import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { UserStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ROLES } from '@fasorent/types';

const ROLE_KEYS = ROLES.map((r) => r.key);

/** Toute opération sensible porte une justification, conservée au journal d'administration (§9.3, §9.4). */
export class JustifiedDto {
  @ApiProperty({ minLength: 10, example: 'Recrutement équipe support, ticket RH-142' })
  @IsString()
  @Length(10, 500)
  justification: string;
}

export class GrantRoleDto extends JustifiedDto {
  @ApiProperty({ enum: ROLE_KEYS })
  @IsIn(ROLE_KEYS)
  role: string;
}

export class SetStatusDto extends JustifiedDto {
  @ApiProperty({ enum: UserStatus })
  @IsEnum(UserStatus)
  status: UserStatus;
}

export class PageQuery {
  @ApiPropertyOptional({ default: 20, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;

  @ApiPropertyOptional({ description: 'Identifiant du dernier élément de la page précédente' })
  @IsOptional()
  @IsUUID()
  cursor?: string;
}

export class UserSearchQuery extends PageQuery {
  @ApiPropertyOptional({ description: 'Téléphone, e-mail ou nom affiché' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class AuditQuery extends PageQuery {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  actorUserId?: string;

  @ApiPropertyOptional({ example: 'auth.login' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  event?: string;
}
