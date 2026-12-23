import { clearSession, forward } from '@/lib/session-cookie';

export async function POST(req: Request) {
  const auth = req.headers.get('authorization');
  if (auth) await forward('/auth/logout', {}, req, auth).catch(() => undefined);
  return clearSession();
}
