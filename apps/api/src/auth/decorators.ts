import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';

export const IS_PUBLIC = 'fasorent:public';

/** Route accessible sans authentification (visiteur, §2). Tout le reste exige un jeton. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export interface AuthContext {
  userId: string;
  sessionId: string;
  /** La session a été ouverte (ou élevée) avec le second facteur TOTP. */
  mfa: boolean;
  phoneVerified: boolean;
}

export type AuthedRequest = Request & { id?: string; auth?: AuthContext };

export const CurrentAuth = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthContext => {
  const req = ctx.switchToHttp().getRequest<AuthedRequest>();
  if (!req.auth) throw new Error('CurrentAuth utilisé sur une route publique');
  return req.auth;
});
