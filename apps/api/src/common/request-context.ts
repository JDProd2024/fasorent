import type { Request } from 'express';

export interface RequestMeta {
  ip?: string;
  userAgent?: string;
  requestId?: string;
}

export function requestMeta(req: Request & { id?: string }): RequestMeta {
  return { ip: req.ip, userAgent: req.header('user-agent')?.slice(0, 512), requestId: req.id };
}
