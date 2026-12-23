import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MediaPurpose } from '@prisma/client';
import { IsEnum, IsInt, IsOptional, IsString, Matches, Max, Min } from 'class-validator';

export class CreateUploadDto {
  @ApiProperty({ enum: MediaPurpose })
  @IsEnum(MediaPurpose)
  purpose: MediaPurpose;

  @ApiProperty({ example: 'image/jpeg' })
  @IsString()
  @Matches(/^[a-z]+\/[a-z0-9.+-]+$/)
  mimeType: string;

  @ApiProperty({ example: 523_441 })
  @IsInt()
  @Min(1)
  @Max(500 * 1024 * 1024)
  sizeBytes: number;

  @ApiProperty({ description: 'Empreinte SHA-256 du fichier, en hexadécimal' })
  @Matches(/^[a-f0-9]{64}$/)
  sha256: string;

  @ApiPropertyOptional({ description: 'Vidéo : durée déclarée, revérifiée par le worker' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(3600)
  durationSec?: number;
}
