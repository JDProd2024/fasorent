import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ErrorCode } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { randomToken, sha256 } from '../common/crypto';
import { RequestMeta } from '../common/request-context';
import { ENV, Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { TokenService } from './token.service';

export interface TokenPair {
  tokenType: 'Bearer';
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: string;
  mfa: boolean;
}

export type RevokeReason =
  'logout' | 'logout_all' | 'rotated' | 'reuse_detected' | 'password_reset' | 'suspended' | 'user_revoked';

type Db = Prisma.TransactionClient | PrismaService;

/**
 * Sessions à jeton de rafraîchissement rotatif (§14.1) : chaque usage révoque le jeton présenté
 * et en émet un nouveau. Présenter un jeton déjà tourné signale un vol : toutes les sessions
 * du compte sont alors révoquées.
 */
@Injectable()
export class SessionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async open(
    userId: string,
    meta: RequestMeta,
    opts: { mfa: boolean; rotatedFromId?: string },
    db: Db = this.prisma,
  ): Promise<TokenPair> {
    const refreshToken = randomToken();
    const expiresAt = new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
    const session = await db.session.create({
      data: {
        userId,
        refreshTokenHash: sha256(refreshToken),
        rotatedFromId: opts.rotatedFromId,
        userAgent: meta.userAgent,
        ip: meta.ip,
        mfaVerifiedAt: opts.mfa ? new Date() : null,
        expiresAt,
      },
    });
    return {
      tokenType: 'Bearer',
      accessToken: this.tokens.signAccess(userId, session.id),
      accessTokenExpiresIn: this.env.ACCESS_TOKEN_TTL_SECONDS,
      refreshToken,
      refreshTokenExpiresAt: expiresAt.toISOString(),
      mfa: opts.mfa,
    };
  }

  async rotate(refreshToken: string, meta: RequestMeta): Promise<TokenPair> {
    const current = await this.prisma.session.findUnique({
      where: { refreshTokenHash: sha256(refreshToken) },
      include: { user: { select: { status: true } } },
    });
    if (!current) throw ApiError.unauthorized(ErrorCode.TOKEN_INVALID, 'Jeton de rafraîchissement invalide');

    if (current.revokedAt) {
      if (current.revokedReason === 'rotated') {
        const n = await this.revokeAll(current.userId, 'reuse_detected');
        await this.audit.log(
          {
            event: 'auth.refresh_reuse_detected',
            actorUserId: current.userId,
            resourceType: 'session',
            resourceId: current.id,
            metadata: { revokedSessions: n },
          },
          meta,
        );
        throw ApiError.unauthorized(
          ErrorCode.TOKEN_REUSED,
          'Jeton déjà utilisé : toutes les sessions ont été fermées par sécurité',
        );
      }
      throw ApiError.unauthorized(ErrorCode.TOKEN_INVALID, 'Session fermée');
    }
    if (current.expiresAt.getTime() <= Date.now())
      throw ApiError.unauthorized(ErrorCode.TOKEN_INVALID, 'Session expirée');
    if (current.user.status !== 'ACTIVE')
      throw ApiError.forbidden(ErrorCode.ACCOUNT_SUSPENDED, 'Compte suspendu ou fermé');

    return this.prisma.$transaction(async (tx) => {
      // Révocation conditionnelle : deux rafraîchissements simultanés ne peuvent pas réussir tous les deux.
      const done = await tx.session.updateMany({
        where: { id: current.id, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: 'rotated' },
      });
      if (done.count !== 1)
        throw ApiError.unauthorized(ErrorCode.TOKEN_INVALID, 'Jeton de rafraîchissement déjà utilisé');
      return this.open(
        current.userId,
        meta,
        { mfa: current.mfaVerifiedAt !== null, rotatedFromId: current.id },
        tx,
      );
    });
  }

  async revoke(sessionId: string, reason: RevokeReason, db: Db = this.prisma): Promise<boolean> {
    const r = await db.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
    return r.count === 1;
  }

  async revokeAll(userId: string, reason: RevokeReason, db: Db = this.prisma): Promise<number> {
    const r = await db.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date(), revokedReason: reason },
    });
    return r.count;
  }
}
