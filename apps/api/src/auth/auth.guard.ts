import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorCode } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { PrismaService } from '../prisma/prisma.service';
import { AuthedRequest, IS_PUBLIC } from './decorators';
import { TokenService } from './token.service';

/**
 * Guard global : toute route exige un jeton d'accès valide, sauf @Public().
 * La session est relue à chaque requête : une révocation (déconnexion, suspension,
 * vol de jeton) prend effet immédiatement, sans attendre l'expiration du JWT.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http') return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()]);

    const header = req.header('authorization');
    if (!header) {
      if (isPublic) return true;
      throw ApiError.unauthorized();
    }
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token)
      throw ApiError.unauthorized(ErrorCode.TOKEN_INVALID, 'En-tête Authorization invalide');

    const claims = this.tokens.verifyAccess(token);
    const session = await this.prisma.session.findUnique({
      where: { id: claims.sid },
      select: {
        userId: true,
        revokedAt: true,
        expiresAt: true,
        mfaVerifiedAt: true,
        user: { select: { status: true, phoneVerifiedAt: true } },
      },
    });
    if (
      !session ||
      session.userId !== claims.sub ||
      session.revokedAt ||
      session.expiresAt.getTime() <= Date.now()
    ) {
      throw ApiError.unauthorized(ErrorCode.TOKEN_INVALID, 'Session fermée ou expirée');
    }
    if (session.user.status !== 'ACTIVE')
      throw ApiError.forbidden(ErrorCode.ACCOUNT_SUSPENDED, 'Compte suspendu ou fermé');

    req.auth = {
      userId: claims.sub,
      sessionId: claims.sid,
      mfa: session.mfaVerifiedAt !== null,
      phoneVerified: session.user.phoneVerifiedAt !== null,
    };
    return true;
  }
}
