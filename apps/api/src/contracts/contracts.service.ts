import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Booking, Prisma } from '@prisma/client';
import { ErrorCode, SYSTEM_USER_ID } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { RequestMeta } from '../common/request-context';
import { AuditService } from '../audit/audit.service';
import { emitEvent } from '../audit/outbox';
import { AuthContext } from '../auth/decorators';
import { OtpService } from '../auth/otp.service';
import { BookingsService, json } from '../bookings/bookings.service';
import { MediaService } from '../media/media.service';
import { PrismaService } from '../prisma/prisma.service';
import { renderPdf } from './pdf';

type Tx = Prisma.TransactionClient;
export const DEFAULT_CONTRACT_KEY = 'location-standard';

const fmt = (n: bigint | number) =>
  `${new Intl.NumberFormat('fr-FR').format(Number(n)).replace(/\u202f/g, ' ')} F CFA`;
const day = (d: Date) => d.toISOString().replace('T', ' ').slice(0, 16) + ' (heure de Ouagadougou)';

/**
 * Contrats de location (§7.1, A-22). Généré à la confirmation depuis un modèle versionné, figé en
 * PDF avec son empreinte SHA-256 ; chaque partie accepte avec un code SMS à usage unique. Toute
 * altération du fichier stocké est détectée avant signature et à la vérification.
 */
@Injectable()
export class ContractsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bookings: BookingsService,
    private readonly media: MediaService,
    private readonly otp: OtpService,
    private readonly audit: AuditService,
  ) {
    bookings.onConfirm((tx, b) => this.generate(tx, b));
  }

  async generate(tx: Tx, booking: Booking): Promise<void> {
    if (await tx.contract.findUnique({ where: { bookingId: booking.id } })) return;
    const b = await tx.booking.findUniqueOrThrow({
      where: { id: booking.id },
      include: {
        bookingItems: {
          include: { listing: { select: { title: true, categoryId: true, conditions: true, city: true } } },
        },
        renter: { include: { userProfile: true } },
        owner: { include: { userProfile: true } },
        organization: true,
        cancellationPolicyVersion: { include: { policy: true } },
      },
    });
    const categoryId = b.bookingItems[0]!.listing.categoryId;
    const template =
      (await tx.contractTemplate.findFirst({
        where: { categoryId, locale: 'fr' },
        orderBy: { version: 'desc' },
      })) ??
      (await tx.contractTemplate.findFirstOrThrow({
        where: { key: DEFAULT_CONTRACT_KEY, categoryId: null, locale: 'fr' },
        orderBy: { version: 'desc' },
      }));
    const vars: Record<string, string> = {
      reference: b.reference,
      proprietaire: b.organization?.name ?? b.owner.userProfile?.displayName ?? 'Propriétaire',
      proprietaire_telephone: b.owner.phone,
      locataire: b.renter.userProfile?.displayName ?? 'Locataire',
      locataire_telephone: b.renter.phone,
      biens: b.bookingItems
        .map((i) => `- ${i.listing.title} × ${i.quantity} (${fmt(i.lineAmount)})`)
        .join('\n'),
      debut: day(b.startsAt),
      fin: day(b.endsAt),
      sous_total: fmt(b.subtotalAmount),
      livraison: fmt(b.deliveryAmount),
      frais_service: fmt(b.renterServiceFeeAmount),
      total: fmt(b.totalAmount),
      caution: fmt(b.depositAmount),
      paiement:
        b.paymentMethod === 'DIRECT'
          ? 'paiement direct entre les parties (§6.1)'
          : 'paiement par la plateforme via un prestataire agréé',
      politique: b.cancellationPolicyVersion
        ? `${b.cancellationPolicyVersion.policy.name} (version ${b.cancellationPolicyVersion.version})`
        : 'aucune',
      conditions:
        b.bookingItems
          .map((i) => i.listing.conditions)
          .filter(Boolean)
          .join('\n') || 'Aucune condition particulière.',
      ville: b.bookingItems[0]!.listing.city,
      date: b.confirmedAt?.toISOString().slice(0, 10) ?? new Date().toISOString().slice(0, 10),
    };
    const text = template.body.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => vars[k] ?? `{{${k}}}`);
    const pdf = renderPdf(
      (template.approvedAt
        ? ''
        : 'MODÈLE NON ENCORE VALIDÉ PAR UN JURISTE — À NE PAS UTILISER EN PRODUCTION\n\n') + text,
    );
    const file = await this.media.storeGenerated(SYSTEM_USER_ID, pdf, 'application/pdf', tx);
    await tx.contract.create({
      data: {
        bookingId: b.id,
        contractVersions: {
          create: { version: 1, templateId: template.id, mediaId: file.id, sha256: file.sha256 },
        },
      },
    });
    await emitEvent(tx, {
      aggregateType: 'booking',
      aggregateId: b.id,
      type: 'contract.generated',
      payload: { sha256: file.sha256 },
    });
  }

  async view(auth: AuthContext, bookingId: string) {
    await this.bookings.loadParty(auth, bookingId);
    const v = await this.current(bookingId);
    return json({
      version: v.version,
      sha256: v.sha256,
      createdAt: v.createdAt,
      templateApproved: !!v.template.approvedAt,
      templateVersion: v.template.version,
      url: await this.media.signedUrl(v.media),
      signatures: v.contractSignatures.map((s) => ({
        role: s.role,
        userId: s.userId,
        signedAt: s.signedAt,
        method: s.method,
      })),
      fullySigned: v.contractSignatures.length >= 2,
    });
  }

  async requestCode(auth: AuthContext, bookingId: string): Promise<void> {
    await this.bookings.loadParty(auth, bookingId);
    await this.current(bookingId);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: auth.userId } });
    await this.otp.issue(auth.userId, user.phone, 'CONTRACT_SIGNATURE');
  }

  async sign(auth: AuthContext, bookingId: string, code: string, meta: RequestMeta) {
    const { role } = await this.bookings.loadParty(auth, bookingId);
    const v = await this.current(bookingId);
    if (v.contractSignatures.some((s) => s.role === (role === 'renter' ? 'RENTER' : 'OWNER')))
      throw ApiError.conflict(ErrorCode.CONFLICT, 'Contrat déjà signé pour votre partie');
    if (!(await this.intact(v.media, v.sha256)))
      throw ApiError.conflict(
        ErrorCode.CONTRACT_NOT_READY,
        'Le document stocké ne correspond plus à son empreinte',
      );
    await this.prisma.$transaction(async (tx) => {
      await this.otp.consume(auth.userId, 'CONTRACT_SIGNATURE', code, tx);
      await tx.contractSignature.create({
        data: {
          contractVersionId: v.id,
          userId: auth.userId,
          role: role === 'renter' ? 'RENTER' : 'OWNER',
          otpVerifiedAt: new Date(),
          ip: meta.ip,
          userAgent: meta.userAgent,
        },
      });
      await emitEvent(tx, {
        aggregateType: 'booking',
        aggregateId: bookingId,
        type: 'contract.signed',
        payload: { role, sha256: v.sha256 },
      });
    });
    await this.audit.log(
      {
        event: 'contract.signed',
        actorUserId: auth.userId,
        resourceType: 'booking',
        resourceId: bookingId,
        metadata: { sha256: v.sha256 },
      },
      meta,
    );
    return this.view(auth, bookingId);
  }

  /** Recalcule l'empreinte du fichier stocké et la compare à celle enregistrée. */
  async verify(auth: AuthContext, bookingId: string) {
    await this.bookings.loadParty(auth, bookingId);
    const v = await this.current(bookingId);
    return { sha256: v.sha256, intact: await this.intact(v.media, v.sha256) };
  }

  async fullySigned(bookingId: string): Promise<boolean> {
    const v = await this.prisma.contractVersion.findFirst({
      where: { contract: { bookingId } },
      orderBy: { version: 'desc' },
      include: { contractSignatures: true },
    });
    return !!v && new Set(v.contractSignatures.map((s) => s.role)).size === 2;
  }

  private async current(bookingId: string) {
    const v = await this.prisma.contractVersion.findFirst({
      where: { contract: { bookingId } },
      orderBy: { version: 'desc' },
      include: { media: true, template: true, contractSignatures: true },
    });
    if (!v)
      throw ApiError.conflict(
        ErrorCode.CONTRACT_NOT_READY,
        'Le contrat est généré à la confirmation de la réservation',
      );
    return v;
  }

  private async intact(media: Parameters<MediaService['read']>[0], sha256: string): Promise<boolean> {
    const body = await this.media.read(media).catch(() => null);
    return !!body && createHash('sha256').update(body).digest('hex') === sha256;
  }
}

