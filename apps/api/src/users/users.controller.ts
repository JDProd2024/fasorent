import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { requestMeta } from '../common/request-context';
import { AuthContext, AuthedRequest, CurrentAuth } from '../auth/decorators';
import { UpdateMeDto } from './dto';
import { UsersService } from './users.service';

@ApiTags('users')
@ApiBearerAuth()
@Controller('users/me')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @ApiOperation({ summary: 'Mon compte : profil, rôles, permissions, organisations, état du MFA' })
  me(@CurrentAuth() auth: AuthContext) {
    return this.users.me(auth);
  }

  @Patch()
  update(@CurrentAuth() auth: AuthContext, @Body() dto: UpdateMeDto, @Req() req: AuthedRequest) {
    return this.users.updateMe(auth, dto, requestMeta(req));
  }

  @Get('verification')
  verification(@CurrentAuth() auth: AuthContext) {
    return this.users.verification(auth);
  }

  @Get('sessions')
  @ApiOperation({ summary: 'Mes sessions ouvertes (appareils connectés)' })
  sessions(@CurrentAuth() auth: AuthContext) {
    return this.users.sessionsOf(auth);
  }

  @Delete('sessions/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revoke(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe({ version: '7' })) id: string,
    @Req() req: AuthedRequest,
  ) {
    await this.users.revokeSession(auth, id, requestMeta(req));
  }
}
