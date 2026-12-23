import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { ErrorCode } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { requestMeta } from '../common/request-context';
import { AuthContext, AuthedRequest, CurrentAuth, Public } from '../auth/decorators';
import { PrismaService } from '../prisma/prisma.service';
import { RequireVerifiedPhone } from '../rbac/decorators';
import { CreateUploadDto } from './dto';
import { MediaService } from './media.service';
import { LocalStorage, OBJECT_STORAGE, ObjectStorage } from './storage';

const uuid = new ParseUUIDPipe({ version: '7' });

@ApiTags('media')
@ApiBearerAuth()
@Controller('media')
export class MediaController {
  constructor(
    private readonly media: MediaService,
    private readonly prisma: PrismaService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  @RequireVerifiedPhone()
  @Post('uploads')
  @ApiOperation({
    summary: 'Déclarer un fichier (usage, type, taille, SHA-256) et obtenir l’URL d’envoi direct',
  })
  createUpload(@CurrentAuth() auth: AuthContext, @Body() dto: CreateUploadDto) {
    return this.media.createUpload(auth, dto);
  }

  @Post(':id/complete')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Après l’envoi : contrôle taille, empreinte, type réel et antivirus' })
  complete(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AuthedRequest) {
    return this.media.complete(auth, id, requestMeta(req));
  }

  @Get(':id')
  get(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.media.get(auth, id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    await this.media.remove(auth, id);
  }

  // ─── stockage local (développement et tests) : imite les URL présignées S3 ───

  @Public()
  @SkipThrottle()
  @ApiExcludeEndpoint()
  @Put('local/:token')
  @HttpCode(HttpStatus.OK)
  async localPut(@Param('token') token: string, @Req() req: AuthedRequest) {
    const local = this.local();
    const r = await local.receive(token, req.header('content-type'), req);
    if (r === 'forbidden')
      throw ApiError.forbidden(ErrorCode.TOKEN_INVALID, 'URL d’envoi invalide ou expirée');
    if (r === 'mismatch')
      throw ApiError.badRequest(
        ErrorCode.MEDIA_CONTENT_MISMATCH,
        'Taille, type ou empreinte différents de la déclaration',
      );
    return { status: 'stored' };
  }

  @Public()
  @SkipThrottle()
  @ApiExcludeEndpoint()
  @Get('local/:token')
  async localGet(@Param('token') token: string, @Res() res: Response) {
    const local = this.local();
    const t = local.verify(token, 'get');
    if (!t) throw ApiError.notFound();
    // Dérivé WebP : mêmes contrôles que le média dont il est issu.
    const variant = /^(.+)\.(w400|w1200)\.webp$/.exec(t.k);
    const media = await this.prisma.mediaFile.findUnique({
      where: { storageKey: variant ? variant[1] : t.k },
    });
    // Lien public permanent : seulement pour un média public contrôlé et non supprimé.
    const permanent = t.exp === Number.MAX_SAFE_INTEGER;
    if (
      !media ||
      media.deletedAt ||
      media.scanStatus !== 'CLEAN' ||
      (permanent && media.visibility !== 'PUBLIC')
    )
      throw ApiError.notFound();
    if (variant && !Object.values((media.variants ?? {}) as Record<string, string>).includes(t.k))
      throw ApiError.notFound();
    res.setHeader('Content-Type', variant ? 'image/webp' : media.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Content-Disposition', media.visibility === 'PUBLIC' ? 'inline' : 'attachment');
    (await local.readStream(t.k)).pipe(res);
  }

  private local(): LocalStorage {
    if (!(this.storage instanceof LocalStorage)) throw ApiError.notFound();
    return this.storage;
  }
}
