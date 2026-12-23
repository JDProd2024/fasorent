import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

const SUPPORTED = ['fr', 'en'];

/** Langue demandée : ?locale=, sinon Accept-Language, sinon français (A-27). */
export const Locale = createParamDecorator((_: unknown, ctx: ExecutionContext): string => {
  const req = ctx.switchToHttp().getRequest<Request>();
  const q = typeof req.query.locale === 'string' ? req.query.locale.slice(0, 2).toLowerCase() : undefined;
  if (q && SUPPORTED.includes(q)) return q;
  const header = req.header('accept-language') ?? '';
  for (const part of header.split(',')) {
    const code = part.trim().slice(0, 2).toLowerCase();
    if (SUPPORTED.includes(code)) return code;
  }
  return 'fr';
});
