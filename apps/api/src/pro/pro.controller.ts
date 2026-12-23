import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { ErrorCode, Permission } from '@fasorent/types';
import { JustifiedDto } from '../admin/dto';
import { ApiError } from '../common/api-error';
import { requestMeta } from '../common/request-context';
import { AuthContext, AuthedRequest, CurrentAuth, Public } from '../auth/decorators';
import { AuditService } from '../audit/audit.service';
import { json } from '../bookings/bookings.service';
import { PrismaService } from '../prisma/prisma.service';
import { RequirePermissions } from '../rbac/decorators';
import { BillingService, Placement, SPONSORING_DAILY } from './billing.service';
import { ImportService } from './import.service';
import { StatsService } from './stats.service';

const uuid = new ParseUUIDPipe({ version: '7' });
const PLACEMENTS = Object.keys(SPONSORING_DAILY);

class SubscribeDto {
  @ApiProperty({ example: 'pro-mensuel' })
  @IsString()
  @Length(2, 60)
  planKey: string;
}

class SponsorDto {
  @ApiProperty({ enum: PLACEMENTS })
  @IsIn(PLACEMENTS)
  placement: Placement;

  @ApiProperty({ minimum: 1, maximum: 90 })
  @IsInt()
  @Min(1)
  @Max(90)
  days: number;
}

class AdminSponsorDto extends JustifiedDto {
  @ApiProperty()
  @IsIn(PLACEMENTS)
  placement: Placement;

  @ApiProperty()
  @IsInt()
  @Min(1)
  @Max(365)
  days: number;
}

class CurrencyDto extends JustifiedDto {
  @ApiProperty({ example: 'GHS' })
  @Matches(/^[A-Z]{3}$/)
  code: string;

  @ApiProperty({ example: 2 })
  @IsInt()
  @Min(0)
  @Max(3)
  minorUnit: number;

  @ApiProperty({ example: '₵' })
  @IsString()
  @Length(1, 8)
  symbol: string;
}

class CountryDto extends JustifiedDto {
  @ApiProperty({ example: 'CI' })
  @Matches(/^[A-Z]{2}$/)
  code: string;

  @ApiProperty({ example: 'Côte d’Ivoire' })
  @IsString()
  @Length(2, 80)
  name: string;

  @ApiProperty({ example: 'XOF' })
  @Matches(/^[A-Z]{3}$/)
  currencyCode: string;

  @ApiProperty({ example: 'Africa/Abidjan' })
  @Matches(/^[A-Za-z_]+\/[A-Za-z_]+$/)
  timezone: string;

  @ApiProperty({ example: '+225' })
  @Matches(/^\+\d{1,4}$/)
  phonePrefix: string;

  @ApiPropertyOptional({ example: 'fr' })
  @IsOptional()
  @IsIn(['fr', 'en'])
  defaultLocale?: string;
}

class CountryUpdateDto extends JustifiedDto {
  @ApiProperty()
  @IsBoolean()
  isActive: boolean;
}

function period(from?: string, to?: string) {
  const end = to ? new Date(to) : new Date();
  const start = from ? new Date(from) : new Date(end.getTime() - 30 * 86_400_000);
  if (
    Number.isNaN(start.getTime()) ||
    Number.isNaN(end.getTime()) ||
    start >= end ||
    end.getTime() - start.getTime() > 400 * 86_400_000
  )
    throw ApiError.badRequest(ErrorCode.VALIDATION_FAILED, 'Période invalide (400 jours au plus)');
  return { from: start, to: end };
}

@ApiTags('espace professionnel')
@ApiBearerAuth()
@Controller()
export class ProController {
  constructor(
    private readonly imports: ImportService,
    private readonly billing: BillingService,
    private readonly stats: StatsService,
  ) {}

