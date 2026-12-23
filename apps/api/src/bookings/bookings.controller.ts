import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HandoverKind } from '@prisma/client';
import { Permission } from '@fasorent/types';
import { requestMeta } from '../common/request-context';
import { AuthContext, AuthedRequest, CurrentAuth, Public } from '../auth/decorators';
import { JustifiedDto } from '../admin/dto';
import { AuditService } from '../audit/audit.service';
import { ContractsService } from '../contracts/contracts.service';
import { RequirePermissions, RequireVerifiedPhone } from '../rbac/decorators';
import { PrismaService } from '../prisma/prisma.service';
import { BookingsService, json } from './bookings.service';
import { CalendarService } from './calendar.service';
import {
  AvailabilityRulesDto,
  BookingsQuery,
  CancelBookingDto,
  CreateBookingDto,
  DeliveryUpdateDto,
  DeliveryZoneDto,
  ExtensionDto,
  HandoverDto,
  PricingRuleDto,
  QuoteDto,
  RejectBookingDto,
  SeasonalPriceDto,
  SignDto,
} from './dto';
import { HandoversService } from './handovers.service';

const uuid = new ParseUUIDPipe({ version: '7' });
const kindPipe = new ParseEnumPipe(HandoverKind);

@ApiTags('réservations')
@ApiBearerAuth()
@Controller('bookings')
export class BookingsController {
  constructor(
    private readonly bookings: BookingsService,
    private readonly contracts: ContractsService,
    private readonly handovers: HandoversService,
  ) {}

  @Post('quote')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Devis détaillé calculé par le serveur (§4.4)' })
  quote(@CurrentAuth() auth: AuthContext, @Body() dto: QuoteDto) {
    return this.bookings.quote(auth, dto);
  }

  @Post()
  @RequireVerifiedPhone()
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({
    summary: 'Réserver : blocage des unités, puis demande, paiement ou confirmation selon le mode',
  })
  create(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: CreateBookingDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: AuthedRequest,
  ) {
    return this.bookings.create(auth, dto, key, requestMeta(req));
  }

  @Get()
  list(@CurrentAuth() auth: AuthContext, @Query() q: BookingsQuery) {
    return this.bookings.list(auth, q);
  }

  @Get(':id')
  get(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.bookings.view(auth, id);
  }

  @Post(':id/accept')
  @HttpCode(HttpStatus.OK)
  accept(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AuthedRequest) {
    return this.bookings.accept(auth, id, requestMeta(req));
  }

  @Post(':id/reject')
  @HttpCode(HttpStatus.OK)
  reject(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: RejectBookingDto,
    @Req() req: AuthedRequest,
  ) {
    return this.bookings.reject(auth, id, dto.reason, requestMeta(req));
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Annuler selon la politique acceptée à la réservation (A-11)' })
  cancel(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: CancelBookingDto,
    @Req() req: AuthedRequest,
  ) {
    return this.bookings.cancel(auth, id, dto, requestMeta(req));
  }

  @Post(':id/extensions')
  requestExtension(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: ExtensionDto,
  ) {
    return this.bookings.requestExtension(auth, id, dto);
  }

  @Post(':id/extensions/:extId/accept')
  @HttpCode(HttpStatus.OK)
  acceptExtension(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Param('extId', uuid) extId: string,
    @Req() req: AuthedRequest,
  ) {
    return this.bookings.decideExtension(auth, id, extId, true, requestMeta(req));
  }

  @Post(':id/extensions/:extId/reject')
  @HttpCode(HttpStatus.OK)
  rejectExtension(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Param('extId', uuid) extId: string,
    @Req() req: AuthedRequest,
  ) {
    return this.bookings.decideExtension(auth, id, extId, false, requestMeta(req));
  }

  // Contrat (§7.1)
  @Get(':id/contract')
  contract(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.contracts.view(auth, id);
  }

  @Post(':id/contract/code')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Recevoir par SMS le code de signature' })
  contractCode(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.contracts.requestCode(auth, id);
  }

  @Post(':id/contract/sign')
  @HttpCode(HttpStatus.OK)
  sign(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: SignDto,
    @Req() req: AuthedRequest,
  ) {
    return this.contracts.sign(auth, id, dto.code, requestMeta(req));
  }

  @Get(':id/contract/verify')
  verify(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.contracts.verify(auth, id);
  }

  // Remise et restitution (§7.2)
  @Get(':id/handovers')
  listHandovers(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.handovers.list(auth, id);
  }

  @Post(':id/handovers/:kind')
  recordHandover(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Param('kind', kindPipe) kind: HandoverKind,
    @Body() dto: HandoverDto,
    @Req() req: AuthedRequest,
  ) {
    return this.handovers.record(auth, id, kind, dto, requestMeta(req));
  }

  @Post(':id/handovers/:kind/validate')
  @HttpCode(HttpStatus.OK)
  validateHandover(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Param('kind', kindPipe) kind: HandoverKind,
    @Req() req: AuthedRequest,
  ) {
    return this.handovers.validate(auth, id, kind, requestMeta(req));
  }

  @Get(':id/deliveries')
  deliveries(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.handovers.deliveries(auth, id);
  }
}

@ApiTags('livraisons')
@ApiBearerAuth()
@Controller('deliveries')
export class DeliveriesController {
  constructor(private readonly handovers: HandoversService) {}

