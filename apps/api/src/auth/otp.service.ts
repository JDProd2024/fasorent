import { Inject, Injectable } from '@nestjs/common';
import { OtpPurpose, Prisma } from '@prisma/client';
import { ErrorCode } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { hmacSha256, numericCode, safeEqualHex } from '../common/crypto';
import { ENV, Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { SMS_SENDER, SmsSender } from '../sms/sms.sender';

export const OTP_TTL_MS = 10 * 60_000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_COOLDOWN_MS = 60_000;
export const OTP_MAX_PER_HOUR = 5;

const MESSAGES: Record<OtpPurpose, (code: string) => string> = {
  PHONE_VERIFICATION: (c) =>
    `FasoRent : votre code de vérification est ${c}. Il expire dans 10 minutes. Ne le communiquez à personne.`,
  PASSWORD_RESET: (c) =>
    `FasoRent : code de réinitialisation du mot de passe ${c}. Si vous n'êtes pas à l'origine de cette demande, ignorez ce message.`,
  CONTRACT_SIGNATURE: (c) =>
    `FasoRent : code ${c} pour signer votre contrat de location. Le saisir vaut acceptation du contrat. Expire dans 10 minutes.`,
};

/**
 * Codes à usage unique par SMS : 6 chiffres, 10 minutes, 5 essais, renvoi après 60 s,
 * 5 envois par heure au plus. Seule une empreinte HMAC (poivrée) est stockée.
 */
@Injectable()
export class OtpService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
    @Inject(SMS_SENDER) private readonly sms: SmsSender,
  ) {}

  private hash(challengeUser: string, code: string): string {
    return hmacSha256(this.env.OTP_PEPPER, `${challengeUser}:${code}`);
  }

  async issue(userId: string, phone: string, purpose: OtpPurpose): Promise<void> {
    const now = Date.now();
    const recent = await this.prisma.otpChallenge.findMany({
      where: { userId, purpose, createdAt: { gte: new Date(now - 3600_000) } },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    const last = recent[0];
    if (last && now - last.createdAt.getTime() < OTP_RESEND_COOLDOWN_MS) {
      const retryAfter = Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - last.createdAt.getTime())) / 1000);
      throw ApiError.tooMany(ErrorCode.OTP_RESEND_TOO_SOON, 'Attendez avant de redemander un code', {
        retryAfter,
      });
    }
    if (recent.length >= OTP_MAX_PER_HOUR) {
      throw ApiError.tooMany(
        ErrorCode.OTP_RESEND_TOO_SOON,
        'Trop de codes demandés, réessayez dans une heure',
        { retryAfter: 3600 },
      );
    }

    const code = numericCode(6);
    await this.prisma.$transaction(async (tx) => {
      // Un nouveau code invalide les précédents du même usage.
      await tx.otpChallenge.updateMany({
        where: { userId, purpose, consumedAt: null },
        data: { consumedAt: new Date(now) },
      });
      await tx.otpChallenge.create({
        data: {
          userId,
          purpose,
          phone,
          codeHash: this.hash(userId, code),
          expiresAt: new Date(now + OTP_TTL_MS),
        },
      });
    });
    await this.sms.send(phone, MESSAGES[purpose](code));
  }

  /** Consomme le code s'il est valide ; sinon compte l'essai et lève l'erreur adaptée. */
  async consume(
    userId: string,
    purpose: OtpPurpose,
    code: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    const challenge = await tx.otpChallenge.findFirst({
      where: { userId, purpose, consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!challenge) throw ApiError.badRequest(ErrorCode.OTP_INVALID, 'Code invalide');
    if (challenge.expiresAt.getTime() <= Date.now())
      throw ApiError.badRequest(ErrorCode.OTP_EXPIRED, 'Code expiré, demandez-en un nouveau');
    if (challenge.attempts >= OTP_MAX_ATTEMPTS) {
      throw ApiError.tooMany(ErrorCode.OTP_TOO_MANY_ATTEMPTS, 'Trop d’essais, demandez un nouveau code');
    }
    if (!safeEqualHex(challenge.codeHash, this.hash(userId, code))) {
      // Incrément hors transaction appelante : l'essai raté doit compter même si elle est annulée.
      await this.prisma.otpChallenge.update({
        where: { id: challenge.id },
        data: { attempts: { increment: 1 } },
      });
      throw ApiError.badRequest(ErrorCode.OTP_INVALID, 'Code invalide');
    }
    const done = await tx.otpChallenge.updateMany({
      where: { id: challenge.id, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    if (done.count !== 1) throw ApiError.badRequest(ErrorCode.OTP_INVALID, 'Code déjà utilisé');
  }
}
