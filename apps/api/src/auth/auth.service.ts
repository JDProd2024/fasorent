import { Injectable } from '@nestjs/common';
import { OtpPurpose, Prisma, User } from '@prisma/client';
import { ErrorCode } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { maskPhone, parsePhone } from '../common/phone';
import { RequestMeta } from '../common/request-context';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { emitEvent } from '../audit/outbox';
import { MfaService } from './mfa.service';
import { OtpService } from './otp.service';
import { PasswordService } from './password.service';
import { SessionService, TokenPair } from './session.service';
import { TokenService } from './token.service';
import type { RegisterDto } from './dto';

export const MAX_FAILED_LOGINS = 5;
export const LOCK_DURATION_MS = 15 * 60_000;

export type LoginResult = TokenPair | { mfaRequired: true; mfaToken: string };

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly otp: OtpService,
    private readonly sessions: SessionService,
    private readonly mfa: MfaService,
    private readonly audit: AuditService,
    private readonly tokens: TokenService,
  ) {}

  /**
   * Inscription (REC-001). Le compte n'est utilisable qu'après vérification du téléphone.
   * Un numéro déjà inscrit mais jamais vérifié peut être repris : seule la possession
   * du téléphone, prouvée par l'OTP, compte.
   */
  async register(dto: RegisterDto, meta: RequestMeta): Promise<{ phone: string; otpSentTo: string }> {
    const { e164, countryCode } = parsePhone(dto.phone);
    const country = await this.prisma.country.findUnique({ where: { code: countryCode } });
    if (!country?.isActive)
      throw ApiError.badRequest(ErrorCode.COUNTRY_NOT_SUPPORTED, 'Pays non encore ouvert sur FasoRent');

    const email = dto.email?.trim().toLowerCase() || null;
    const passwordHash = await this.passwords.hash(dto.password);
    const existing = await this.prisma.user.findUnique({ where: { phone: e164 } });
    if (existing?.phoneVerifiedAt)
      throw ApiError.conflict(ErrorCode.PHONE_ALREADY_REGISTERED, 'Ce numéro est déjà inscrit');
    if (email) {
      const byEmail = await this.prisma.user.findUnique({ where: { email } });
      if (byEmail && byEmail.id !== existing?.id)
        throw ApiError.conflict(ErrorCode.EMAIL_ALREADY_REGISTERED, 'Cette adresse e-mail est déjà utilisée');
    }

    const profile = {
      displayName: dto.displayName.trim(),
      firstName: dto.firstName?.trim(),
      lastName: dto.lastName?.trim(),
    };
    const user = await this.prisma.$transaction(async (tx) => {
      if (existing) {
        const u = await tx.user.update({
          where: { id: existing.id },
          data: { passwordHash, email, countryCode },
        });
        await tx.userProfile.upsert({
          where: { userId: u.id },
          update: profile,
          create: { userId: u.id, ...profile },
        });
        return u;
      }
      const u = await tx.user.create({
        data: {
          phone: e164,
          email,
          passwordHash,
          countryCode,
          locale: country.defaultLocale,
          userProfile: { create: profile },
        },
      });
      await emitEvent(tx, {
        aggregateType: 'user',
        aggregateId: u.id,
        type: 'user.registered',
        payload: { userId: u.id, countryCode },
      });
      return u;
    });

    await this.audit.log(
      {
        event: existing ? 'auth.register_retaken' : 'auth.registered',
        actorUserId: user.id,
        resourceType: 'user',
        resourceId: user.id,
      },
      meta,
    );
    await this.otp.issue(user.id, e164, OtpPurpose.PHONE_VERIFICATION);
    return { phone: e164, otpSentTo: maskPhone(e164) };
  }

  async verifyPhone(rawPhone: string, code: string, meta: RequestMeta): Promise<TokenPair> {
    const user = await this.findByPhone(rawPhone);
    if (!user || user.phoneVerifiedAt) throw ApiError.badRequest(ErrorCode.OTP_INVALID, 'Code invalide');
    return this.prisma.$transaction(async (tx) => {
      await this.otp.consume(user.id, OtpPurpose.PHONE_VERIFICATION, code, tx);
      await tx.user.update({
        where: { id: user.id },
        data: { phoneVerifiedAt: new Date(), lastLoginAt: new Date() },
      });
      await tx.verification.create({
        data: {
          kind: 'PHONE',
          status: 'VERIFIED',
          userId: user.id,
          decidedAt: new Date(),
          providerKey: 'sms_otp',
        },
      });
      await emitEvent(tx, {
        aggregateType: 'user',
        aggregateId: user.id,
        type: 'verification.changed',
        payload: { userId: user.id, kind: 'PHONE', status: 'VERIFIED' },
      });
      await this.audit.log(
        { event: 'auth.phone_verified', actorUserId: user.id, resourceType: 'user', resourceId: user.id },
        meta,
        tx,
      );
      return this.sessions.open(user.id, meta, { mfa: false }, tx);
    });
  }

  /** Toujours 202 côté contrôleur : la réponse ne révèle pas si le numéro est inscrit. */
  async resendVerification(rawPhone: string): Promise<void> {
    const user = await this.findByPhone(rawPhone).catch(() => null);
    if (!user || user.phoneVerifiedAt) return;
    try {
      await this.otp.issue(user.id, user.phone, OtpPurpose.PHONE_VERIFICATION);
    } catch (e) {
      if (e instanceof ApiError && e.code === ErrorCode.OTP_RESEND_TOO_SOON) return; // silencieux : pas d'oracle
      throw e;
    }
  }

  async login(rawPhone: string, password: string, meta: RequestMeta): Promise<LoginResult> {
    let user: User | null = null;
    try {
      user = await this.findByPhone(rawPhone);
    } catch {
      user = null; // numéro mal formé : même réponse qu'un mauvais mot de passe
    }
    if (user?.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      await this.passwords.verify(null, password);
      throw ApiError.tooMany(
        ErrorCode.INVALID_CREDENTIALS,
        'Compte temporairement verrouillé après plusieurs échecs',
        {
          retryAfter: Math.ceil((user.lockedUntil.getTime() - Date.now()) / 1000),
        },
      );
    }
    const ok = await this.passwords.verify(user?.passwordHash, password);
    if (!user || !ok) {
      if (user) await this.recordFailure(user, meta, 'password');
      throw ApiError.unauthorized(ErrorCode.INVALID_CREDENTIALS, 'Numéro ou mot de passe incorrect');
    }
    if (user.status !== 'ACTIVE')
      throw ApiError.forbidden(ErrorCode.ACCOUNT_SUSPENDED, 'Compte suspendu ou fermé');
    if (!user.phoneVerifiedAt)
      throw ApiError.forbidden(ErrorCode.PHONE_NOT_VERIFIED, 'Vérifiez d’abord votre numéro de téléphone');

    if (user.mfaEnabledAt) {
      return { mfaRequired: true, mfaToken: this.tokens.signMfaChallenge(user.id) };
    }
    return this.completeLogin(user.id, meta, false);
  }

  async loginMfa(mfaToken: string, code: string, meta: RequestMeta): Promise<TokenPair> {
    const { sub } = this.tokens.verifyMfaChallenge(mfaToken);
    const user = await this.prisma.user.findUnique({ where: { id: sub } });
    if (!user?.mfaEnabledAt || !user.mfaSecretEnc || user.status !== 'ACTIVE')
      throw ApiError.unauthorized(ErrorCode.TOKEN_INVALID, 'Jeton MFA invalide');
    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      throw ApiError.tooMany(
        ErrorCode.MFA_INVALID,
        'Compte temporairement verrouillé après plusieurs échecs',
      );
    }
    const step = this.mfa.verify(user.mfaSecretEnc, code, user.mfaLastStep);
    if (step === null) {
      await this.recordFailure(user, meta, 'mfa');
      throw ApiError.unauthorized(ErrorCode.MFA_INVALID, 'Code d’authentification invalide');
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { mfaLastStep: step } });
    return this.completeLogin(user.id, meta, true);
  }

  refresh(refreshToken: string, meta: RequestMeta): Promise<TokenPair> {
    return this.sessions.rotate(refreshToken, meta);
  }

  async logout(userId: string, sessionId: string, all: boolean, meta: RequestMeta): Promise<void> {
    if (all) await this.sessions.revokeAll(userId, 'logout_all');
    else await this.sessions.revoke(sessionId, 'logout');
    await this.audit.log(
      {
        event: all ? 'auth.logout_all' : 'auth.logout',
        actorUserId: userId,
        resourceType: 'session',
        resourceId: sessionId,
      },
      meta,
    );
  }

  /** Toujours 202 côté contrôleur, pour ne pas révéler l'existence du compte. */
  async forgotPassword(rawPhone: string, meta: RequestMeta): Promise<void> {
    const user = await this.findByPhone(rawPhone).catch(() => null);
    if (!user?.phoneVerifiedAt || user.status === 'CLOSED') return;
    try {
      await this.otp.issue(user.id, user.phone, OtpPurpose.PASSWORD_RESET);
    } catch (e) {
      if (e instanceof ApiError && e.code === ErrorCode.OTP_RESEND_TOO_SOON) return; // silencieux : pas d'oracle
      throw e;
    }
    await this.audit.log(
      {
        event: 'auth.password_reset_requested',
        actorUserId: user.id,
        resourceType: 'user',
        resourceId: user.id,
      },
      meta,
    );
  }

  async resetPassword(rawPhone: string, code: string, newPassword: string, meta: RequestMeta): Promise<void> {
    const user = await this.findByPhone(rawPhone).catch(() => null);
    if (!user?.phoneVerifiedAt) throw ApiError.badRequest(ErrorCode.OTP_INVALID, 'Code invalide');
    const passwordHash = await this.passwords.hash(newPassword);
    await this.prisma.$transaction(async (tx) => {
      await this.otp.consume(user.id, OtpPurpose.PASSWORD_RESET, code, tx);
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash, failedLoginCount: 0, lockedUntil: null },
      });
      const n = await this.sessions.revokeAll(user.id, 'password_reset', tx);
      await this.audit.log(
        {
          event: 'auth.password_reset',
          actorUserId: user.id,
          resourceType: 'user',
          resourceId: user.id,
          metadata: { revokedSessions: n },
        },
        meta,
        tx,
      );
    });
  }

  // ─── MFA ───

  async mfaSetup(userId: string): Promise<{ secret: string; otpauthUrl: string }> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.mfaEnabledAt)
      throw ApiError.conflict(ErrorCode.MFA_ALREADY_ENABLED, 'Le second facteur est déjà activé');
    const { secret, encrypted } = this.mfa.newSecret();
    await this.prisma.user.update({
      where: { id: userId },
      data: { mfaSecretEnc: encrypted, mfaLastStep: null },
    });
    return { secret, otpauthUrl: this.mfa.otpauthUrl(secret, user.phone) };
  }

  /** Active le TOTP après un premier code correct ; la session courante est élevée au niveau MFA. */
  async mfaEnable(userId: string, sessionId: string, code: string, meta: RequestMeta): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.mfaEnabledAt)
      throw ApiError.conflict(ErrorCode.MFA_ALREADY_ENABLED, 'Le second facteur est déjà activé');
    if (!user.mfaSecretEnc)
      throw ApiError.badRequest(ErrorCode.MFA_INVALID, 'Lancez d’abord la configuration du second facteur');
    const step = this.mfa.verify(user.mfaSecretEnc, code, user.mfaLastStep);
    if (step === null) throw ApiError.badRequest(ErrorCode.MFA_INVALID, 'Code d’authentification invalide');
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { mfaEnabledAt: new Date(), mfaLastStep: step } });
      await tx.session.update({ where: { id: sessionId }, data: { mfaVerifiedAt: new Date() } });
      await this.audit.log(
        { event: 'auth.mfa_enabled', actorUserId: userId, resourceType: 'user', resourceId: userId },
        meta,
        tx,
      );
    });
  }

  // ─── interne ───

  private async completeLogin(userId: string, meta: RequestMeta, mfa: boolean): Promise<TokenPair> {
    return this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
      });
      await this.audit.log(
        {
          event: 'auth.login',
          actorUserId: userId,
          resourceType: 'user',
          resourceId: userId,
          metadata: { mfa },
        },
        meta,
        tx,
      );
      return this.sessions.open(userId, meta, { mfa }, tx);
    });
  }

  private async recordFailure(user: User, meta: RequestMeta, factor: 'password' | 'mfa'): Promise<void> {
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginCount: { increment: 1 } },
      select: { failedLoginCount: true },
    });
    const lock = updated.failedLoginCount >= MAX_FAILED_LOGINS;
    if (lock) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { lockedUntil: new Date(Date.now() + LOCK_DURATION_MS), failedLoginCount: 0 },
      });
    }
    await this.audit.log(
      {
        event: lock ? 'auth.account_locked' : 'auth.login_failed',
        actorUserId: user.id,
        resourceType: 'user',
        resourceId: user.id,
        metadata: { factor } as Prisma.InputJsonValue,
      },
      meta,
    );
  }

  private findByPhone(raw: string): Promise<User | null> {
    const { e164 } = parsePhone(raw);
    return this.prisma.user.findUnique({ where: { phone: e164 } });
  }
}