  @Post('listings/import')
  @HttpCode(HttpStatus.OK)
  @ApiConsumes('text/csv')
  @ApiBody({ schema: { type: 'string', example: 'titre;description;categorie;prix;unite;ville\n…' } })
  @ApiOperation({ summary: 'Importer des annonces (brouillons) ; erreurs signalées ligne par ligne' })
  importListings(
    @CurrentAuth() auth: AuthContext,
    @Body() csv: unknown,
    @Req() req: AuthedRequest,
    @Query('organizationId', new ParseUUIDPipe({ optional: true })) organizationId?: string,
    @Query('dryRun') dryRun?: string,
  ) {
    return this.imports.importListings(auth, csv, organizationId, dryRun === 'true', requestMeta(req));
  }

  @Get('exports/listings.csv')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="annonces.csv"')
  exportListings(
    @CurrentAuth() auth: AuthContext,
    @Query('organizationId', new ParseUUIDPipe({ optional: true })) organizationId?: string,
  ) {
    return this.imports.exportListings(auth, organizationId);
  }

  @Public()
  @Get('subscription-plans')
  plans(@Query('countryCode') countryCode?: string) {
    return this.billing.plans(countryCode);
  }

  @Get('organizations/:id/subscriptions')
  subscriptions(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.billing.subscriptions(auth, id);
  }

  @Post('organizations/:id/subscriptions')
  @ApiOperation({ summary: 'Souscrire ou renouveler (prépayé, A-20) : émet la facture à payer' })
  subscribe(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: SubscribeDto,
    @Req() req: AuthedRequest,
  ) {
    return this.billing.subscribe(auth, id, dto.planKey, requestMeta(req));
  }

  @Get('organizations/:id/stats')
  orgStats(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.stats.organization(auth, id, period(from, to));
  }

  @Get('organizations/:id/reports/activity.pdf')
  @Header('Content-Type', 'application/pdf')
  async orgReport(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return new StreamableFile(await this.stats.organizationPdf(auth, id, period(from, to)));
  }

  @Post('listings/:id/sponsor')
  @ApiOperation({
    summary: 'Mettre une annonce en avant : émet la facture ; mise en avant ouverte au paiement',
  })
  sponsor(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: SponsorDto,
    @Req() req: AuthedRequest,
  ) {
    return this.billing.sponsor(auth, id, dto.placement, dto.days, requestMeta(req));
  }

  @Get('invoices')
  invoices(
    @CurrentAuth() auth: AuthContext,
    @Query('organizationId', new ParseUUIDPipe({ optional: true })) organizationId?: string,
  ) {
    return this.billing.myInvoices(auth, organizationId);
  }

  @Get('invoices/:id')
  invoice(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.billing.invoice(auth, id);
  }

  @Post('invoices/:id/pay')
  pay(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Headers('idempotency-key') key: string | undefined,
  ) {
    return this.billing.pay(auth, id, key);
  }
}

