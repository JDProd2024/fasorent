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
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ListingStatus, Permission } from '@fasorent/types';
import { Locale } from '../common/locale';
import { requestMeta } from '../common/request-context';
import { AuthContext, AuthedRequest, CurrentAuth, Public } from '../auth/decorators';
import { RequirePermissions, RequireVerifiedPhone } from '../rbac/decorators';
import {
  CreateListingDto,
  ModerationQueueQuery,
  MyListingsQuery,
  OptionalReasonDto,
  ReasonDto,
  SetMediaDto,
  UpdateListingDto,
} from './dto';
import { ListingsService } from './listings.service';

const uuid = new ParseUUIDPipe({ version: '7' });

@ApiTags('annonces')
@ApiBearerAuth()
@Controller('listings')
export class ListingsController {
  constructor(private readonly listings: ListingsService) {}

  // Routes fixes avant « :id ».

  @Get('mine')
  @ApiOperation({ summary: 'Mes annonces (ou celles d’une organisation), tous statuts' })
  mine(@CurrentAuth() auth: AuthContext, @Query() q: MyListingsQuery, @Locale() locale: string) {
    return this.listings.mine(auth, q, locale);
  }

  @Get('mine/:id')
  ownerDetail(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Locale() locale: string) {
    return this.listings.ownerDetail(auth, id, locale);
  }

  @Get('favorites')
  favorites(@CurrentAuth() auth: AuthContext, @Locale() locale: string) {
    return this.listings.favorites(auth, locale);
  }

  @Public()
  @Get(':id')
  @ApiOperation({ summary: 'Annonce publiée (404 pour tout autre statut)' })
  publicDetail(@Param('id', uuid) id: string, @Locale() locale: string) {
    return this.listings.publicDetail(id, locale);
  }

  @RequireVerifiedPhone()
  @Post()
  @ApiOperation({ summary: 'Créer un brouillon ; quantity crée autant d’unités physiques' })
  create(@CurrentAuth() auth: AuthContext, @Body() dto: CreateListingDto, @Req() req: AuthedRequest) {
    return this.listings.create(auth, dto, requestMeta(req));
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Modifier ; une modification de fond sur une annonce publiée la renvoie en modération',
  })
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: UpdateListingDto,
    @Req() req: AuthedRequest,
  ) {
    return this.listings.update(auth, id, dto, requestMeta(req));
  }

  @Put(':id/media')
  setMedia(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: SetMediaDto,
    @Req() req: AuthedRequest,
  ) {
    return this.listings.setMedia(auth, id, dto, requestMeta(req));
  }

  @RequireVerifiedPhone()
  @Post(':id/submit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Soumettre à la modération (photos, attributs obligatoires, identité vérifiée)' })
  submit(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AuthedRequest) {
    return this.listings.submit(auth, id, requestMeta(req));
  }

  @Post(':id/withdraw')
  @HttpCode(HttpStatus.OK)
  withdraw(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AuthedRequest) {
    return this.listings.ownerAction(auth, id, 'withdraw', requestMeta(req));
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  archive(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AuthedRequest) {
    return this.listings.ownerAction(auth, id, 'archive', requestMeta(req));
  }

  @Post(':id/unarchive')
  @HttpCode(HttpStatus.OK)
  unarchive(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AuthedRequest) {
    return this.listings.ownerAction(auth, id, 'unarchive', requestMeta(req));
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AuthedRequest) {
    await this.listings.remove(auth, id, requestMeta(req));
  }

  @Put(':id/favorite')
  @HttpCode(HttpStatus.NO_CONTENT)
  async addFavorite(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    await this.listings.favorite(auth, id, true);
  }

  @Delete(':id/favorite')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeFavorite(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    await this.listings.favorite(auth, id, false);
  }
}

@ApiTags('admin')
@ApiBearerAuth()
@RequirePermissions(Permission.LISTINGS_MODERATE)
@Controller('moderation/listings')
export class ModerationController {
  constructor(private readonly listings: ListingsService) {}

  @Get()
  @ApiOperation({ summary: 'File de modération, plus ancienne soumission d’abord' })
  queue(@Query() q: ModerationQueueQuery) {
    const status: ListingStatus[] = q.status ? [q.status] : ['SUBMITTED', 'IN_REVIEW'];
    return this.listings.queue(status, q.limit ?? 50, q.cursor);
  }

  @Get(':id')
  detail(@Param('id', uuid) id: string) {
    return this.listings.moderatorDetail(id);
  }

  @Post(':id/review')
  @HttpCode(HttpStatus.OK)
  review(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AuthedRequest) {
    return this.listings.moderate(auth, id, 'review', undefined, requestMeta(req));
  }

  @Post(':id/approve')
  @HttpCode(HttpStatus.OK)
  approve(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: OptionalReasonDto,
    @Req() req: AuthedRequest,
  ) {
    return this.listings.moderate(auth, id, 'approve', dto.reason, requestMeta(req));
  }

  @Post(':id/refuse')
  @HttpCode(HttpStatus.OK)
  refuse(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: ReasonDto,
    @Req() req: AuthedRequest,
  ) {
    return this.listings.moderate(auth, id, 'refuse', dto.reason, requestMeta(req));
  }

  @Post(':id/suspend')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Suspendre : l’annonce disparaît de la recherche et n’est plus réservable' })
  suspend(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: ReasonDto,
    @Req() req: AuthedRequest,
  ) {
    return this.listings.moderate(auth, id, 'suspend', dto.reason, requestMeta(req));
  }

  @Post(':id/restore')
  @HttpCode(HttpStatus.OK)
  restore(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: ReasonDto,
    @Req() req: AuthedRequest,
  ) {
    return this.listings.moderate(auth, id, 'restore', dto.reason, requestMeta(req));
  }
}
