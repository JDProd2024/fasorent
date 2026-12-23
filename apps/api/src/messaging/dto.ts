import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsOptional, IsString, IsUUID, Length } from 'class-validator';

export class StartConversationDto {
  @ApiPropertyOptional({ description: 'Annonce concernée (question avant réservation)' })
  @IsOptional()
  @IsUUID()
  listingId?: string;

  @ApiPropertyOptional({ description: 'Réservation concernée' })
  @IsOptional()
  @IsUUID()
  bookingId?: string;

  @ApiProperty()
  @IsString()
  @Length(1, 4000)
  message: string;
}

export class SendMessageDto {
  @ApiProperty()
  @IsString()
  @Length(1, 4000)
  body: string;

  @ApiPropertyOptional({ description: 'Pièces jointes : médias privés (EVIDENCE ou DOCUMENT) déjà analysés' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsUUID('all', { each: true })
  mediaIds?: string[];
}
