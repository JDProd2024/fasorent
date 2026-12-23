import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Image, ScrollView, Text } from 'react-native';
import { formatMoney, idempotencyKey, PRICE_UNIT_LABEL, unwrap } from '@fasorent/api-client';
import { cached } from '@/lib/cache';
import { errorMessage, useSession } from '@/lib/session';
import type { ListingDetail } from '@/lib/types';
import { Button, C, Field, Loading, Notice, s } from '@/lib/ui';

interface Quote {
  totals: { total: number; currency: string };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const toIso = (d: string) => `${d}T08:00:00.000Z`;

export default function Listing() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { client, signedIn, online, sendOrQueue } = useSession();
  const router = useRouter();
  const [l, setL] = useState<ListingDetail | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(null);
  const [question, setQuestion] = useState('');
  const key = useRef(idempotencyKey());

  useEffect(() => {
    void cached(
      `listing:${id}`,
      async () =>
        (await unwrap(
          client.GET('/api/v1/listings/{id}', { params: { path: { id } } }),
        )) as unknown as ListingDetail,
    )
      .then((r) => setL(r.data))
      .catch((e: unknown) => setMsg({ kind: 'error', text: errorMessage(e) }));
  }, [client, id]);

  const body = () => ({
    items: [{ listingId: id, quantity: 1 }],
    startsAt: toIso(from),
    endsAt: toIso(to || from),
    paymentMethod: 'PLATFORM' as const,
  });

  async function getQuote() {
    setMsg(null);
    try {
      setQuote((await unwrap(client.POST('/api/v1/bookings/quote', { body: body() }))) as unknown as Quote);
    } catch (e) {
      setMsg({ kind: 'error', text: errorMessage(e) });
    }
  }

  async function book() {
    try {
      const b = (await unwrap(
        client.POST('/api/v1/bookings', {
          body: body(),
          params: { header: { 'idempotency-key': key.current } } as never,
        }),
      )) as unknown as { id: string };
      router.replace({ pathname: '/reservations/[id]', params: { id: b.id } });
    } catch (e) {
      setMsg({ kind: 'error', text: errorMessage(e) });
    }
  }

  async function ask() {
    const r = await sendOrQueue({
      method: 'POST',
      path: '/api/v1/conversations',
      body: { listingId: id, message: question },
    });
    setQuestion('');
    setMsg({
      kind: r === 'sent' ? 'ok' : 'info',
      text: r === 'sent' ? 'Message envoyé.' : 'Hors ligne : message gardé, il partira au retour du réseau.',
    });
  }

  if (!l) return msg ? <Notice kind="error">{msg.text}</Notice> : <Loading />;
  const first = l.media?.[0] ?? l.cover;
  const cover = first?.variants?.w1200 ?? first?.url;
  return (
    <ScrollView style={s.screen} keyboardShouldPersistTaps="handled">
      {cover && (
        <Image
          source={{ uri: cover }}
          style={{ width: '100%', aspectRatio: 4 / 3, borderRadius: 12 }}
          accessibilityLabel={l.title}
        />
      )}
      <Text style={[s.h1, { marginTop: 12 }]}>{l.title}</Text>
      <Text style={{ color: C.primary, fontWeight: '700', fontSize: 18 }}>
        {formatMoney(l.price.amount, l.price.currency)} / {PRICE_UNIT_LABEL[l.price.unit] ?? l.price.unit}
      </Text>
      <Text style={s.muted}>
        {l.location.city} · proposé par {l.owner.name} ·{' '}
        {l.bookingMode === 'INSTANT' ? 'réservation immédiate' : 'sur demande'}
      </Text>
      <Text style={{ marginVertical: 12, color: C.text }}>{l.description}</Text>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      {!signedIn ? (
        <Button title="Se connecter pour réserver" onPress={() => router.push('/connexion')} />
      ) : (
        <>
          <Field
            label="Du (AAAA-MM-JJ)"
            value={from}
            onChangeText={(v) => (setFrom(v), setQuote(null))}
            placeholder="2027-03-10"
          />
          <Field
            label="Au (AAAA-MM-JJ)"
            value={to}
            onChangeText={(v) => (setTo(v), setQuote(null))}
            placeholder="2027-03-12"
          />
          <Button
            title="Voir le prix"
            onPress={() => void getQuote()}
            disabled={!online || !DAY.test(from) || (to !== '' && !DAY.test(to))}
          />
          {quote && (
            <>
              <Text style={{ fontSize: 18, fontWeight: '700', color: C.text }}>
                Total : {formatMoney(quote.totals.total, quote.totals.currency)}
              </Text>
              <Button
                title={l.bookingMode === 'INSTANT' ? 'Réserver' : 'Envoyer la demande'}
                onPress={() => void book()}
              />
            </>
          )}
          <Field
            label="Une question au propriétaire ?"
            value={question}
            onChangeText={setQuestion}
            multiline
          />
          <Button
            variant="secondary"
            title="Envoyer"
            onPress={() => void ask()}
            disabled={question.trim().length < 2}
          />
        </>
      )}
    </ScrollView>
  );
}
