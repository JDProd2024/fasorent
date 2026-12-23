import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  Equals,
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

// Longueur minimale plutôt que règles de composition (recommandations NIST SP 800-63B).
const PASSWORD = { min: 8, max: 128 };

export class RegisterDto {
  @ApiProperty({ example: '+22670123456', description: 'Mobile ; sans indicatif, lu comme burkinabè' })
  @IsString()
  @MaxLength(32)
  phone: string;

  @ApiProperty({ minLength: PASSWORD.min, maxLength: PASSWORD.max })
  @IsString()
  @MinLength(PASSWORD.min)
  @MaxLength(PASSWORD.max)
  password: string;

  @ApiProperty({ example: 'Awa K.' })
  @IsString()
  @Length(2, 60)
  displayName: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  firstName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(80)
  lastName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @ApiProperty({ description: 'Acceptation des conditions générales et de la politique de confidentialité' })
  @IsBoolean()
  @Equals(true, { message: 'Les conditions doivent être acceptées' })
  acceptTerms: boolean;
}

export class PhoneDto {
  @ApiProperty({ example: '+22670123456' })
  @IsString()
  @MaxLength(32)
  phone: string;
}

export class VerifyPhoneDto extends PhoneDto {
  @ApiProperty({ example: '123456' })
  @Matches(/^\d{6}$/, { message: 'Code à 6 chiffres' })
  code: string;
}

export class LoginDto extends PhoneDto {
  @ApiProperty()
  @IsString()
  @MaxLength(PASSWORD.max)
  password: string;
}

export class MfaLoginDto {
  @ApiProperty()
  @IsString()
  @MaxLength(2048)
  mfaToken: string;

  @ApiProperty({ example: '123456' })
  @Matches(/^\d{6}$/, { message: 'Code à 6 chiffres' })
  code: string;
}

export class RefreshDto {
  @ApiProperty()
  @IsString()
  @MaxLength(256)
  refreshToken: string;
}

export class LogoutDto {
  @ApiPropertyOptional({ description: 'Fermer toutes les sessions du compte' })
  @IsOptional()
  @IsBoolean()
  all?: boolean;
}

export class ResetPasswordDto extends VerifyPhoneDto {
  @ApiProperty({ minLength: PASSWORD.min })
  @IsString()
  @MinLength(PASSWORD.min)
  @MaxLength(PASSWORD.max)
  newPassword: string;
}

export class MfaCodeDto {
  @ApiProperty({ example: '123456' })
  @Matches(/^\d{6}$/, { message: 'Code à 6 chiffres' })
  code: string;
}
