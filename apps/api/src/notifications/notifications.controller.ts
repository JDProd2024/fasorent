import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiTags } from '@nestjs/swagger';
import { NotificationChannel } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsString,
  Length,
  ValidateNested,
} from 'class-validator';
import { AuthContext, CurrentAuth } from '../auth/decorators';
import { NotificationsService } from './notifications.service';
import { TEMPLATES } from './templates';

class PreferenceDto {
  @ApiProperty({ description: 'Type d’événement, ou « * » pour tous' })
  @IsIn(['*', ...Object.keys(TEMPLATES)])
  type: string;

  @ApiProperty({ enum: NotificationChannel })
  @IsEnum(NotificationChannel)
  channel: NotificationChannel;

  @ApiProperty()
  @IsBoolean()
  enabled: boolean;
}

class PreferencesDto {
  @ApiProperty({ type: [PreferenceDto] })
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => PreferenceDto)
  preferences: PreferenceDto[];
}

class DeviceDto {
  @ApiProperty()
  @IsString()
  @Length(10, 4096)
  token: string;

  @ApiProperty({ enum: ['android', 'ios', 'web'] })
  @IsIn(['android', 'ios', 'web'])
  platform: string;
}

@ApiTags('notifications')
@ApiBearerAuth()
@Controller()
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get('notifications')
  list(@CurrentAuth() auth: AuthContext, @Query('unread') unread?: string, @Query('before') before?: string) {
    return this.notifications.list(auth.userId, unread === 'true', before);
  }

  @Post('notifications/read-all')
  @HttpCode(HttpStatus.NO_CONTENT)
  readAll(@CurrentAuth() auth: AuthContext) {
    return this.notifications.markRead(auth.userId);
  }

  @Post('notifications/:id/read')
  @HttpCode(HttpStatus.NO_CONTENT)
  read(@CurrentAuth() auth: AuthContext, @Param('id', new ParseUUIDPipe({ version: '7' })) id: string) {
    return this.notifications.markRead(auth.userId, id);
  }

  @Get('notifications/preferences')
  preferences(@CurrentAuth() auth: AuthContext) {
    return this.notifications.preferences(auth.userId);
  }

  @Put('notifications/preferences')
  setPreferences(@CurrentAuth() auth: AuthContext, @Body() dto: PreferencesDto) {
    return this.notifications.setPreferences(auth.userId, dto.preferences);
  }

  @Post('push-devices')
  @HttpCode(HttpStatus.NO_CONTENT)
  register(@CurrentAuth() auth: AuthContext, @Body() dto: DeviceDto) {
    return this.notifications.registerDevice(auth.userId, dto.token, dto.platform);
  }

  @Delete('push-devices/:token')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@CurrentAuth() auth: AuthContext, @Param('token') token: string) {
    return this.notifications.removeDevice(auth.userId, token);
  }
}
