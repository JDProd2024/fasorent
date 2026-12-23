import { Link, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import { formatDate, formatMoney, unwrap } from '@fasorent/api-client';
import { cached } from '@/lib/cache';
import { errorMessage, useSession } from '@/lib/session';
import type { Booking } from '@/lib/types';
import { Button, C, Loading, Notice, s } from '@/lib/ui';

export const STATUS: Record<string, string> = {
  REQUESTED: 'Demande envoyée',
  AWAITING_PAYMENT: 'Paiement attendu',
  CONFIRMED: 'Confirmée',
  IN_PROGRESS: 'En cours',
  COMPLETED: 'Terminée',
  CANCELLED: 'Annulée',
  REJECTED: 'Refusée',
  EXPIRED: 'Expirée',
  DISPUTED: 'En litige',
};

export default function Bookings() {
  const { client, signedIn, logout } = useSession();
  const router = useRouter();
  const [items, setItems] = useState<Booking[] | null>(null);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!signedIn) return router.replace('/connexion');
    void cached('bookings', async () => {
      const r = (await unwrap(
        client.GET('/api/v1/bookings', { params: { query: { as: 'renter' } } }),
      )) as unknown as { items: Booking[] } | Booking[];
      return Array.isArray(r) ? r : r.items;
    })
      .then((r) => (setItems(r.data), setStale(r.stale)))
      .catch((e: unknown) => setError(errorMessage(e)));
  }, [client, signedIn, router]);

  return (
    <View style={s.screen}>
      {stale && <Notice>Liste enregistrée lors de votre dernière connexion.</Notice>}
      {error && <Notice kind="error">{error}</Notice>}
      {!items && !error ? (
        <Loading />
      ) : (
        <FlatList
          data={items ?? []}
          keyExtractor={(b) => b.id}
          ListEmptyComponent={<Text style={s.muted}>Aucune réservation.</Text>}
          renderItem={({ item }) => (
            <Link href={{ pathname: '/reservations/[id]', params: { id: item.id } }} asChild>
              <Pressable accessibilityRole="link" style={s.card}>
                <Text style={{ fontWeight: '700', color: C.text }}>
                  {item.items?.[0]?.listing?.title ?? item.items?.[0]?.title ?? item.reference}
                </Text>
                <Text style={s.muted}>
                  {formatDate(item.startsAt)} → {formatDate(item.endsAt)} ·{' '}
                  {STATUS[item.status] ?? item.status}
                </Text>
                <Text style={{ color: C.primary, fontWeight: '700' }}>
                  {formatMoney(item.totalAmount, item.currency)}
                </Text>
              </Pressable>
            </Link>
          )}
        />
      )}
      <Button
        variant="secondary"
        title="Se déconnecter"
        onPress={() => void logout().then(() => router.replace('/'))}
      />
    </View>
  );
}
