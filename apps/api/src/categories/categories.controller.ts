import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Permission } from '@fasorent/types';
import { Locale } from '../common/locale';
import { requestMeta } from '../common/request-context';
import { AuthContext, AuthedRequest, CurrentAuth, Public } from '../auth/decorators';
import { RequirePermissions } from '../rbac/decorators';
import { CategoriesService } from './categories.service';
import {
  CreateAttributeDto,
  CreateCategoryDto,
  OptionDto,
  TranslationDto,
  UpdateAttributeDto,
  UpdateCategoryDto,
  UpdateOptionDto,
} from './dto';

const uuid = new ParseUUIDPipe({ version: '7' });

@ApiTags('catalogue')
@Controller('categories')
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Arbre des catégories actives, traduit (?locale= ou Accept-Language)' })
  tree(@Locale() locale: string) {
    return this.categories.tree(locale);
  }

  @Public()
  @Get(':slug')
  @ApiOperation({ summary: 'Catégorie, fil d’Ariane, sous-catégories et attributs (hérités compris)' })
  bySlug(@Param('slug') slug: string, @Locale() locale: string) {
    return this.categories.publicBySlug(slug, locale);
  }
}

@ApiTags('admin')
@ApiBearerAuth()
@RequirePermissions(Permission.CATEGORIES_MANAGE)
@Controller('admin')
export class CategoriesAdminController {
  constructor(private readonly categories: CategoriesService) {}

  @Get('categories')
  list() {
    return this.categories.adminList();
  }

  @Get('categories/:id')
  get(@Param('id', uuid) id: string) {
    return this.categories.adminGet(id);
  }

  @Post('categories')
  @ApiOperation({ summary: 'Créer une catégorie : visible immédiatement, sans redéploiement (REC-003)' })
  create(@CurrentAuth() auth: AuthContext, @Body() dto: CreateCategoryDto, @Req() req: AuthedRequest) {
    return this.categories.create(auth, dto, requestMeta(req));
  }

  @Patch('categories/:id')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: UpdateCategoryDto,
    @Req() req: AuthedRequest,
  ) {
    return this.categories.update(auth, id, dto, requestMeta(req));
  }

  @Put('categories/:id/translations')
  translation(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: TranslationDto,
    @Req() req: AuthedRequest,
  ) {
    return this.categories.upsertTranslation(auth, id, dto, requestMeta(req));
  }

  @Post('categories/:id/attributes')
  createAttribute(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: CreateAttributeDto,
    @Req() req: AuthedRequest,
  ) {
    return this.categories.createAttribute(auth, id, dto, requestMeta(req));
  }

  @Patch('attributes/:id')
  updateAttribute(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: UpdateAttributeDto,
    @Req() req: AuthedRequest,
  ) {
    return this.categories.updateAttribute(auth, id, dto, requestMeta(req));
  }

  @Post('attributes/:id/options')
  addOption(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: OptionDto,
    @Req() req: AuthedRequest,
  ) {
    return this.categories.addOption(auth, id, dto, requestMeta(req));
  }

  @Patch('attribute-options/:id')
  updateOption(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: UpdateOptionDto,
    @Req() req: AuthedRequest,
  ) {
    return this.categories.updateOption(auth, id, dto, requestMeta(req));
  }
}
