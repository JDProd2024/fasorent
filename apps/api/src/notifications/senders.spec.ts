import { ExpoPushSender, type Recipient } from './senders';

const who = (tokens: string[]): Recipient => ({
  id: 'u',
  phone: '+22670000000',
  email: null,
  emailVerifiedAt: null,
  pushTokens: tokens,
});

describe('ExpoPushSender', () => {
  it('envoie un message par appareil Expo, avec le jeton d’accès, et retire les appareils morts', async () => {
    const calls: { url: string; headers: Record<string, string>; body: unknown }[] = [];
    const dead: string[] = [];
    const sender = new ExpoPushSender(
      'tok',
      async (t) => void dead.push(t),
      async (url, init) => {
        calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: [
              { status: 'ok', id: 'ticket-1' },
              { status: 'error', details: { error: 'DeviceNotRegistered' } },
            ],
          }),
        };
      },
    );
    const r = who(['ExpoPushToken[aaa]', 'ExponentPushToken[bbb]', 'fcm-brut']);
    expect(sender.reachable(r)).toBe(true);
    expect(await sender.send(r, 'Réservation confirmée', 'FR-123')).toBe('ticket-1');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(ExpoPushSender.URL);
    expect(calls[0]!.headers.Authorization).toBe('Bearer tok');
    expect(calls[0]!.body).toEqual([
      {
        to: 'ExpoPushToken[aaa]',
        title: 'Réservation confirmée',
        body: 'FR-123',
        sound: 'default',
        priority: 'high',
      },
      {
        to: 'ExponentPushToken[bbb]',
        title: 'Réservation confirmée',
        body: 'FR-123',
        sound: 'default',
        priority: 'high',
      },
    ]);
    expect(dead).toEqual(['ExponentPushToken[bbb]']);
  });

  it('échec signalé (le service de notifications rejoue ou passe au SMS)', async () => {
    const sender = new ExpoPushSender(undefined, undefined, async () => ({
      ok: false,
      status: 503,
      json: async () => ({}),
    }));
    await expect(sender.send(who(['ExpoPushToken[a]']), 't', 'b')).rejects.toThrow('HTTP 503');
    expect(sender.reachable(who(['jeton-inconnu']))).toBe(false);
  });
});
