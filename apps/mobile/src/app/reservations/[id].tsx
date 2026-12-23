import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, Text } from 'react-native';
import { formatDate, formatMoney, idempotencyKey, unwrap } from '@fasorent/api-client';
import { cached } from '@/lib/cache';
import { errorMessage, useSession } from '@/lib/session';
import type { Booking } from '@/lib/types';
import { Button, C, Field, Loading, Notice, s } from '@/lib/ui';
import { STATUS } from './index';

interface View extends Booking {
  viewerRole: 'renter' | 'owner';
  conversationId?: string | null;
}

export default function BookingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { client, online, sendOrQueue } = useSession();
  const [b, setB] = useState<View | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error' | 'info'; text: string } | null>(null);
  const [text, setText] = useState('');
  const payKey = useRef(idempotencyKey());

  const load = useCallback(async () => {
    try {
      setB(
        (
          await cached(
            `booking:${id}`,
            async () =>
              (await unwrap(
                client.GET('/api/v1/bookings/{id}', { params: { path: { id } } }),
              )) as unknown as View,
          )
        ).data,
      );
    } catch (e) {
      setMsg({ kind: 'error', text: errorMessage(e) });
    }
  }, [client, id]);
  useEffect(() => {
    void load();
  }, [load]);

  async function pay() {
    try {
      const p = (await unwrap(
        client.POST('/api/v1/bookings/{id}/payments', {
          params: { path: { id }, header: { 'idempotency-key': payKey.current } } as never,
          body: { purpose: 'BOOKING' },
        }),
      )) as unknown as { instructions?: { type: string; value: string } };
      setMsg({
        kind: 'info',
        text:
          p.instructions?.type === 'ussd'
            ? `Composez ${p.instructions.value} et validez avec votre code Mobile Money.`
            : 'Paiement lancé : suivez les instructions de votre opérateur.',
      });
    } catch (e) {
      setMsg({ kind: 'error', text: errorMessage(e) });
    }
  }

  async function send() {
    if (!b?.conversationId) return;
    const r = await sendOrQueue({
      method: 'POST',
      path: `/api/v1/conversations/${b.conversationId}/messages`,
      body: { body: text },
    });
    setText('');
    setMsg({
      kind: r === 'sent' ? 'ok' : 'info',
      text: r === 'sent' ? 'Message envoyé.' : 'Hors ligne : message gardé, envoi au retour du réseau.',
    });
  }

  if (!b) return msg ? <Notice kind="error">{msg.text}</Notice> : <Loading />;
  return (
    <ScrollView style={s.screen} keyboardShouldPersistTaps="handled">
      <Text style={s.h1}>Réservation {b.reference}</Text>
      <Text style={{ color: C.text }}>
        {formatDate(b.startsAt)} → {formatDate(b.endsAt)}
      </Text>
      <Text style={{ fontWeight: '700', color: C.text }}>{STATUS[b.status] ?? b.status}</Text>
      <Text style={{ color: C.primary, fontWeight: '700', fontSize: 18 }}>
        {formatMoney(b.totalAmount, b.currency)}
      </Text>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      {b.status === 'AWAITING_PAYMENT' && b.viewerRole === 'renter' && (
        <Button
          title={`Payer ${formatMoney(b.totalAmount, b.currency)}`}
          onPress={() => void pay()}
          disabled={!online}
        />
      )}
      {b.conversationId && (
        <>
          <Field label="Message" value={text} onChangeText={setText} multiline />
          <Button
            variant="secondary"
            title="Envoyer"
            onPress={() => void send()}
            disabled={text.trim().length < 1}
          />
        </>
      )}
    </ScrollView>
  );
}
