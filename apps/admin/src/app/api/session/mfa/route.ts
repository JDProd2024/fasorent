import { NextResponse } from 'next/server';
import { forward, sameOrigin, withSession, type TokenPair } from '@/lib/session-cookie';

export async function POST(req: Request) {
  if (!sameOrigin(req))
    return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'Origine refusée' } }, { status: 403 });
  const body = (await req.json()) as { mfaToken?: string; code?: string };
  const res = await forward('/auth/mfa/verify', body, req);
  const data = (await res.json()) as TokenPair;
  if (!res.ok) return NextResponse.json(data, { status: res.status });
  return withSession(data);
}