  @Get('partner-queue')
  @RequirePermissions(Permission.DELIVERIES_HANDLE)
  queue() {
    return this.handovers.partnerQueue();
  }

  @Patch(':id')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: DeliveryUpdateDto,
    @Req() req: AuthedRequest,
  ) {
    return this.handovers.updateDelivery(auth, id, dto, requestMeta(req));
  }

  @Post(':id/confirm')
  @HttpCode(HttpStatus.OK)
  confirm(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.handovers.confirmReceipt(auth, id);
  }
}

@ApiTags('calendrier et tarifs')
@ApiBearerAuth()
@Controller()
export class CalendarController {
  constructor(private readonly calendar: CalendarService) {}

  @Public()
  @Get('listings/:id/availability')
  @ApiOperation({ summary: 'Unités libres par jour (92 jours au plus)' })
  availability(@Param('id', uuid) id: string, @Query('from') from: string, @Query('to') to: string) {
    return this.calendar.availability(id, String(from ?? ''), String(to ?? ''));
  }

  @Public()
  @Get('listings/:id/delivery-zones')
  listingZones(@Param('id', uuid) id: string) {
    return this.calendar.listingZones(id);
  }

  @Get('listings/:id/availability-rules')
  rules(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.calendar.rules(auth, id);
  }

  @Put('listings/:id/availability-rules')
  setRules(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: AvailabilityRulesDto,
    @Req() req: AuthedRequest,
  ) {
    return this.calendar.setRules(auth, id, dto, requestMeta(req));
  }

  @Get('listings/:id/pricing')
  pricing(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.calendar.pricing(auth, id);
  }

  @Post('listings/:id/pricing-rules')
  addRule(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: PricingRuleDto,
    @Req() req: AuthedRequest,
  ) {
    return this.calendar.addPricingRule(auth, id, dto, requestMeta(req));
  }

  @Delete('listings/:id/pricing-rules/:ruleId')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeRule(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Param('ruleId', uuid) ruleId: string,
  ) {
    return this.calendar.removePricingRule(auth, id, ruleId);
  }

  @Post('listings/:id/seasonal-prices')
  addSeason(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: SeasonalPriceDto,
    @Req() req: AuthedRequest,
  ) {
    return this.calendar.addSeason(auth, id, dto, requestMeta(req));
  }

  @Delete('listings/:id/seasonal-prices/:seasonId')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeSeason(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Param('seasonId', uuid) seasonId: string,
  ) {
    return this.calendar.removeSeason(auth, id, seasonId);
  }

  @Get('delivery-zones')
  zones(@CurrentAuth() auth: AuthContext, @Query('organizationId') organizationId?: string) {
    return this.calendar.zones(auth, organizationId);
  }

  @Post('delivery-zones')
  createZone(@CurrentAuth() auth: AuthContext, @Body() dto: DeliveryZoneDto, @Req() req: AuthedRequest) {
    return this.calendar.createZone(auth, dto, requestMeta(req));
  }

  @Delete('delivery-zones/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  disableZone(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.calendar.disableZone(auth, id);
  }
}

@ApiTags('administration')
@ApiBearerAuth()
@Controller('admin/bookings')
export class AdminBookingsController {
  constructor(
    private readonly bookings: BookingsService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  @RequirePermissions(Permission.BOOKINGS_READ_ALL)
  async list(
    @Query('status') status?: string,
    @Query('reference') reference?: string,
    @Query('cursor') cursor?: string,
  ) {
    const rows = await this.prisma.booking.findMany({
      where: { ...(status ? { status: status as never } : {}), ...(reference ? { reference } : {}) },
      orderBy: { id: 'desc' },
      take: 51,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    return { items: json(rows.slice(0, 50)), nextCursor: rows.length > 50 ? rows[49]!.id : null };
  }

  @Get(':id')
  @RequirePermissions(Permission.BOOKINGS_READ_ALL)
  async get(@Param('id', uuid) id: string) {
    return this.bookings.render(await this.prisma.booking.findUniqueOrThrow({ where: { id } }), 'admin');
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.BOOKINGS_READ_ALL, Permission.REFUNDS_APPROVE)
  async cancel(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: JustifiedDto,
    @Req() req: AuthedRequest,
  ) {
    const meta = requestMeta(req);
    const r = await this.bookings.cancel(
      auth,
      id,
      { reason: 'OTHER', details: dto.justification },
      meta,
      true,
    );
    await this.audit.adminAction(
      {
        actorUserId: auth.userId,
        action: 'booking.cancel',
        resourceType: 'booking',
        resourceId: id,
        justification: dto.justification,
      },
      meta,
    );
    return r;
  }
}