@ApiTags('administration')
@ApiBearerAuth()
@Controller('admin')
export class AdminProController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly stats: StatsService,
    private readonly audit: AuditService,
  ) {}

  @Get('stats')
  @RequirePermissions(Permission.ANALYTICS_READ)
  @ApiOperation({ summary: 'Indicateurs de la plateforme, financiers tirés du grand livre (REC-021)' })
  platformStats(@Query('from') from?: string, @Query('to') to?: string) {
    return this.stats.platform(period(from, to));
  }

  @Get('actions')
  @RequirePermissions(Permission.AUDIT_READ)
  @ApiOperation({ summary: 'Journal d’administration (ajout seul)' })
  async actions(
    @Query('actorUserId', new ParseUUIDPipe({ optional: true })) actorUserId?: string,
    @Query('resourceType') resourceType?: string,
    @Query('resourceId') resourceId?: string,
    @Query('action') action?: string,
    @Query('before') before?: string,
  ) {
    const where: Prisma.AdminActionWhereInput = { actorUserId, resourceType, resourceId, action };
    if (before) where.createdAt = { lt: new Date(before) };
    return this.prisma.adminAction.findMany({ where, orderBy: { createdAt: 'desc' }, take: 100 });
  }

  @Get('invoices')
  @RequirePermissions(Permission.PAYMENTS_READ)
  async invoices(@Query('status') status?: string, @Query('kind') kind?: string) {
    return json(
      await this.prisma.invoice.findMany({
        where: { ...(status ? { status: status as never } : {}), ...(kind ? { kind: kind as never } : {}) },
        orderBy: { createdAt: 'desc' },
        take: 200,
      }),
    );
  }

  @Post('sponsored-listings/:listingId')
  @RequirePermissions(Permission.LISTINGS_MODERATE)
  sponsor(
    @CurrentAuth() auth: AuthContext,
    @Param('listingId', uuid) listingId: string,
    @Body() dto: AdminSponsorDto,
    @Req() req: AuthedRequest,
  ) {
    return this.billing.adminSponsor(
      auth,
      listingId,
      dto.placement,
      dto.days,
      dto.justification,
      requestMeta(req),
    );
  }

  @Post('sponsored-listings/:id/stop')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.LISTINGS_MODERATE)
  stop(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: JustifiedDto,
    @Req() req: AuthedRequest,
  ) {
    return this.billing.stopSponsoring(auth, id, dto.justification, requestMeta(req));
  }

  @Get('countries')
  @RequirePermissions(Permission.SETTINGS_MANAGE)
  countries() {
    return this.prisma.country.findMany({ include: { currency: true }, orderBy: { code: 'asc' } });
  }

  @Post('currencies')
  @RequirePermissions(Permission.SETTINGS_MANAGE)
  @ApiOperation({ summary: 'Ajouter une devise (EX-53) ; les montants existants ne changent pas' })
  async currency(@CurrentAuth() auth: AuthContext, @Body() dto: CurrencyDto, @Req() req: AuthedRequest) {
    if (await this.prisma.currency.findUnique({ where: { code: dto.code } }))
      throw ApiError.conflict(ErrorCode.CONFLICT, 'Devise déjà présente');
    const c = await this.prisma.currency.create({
      data: { code: dto.code, minorUnit: dto.minorUnit, symbol: dto.symbol },
    });
    await this.audit.adminAction(
      {
        actorUserId: auth.userId,
        action: 'currency.create',
        resourceType: 'currency',
        resourceId: dto.code,
        justification: dto.justification,
      },
      requestMeta(req),
    );
    return c;
  }

  @Post('countries')
  @RequirePermissions(Permission.SETTINGS_MANAGE)
  @ApiOperation({ summary: 'Ajouter un pays, inactif jusqu’à son ouverture' })
  async country(@CurrentAuth() auth: AuthContext, @Body() dto: CountryDto, @Req() req: AuthedRequest) {
    if (await this.prisma.country.findUnique({ where: { code: dto.code } }))
      throw ApiError.conflict(ErrorCode.CONFLICT, 'Pays déjà présent');
    if (!(await this.prisma.currency.findUnique({ where: { code: dto.currencyCode } })))
      throw ApiError.unprocessable(ErrorCode.VALIDATION_FAILED, 'Devise inconnue');
    const { justification, ...data } = dto;
    const c = await this.prisma.country.create({ data: { ...data, isActive: false } });
    await this.audit.adminAction(
      {
        actorUserId: auth.userId,
        action: 'country.create',
        resourceType: 'country',
        resourceId: dto.code,
        justification,
      },
      requestMeta(req),
    );
    return c;
  }

  @Patch('countries/:code')
  @RequirePermissions(Permission.SETTINGS_MANAGE)
  async updateCountry(
    @CurrentAuth() auth: AuthContext,
    @Param('code') code: string,
    @Body() dto: CountryUpdateDto,
    @Req() req: AuthedRequest,
  ) {
    const before = await this.prisma.country.findUnique({ where: { code } });
    if (!before) throw ApiError.notFound('Pays inconnu');
    const c = await this.prisma.country.update({ where: { code }, data: { isActive: dto.isActive } });
    await this.audit.adminAction(
      {
        actorUserId: auth.userId,
        action: 'country.update',
        resourceType: 'country',
        resourceId: code,
        justification: dto.justification,
        before: { isActive: before.isActive },
        after: { isActive: dto.isActive },
      },
      requestMeta(req),
    );
    return c;
  }
}
