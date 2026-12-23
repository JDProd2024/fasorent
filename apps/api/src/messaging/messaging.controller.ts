import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthContext, CurrentAuth } from '../auth/decorators';
import { RequireVerifiedPhone } from '../rbac/decorators';
import { SendMessageDto, StartConversationDto } from './dto';
import { MessagingService } from './messaging.service';

const uuid = new ParseUUIDPipe({ version: '7' });

@ApiTags('messagerie')
@ApiBearerAuth()
@Controller('conversations')
export class MessagingController {
  constructor(private readonly messaging: MessagingService) {}

  @Post()
  @RequireVerifiedPhone()
  @ApiOperation({ summary: 'Écrire au propriétaire d’une annonce ou à l’autre partie d’une réservation' })
  start(@CurrentAuth() auth: AuthContext, @Body() dto: StartConversationDto) {
    return this.messaging.start(auth, dto);
  }

  @Get()
  list(@CurrentAuth() auth: AuthContext) {
    return this.messaging.list(auth);
  }

  @Get(':id/messages')
  messages(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Query('before') before?: string,
  ) {
    return this.messaging.messages(auth, id, before);
  }

  @Post(':id/messages')
  @RequireVerifiedPhone()
  send(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Body() dto: SendMessageDto) {
    return this.messaging.send(auth, id, dto);
  }

  @Post(':id/read')
  @HttpCode(HttpStatus.NO_CONTENT)
  read(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.messaging.read(auth, id);
  }

  @Post(':id/block')
  @HttpCode(HttpStatus.NO_CONTENT)
  block(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.messaging.block(auth, id, true);
  }

  @Post(':id/unblock')
  @HttpCode(HttpStatus.NO_CONTENT)
  unblock(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.messaging.block(auth, id, false);
  }
}
