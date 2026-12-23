import { NextResponse } from 'next/server';
import { forward, sameOrigin, withSession, type TokenPair } from '@/lib/session-cookie';

export async function POST(req: Request) {
  if (!sameOrigin(req))
    return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'Origine refusée' } }, { status: 403 });
  const body = (await req.json()) as { phone?: string; password?: string };
  const res = await forward('/auth/login', { phone: body.phone, password: body.password }, req);
  const data = (await res.json()) as
    (TokenPair & { mfaRequired?: false }) | { mfaRequired: true; mfaToken: string };
  if (!res.ok) return NextResponse.json(data, { status: res.status });
  if ('mfaRequired' in data && data.mfaRequired) return NextResponse.json(data);
  return withSession(data as TokenPair);
}