export const DEFAULT_CONTRACT_BODY = `CONTRAT DE LOCATION N° {{reference}}

Entre {{proprietaire}} (téléphone {{proprietaire_telephone}}), ci-après « le Propriétaire »,
et {{locataire}} (téléphone {{locataire_telephone}}), ci-après « le Locataire »,
mis en relation par la plateforme FasoRent.

ARTICLE 1 — OBJET
Le Propriétaire loue au Locataire les biens suivants :
{{biens}}

ARTICLE 2 — DURÉE
Du {{debut}} au {{fin}}.

ARTICLE 3 — PRIX
Sous-total de location : {{sous_total}}. Livraison : {{livraison}}. Frais de service : {{frais_service}}.
Total : {{total}}, réglé par {{paiement}}.

ARTICLE 4 — CAUTION
Caution convenue : {{caution}}. Elle ne constitue pas un paiement de la location. Elle est restituée
après la restitution des biens, déduction faite des seules retenues justifiées par le constat de restitution.

ARTICLE 5 — REMISE ET RESTITUTION
Un constat contradictoire avec photographies est établi à la remise et à la restitution, et validé
par les deux parties dans l'application.

ARTICLE 6 — RETARD
Tout retard de restitution peut donner lieu à une pénalité égale au tarif journalier par jour entamé,
dans la limite de sept jours, sauf accord contraire des parties ou décision de litige.

ARTICLE 7 — ANNULATION
Politique applicable : {{politique}}, dans la version acceptée lors de la réservation.

ARTICLE 8 — CONDITIONS PARTICULIÈRES
{{conditions}}

ARTICLE 9 — LITIGES
Les parties s'efforcent de régler tout différend par la procédure de litige de la plateforme.

ARTICLE 10 — ACCEPTATION
Chaque partie accepte le présent contrat en saisissant le code à usage unique reçu par SMS. La date,
l'heure et l'empreinte numérique du document sont conservées comme preuve de l'acceptation.

Fait à {{ville}}, le {{date}}.`;
