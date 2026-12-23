import { Inject, Injectable } from '@nestjs/common';
import * as jwt from 'jsonwebtoken';
import { ErrorCode } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { ENV, Env } from '../config/env';

const ISSUER = 'fasorent-api';

interface AccessClaims {
  sub: string;
  sid: string;
  typ: 'access';
}

interface MfaClaims {
  sub: string;
  typ: 'mfa';
}

/**
 * Jeton d'accès JWT court (15 min par défaut) lié à une session en base : révoquer la session
 * invalide immédiatement le jeton, puisque le guard vérifie la session à chaque requête.
 */
@Injectable()
export class TokenService {
  constructor(@Inject(ENV) private readonly env: Env) {}

  signAccess(userId: string, sessionId: string): string {
    const claims: AccessClaims = { sub: userId, sid: sessionId, typ: 'access' };
    return jwt.sign(claims, this.env.JWT_ACCESS_SECRET, {
      algorithm: 'HS256',
      issuer: ISSUER,
      expiresIn: this.env.ACCESS_TOKEN_TTL_SECONDS,
    });
  }

  verifyAccess(token: string): AccessClaims {
    const claims = this.verify(token);
    if (claims.typ !== 'access' || typeof claims.sid !== 'string')
      throw ApiError.unauthorized(ErrorCode.TOKEN_INVALID, 'Jeton invalide');
    return claims as AccessClaims;
  }

  /** Jeton intermédiaire entre le mot de passe et le code TOTP : 5 minutes, inutilisable ailleurs. */
  signMfaChallenge(userId: string): string {
    const claims: MfaClaims = { sub: userId, typ: 'mfa' };
    return jwt.sign(claims, this.env.JWT_ACCESS_SECRET, {
      algorithm: 'HS256',
      issuer: ISSUER,
      expiresIn: 300,
    });
  }

  verifyMfaChallenge(token: string): MfaClaims {
    const claims = this.verify(token);
    if (claims.typ !== 'mfa') throw ApiError.unauthorized(ErrorCode.TOKEN_INVALID, 'Jeton MFA invalide');
    return claims as MfaClaims;
  }

  private verify(token: string): jwt.JwtPayload & { typ?: string; sub: string } {
    try {
      const claims = jwt.verify(token, this.env.JWT_ACCESS_SECRET, { algorithms: ['HS256'], issuer: ISSUER });
      if (typeof claims === 'string' || typeof claims.sub !== 'string') throw new Error('forme');
      return claims as jwt.JwtPayload & { sub: string };
    } catch {
      throw ApiError.unauthorized(ErrorCode.TOKEN_INVALID, 'Jeton invalide ou expiré');
    }
  }
}
