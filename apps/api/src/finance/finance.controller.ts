import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RawBodyRequest } from '@nestjs/common';
import { Request } from 'express';
import { ErrorCode, Permission } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { requestMeta } from '../common/request-context';
import { AuthContext, AuthedRequest, CurrentAuth, Public } from '../auth/decorators';
import { JustifiedDto } from '../admin/dto';
import { AuditService } from '../audit/audit.service';
import { json } from '../bookings/bookings.service';
import { PrismaService } from '../prisma/prisma.service';
import { RequirePermissions } from '../rbac/decorators';
import {
  CommissionRuleDto,
  DirectPaymentDto,
  InitiatePaymentDto,
  PayoutAccountDto,
  PayoutRequestDto,
  ReconcileDto,
  RefundDto,
  SandboxSimulateDto,
  SettleDepositDto,
} from './dto';
import { LedgerService } from './ledger.service';
import { PaymentsService } from './payments.service';
import { PayoutsService } from './payouts.service';
import { PAYMENT_PROVIDER, PaymentProviderAdapter, SandboxProvider } from './provider';

const uuid = new ParseUUIDPipe({ version: '7' });

@ApiTags('paiements')
@ApiBearerAuth()
@Controller()
export class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProviderAdapter,
  ) {}

  @Post('bookings/:id/payments')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOperation({ summary: 'Lancer le paiement (réservation, prolongation ou caution) chez le prestataire' })
  initiate(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: InitiatePaymentDto,
    @Headers('idempotency-key') key: string | undefined,
  ) {
    return this.payments.initiate(auth, id, dto.purpose, dto.extensionId, key);
  }

  @Post('bookings/:id/direct-payment')
  @ApiOperation({ summary: 'Déclarer un paiement direct avec sa preuve (§6.1)' })
  declareDirect(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: DirectPaymentDto,
    @Req() req: AuthedRequest,
  ) {
    return this.payments.declareDirect(auth, id, dto.proofMediaId, requestMeta(req));
  }

  @Post('bookings/:id/deposit/settle')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Restituer la caution, avec retenue motivée éventuelle' })
  settle(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: SettleDepositDto,
    @Req() req: AuthedRequest,
  ) {
    return this.payments.settleDeposit(auth, id, BigInt(dto.retainAmount), dto.reason, requestMeta(req));
  }

  @Get('payments/:id')
  get(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.payments.get(auth, id);
  }

  @Post('payments/:id/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Faire vérifier le paiement par le serveur auprès du prestataire' })
  verify(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.payments.verify(auth, id);
  }

  @Post('payments/:id/confirm-direct')
  @HttpCode(HttpStatus.OK)
  confirmDirect(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AuthedRequest) {
    return this.payments.confirmDirect(auth, id, requestMeta(req));
  }

  @Public()
  @Post('payments/webhooks/:provider')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Webhook du prestataire (signature vérifiée, rejeu ignoré)' })
  webhook(@Param('provider') provider: string, @Req() req: RawBodyRequest<Request>) {
    return this.payments.handleWebhook(provider, req.headers, req.rawBody);
  }

  /** Simulation du prestataire (développement et recette ; absent en production par configuration). */
  @Public()
  @Post('payments/sandbox/:reference/simulate')
  @HttpCode(HttpStatus.OK)
  @ApiExcludeEndpoint()
  async simulate(@Param('reference') reference: string, @Body() dto: SandboxSimulateDto) {
    if (!(this.provider instanceof SandboxProvider)) throw ApiError.notFound();
    if (!this.provider.simulate(reference, dto.status))
      throw ApiError.conflict(ErrorCode.CONFLICT, 'Paiement simulé introuvable ou déjà traité');
    const hook = this.provider.webhook(reference);
    return this.payments.handleWebhook(
      this.provider.key,
      { 'x-sandbox-signature': hook.signature },
      hook.body,
    );
  }
}

@ApiTags('revenus et versements')
@ApiBearerAuth()
@Controller()
export class PayoutsController {
  constructor(private readonly payouts: PayoutsService) {}

  @Get('earnings/balance')
  @ApiOperation({ summary: 'Revenus : vue du grand livre, aucun solde dépensable (A-17)' })
  balance(@CurrentAuth() auth: AuthContext, @Query('organizationId') organizationId?: string) {
    return this.payouts.balance(auth, organizationId);
  }

  @Get('payout-accounts')
  accounts(@CurrentAuth() auth: AuthContext, @Query('organizationId') organizationId?: string) {
    return this.payouts.accounts(auth, organizationId);
  }

  @Post('payout-accounts')
  addAccount(@CurrentAuth() auth: AuthContext, @Body() dto: PayoutAccountDto, @Req() req: AuthedRequest) {
    return this.payouts.addAccount(auth, dto, requestMeta(req));
  }

  @Get('payouts')
  list(@CurrentAuth() auth: AuthContext, @Query('organizationId') organizationId?: string) {
    return this.payouts.list(auth, organizationId);
  }

  @Post('payouts')
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  request(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: PayoutRequestDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: AuthedRequest,
  ) {
    return this.payouts.request(auth, dto, key, requestMeta(req));
  }
}

@ApiTags('administration financière')
@ApiBearerAuth()
@Controller('admin/finance')
export class AdminFinanceController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
    private readonly payouts: PayoutsService,
    private readonly ledger: LedgerService,
    private readonly audit: AuditService,
  ) {}

  @Get('payments')
  @RequirePermissions(Permission.PAYMENTS_READ)
  async paymentsList(@Query('status') status?: string, @Query('bookingId') bookingId?: string) {
    const rows = await this.prisma.paymentTransaction.findMany({
      where: { ...(status ? { status: status as never } : {}), ...(bookingId ? { bookingId } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map((t) => this.payments.view(t));
  }

  @Post('refunds')
  @RequirePermissions(Permission.REFUNDS_APPROVE)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  async refund(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: RefundDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: AuthedRequest,
  ) {
    if (!key || key.length < 8)
      throw ApiError.badRequest(ErrorCode.VALIDATION_FAILED, 'En-tête Idempotency-Key obligatoire');
    const r = await this.payments.refund(
      dto.transactionId,
      BigInt(dto.amount),
      dto.justification,
      auth.userId,
      `admin:${key}`,
      dto.serviceFeePart !== undefined ? BigInt(dto.serviceFeePart) : undefined,
    );
    await this.audit.adminAction(
      {
        actorUserId: auth.userId,
        action: 'refund.create',
        resourceType: 'payment',
        resourceId: dto.transactionId,
        justification: dto.justification,
        after: { amount: dto.amount },
      },
      requestMeta(req),
    );
    return r;
  }

  @Get('payouts')
  @RequirePermissions(Permission.PAYOUTS_APPROVE)
  async payoutQueue() {
    return json(
      await this.prisma.payout.findMany({
        where: { status: 'REQUESTED' },
        include: { payoutAccount: { select: { maskedNumber: true, providerKey: true, holderName: true } } },
        orderBy: { requestedAt: 'asc' },
      }),
    );
  }

  @Post('payouts/:id/approve')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.PAYOUTS_APPROVE)
  approve(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: JustifiedDto,
    @Req() req: AuthedRequest,
  ) {
    return this.payouts.approve(auth, id, dto.justification, requestMeta(req));
  }

  @Post('payouts/:id/reject')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.PAYOUTS_APPROVE)
  reject(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: JustifiedDto,
    @Req() req: AuthedRequest,
  ) {
    return this.payouts.reject(auth, id, dto.justification, requestMeta(req));
  }

  @Post('reconciliation')
  @RequirePermissions(Permission.RECONCILIATION_MANAGE)
  reconcile(@CurrentAuth() auth: AuthContext, @Body() dto: ReconcileDto, @Req() req: AuthedRequest) {
    return this.payouts.reconcile(auth, new Date(dto.from), new Date(dto.to), requestMeta(req));
  }

  @Get('reconciliation/discrepancies')
  @RequirePermissions(Permission.RECONCILIATION_MANAGE)
  discrepancies() {
    return this.payouts.discrepancies();
  }

  @Post('reconciliation/:id/resolve')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.RECONCILIATION_MANAGE)
  resolve(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: JustifiedDto,
    @Req() req: AuthedRequest,
  ) {
    return this.payouts.resolve(auth, id, dto.justification, requestMeta(req));
  }

  @Get('ledger/trial-balance')
  @RequirePermissions(Permission.PAYMENTS_READ)
  trialBalance() {
    return this.ledger.trialBalance();
  }

  @Get('ledger/entries')
  @RequirePermissions(Permission.PAYMENTS_READ)
  async entries(@Query('bookingId') bookingId?: string, @Query('journalRef') journalRef?: string) {
    return json(
      await this.prisma.ledgerEntry.findMany({
        where: { ...(bookingId ? { bookingId } : {}), ...(journalRef ? { journalRef } : {}) },
        include: { debitAccount: { select: { code: true } }, creditAccount: { select: { code: true } } },
        orderBy: { createdAt: 'asc' },
        take: 500,
      }),
    );
  }

  @Post('ledger/entries/:id/reverse')
  @RequirePermissions(Permission.RECONCILIATION_MANAGE)
  async reverse(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: JustifiedDto,
    @Req() req: AuthedRequest,
  ) {
    const e = await this.prisma.$transaction((tx) => this.ledger.reverse(tx, id, dto.justification));
    await this.audit.adminAction(
      {
        actorUserId: auth.userId,
        action: 'ledger.reverse',
        resourceType: 'ledger_entry',
        resourceId: id,
        justification: dto.justification,
      },
      requestMeta(req),
    );
    return json(e);
  }

  @Get('commission-rules')
  @RequirePermissions(Permission.COMMISSIONS_MANAGE)
  async rules(@Query('countryCode') countryCode = 'BF') {
    return json(
      await this.prisma.commissionRule.findMany({
        where: { countryCode },
        orderBy: [{ payer: 'asc' }, { effectiveFrom: 'desc' }],
      }),
    );
  }

  @Post('commission-rules')
  @RequirePermissions(Permission.COMMISSIONS_MANAGE)
  @ApiOperation({ summary: 'Nouvelle version de règle ; l’ancienne est close, jamais modifiée (§6.4)' })
  async createRule(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: CommissionRuleDto,
    @Req() req: AuthedRequest,
  ) {
    if (dto.rateBps === undefined && dto.fixedAmount === undefined)
      throw ApiError.unprocessable(ErrorCode.VALIDATION_FAILED, 'Taux ou montant fixe obligatoire');
    const effectiveFrom = dto.effectiveFrom ? new Date(dto.effectiveFrom) : new Date();
    const rule = await this.prisma.$transaction(async (tx) => {
      if (dto.supersedesId) {
        const old = await tx.commissionRule.findUnique({ where: { id: dto.supersedesId } });
        if (!old || old.effectiveTo)
          throw ApiError.conflict(ErrorCode.CONFLICT, 'Règle remplacée introuvable ou déjà close');
        await tx.commissionRule.update({ where: { id: old.id }, data: { effectiveTo: effectiveFrom } });
      }
      return tx.commissionRule.create({
        data: {
          countryCode: dto.countryCode,
          categoryId: dto.categoryId,
          ownerType: dto.ownerType ?? 'ANY',
          payer: dto.payer,
          rateBps: dto.rateBps,
          fixedAmount: dto.fixedAmount !== undefined ? BigInt(dto.fixedAmount) : null,
          minAmount: dto.minAmount !== undefined ? BigInt(dto.minAmount) : null,
          maxAmount: dto.maxAmount !== undefined ? BigInt(dto.maxAmount) : null,
          currency: 'XOF',
          priority: dto.priority ?? 0,
          effectiveFrom,
          supersedesId: dto.supersedesId,
          createdById: auth.userId,
        },
      });
    });
    await this.audit.adminAction(
      {
        actorUserId: auth.userId,
        action: 'commission_rule.create',
        resourceType: 'commission_rule',
        resourceId: rule.id,
        justification: dto.justification,
      },
      requestMeta(req),
    );
    return json(rule);
  }
}
