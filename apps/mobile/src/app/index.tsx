import { Link, useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { FlatList, Image, Pressable, Text, View } from 'react-native';
import { formatMoney, PRICE_UNIT_LABEL, unwrap } from '@fasorent/api-client';
import { cached } from '@/lib/cache';
import { errorMessage, useSession } from '@/lib/session';
import type { ListingSummary } from '@/lib/types';
import { Button, C, Field, Loading, Notice, s } from '@/lib/ui';

export default function Search() {
  const { client, signedIn, online, pending } = useSession();
  const router = useRouter();
  const [q, setQ] = useState('');
  const [items, setItems] = useState<ListingSummary[] | null>(null);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = useCallback(
    async (text: string) => {
      setError(null);
      try {
        const r = await cached(
          `search:${text}`,
          async () =>
            (
              (await unwrap(
                client.GET('/api/v1/search', { params: { query: text ? { q: text } : {} } }),
              )) as unknown as { items: ListingSummary[] }
            ).items,
        );
        setItems(r.data);
        setStale(r.stale);
      } catch (e) {
        setError(errorMessage(e));
      }
    },
    [client],
  );
  useEffect(() => {
    void search('');
  }, [search]);

  return (
    <View style={s.screen}>
      {!online && (
        <Notice>
          Hors ligne : résultats enregistrés{pending ? ` · ${pending} envoi(s) en attente` : ''}.
        </Notice>
      )}
      <Field
        label="Que cherchez-vous ?"
        placeholder="chapiteau, chaises, groupe…"
        value={q}
        onChangeText={setQ}
        returnKeyType="search"
        onSubmitEditing={() => void search(q)}
      />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Button title="Rechercher" onPress={() => void search(q)} />
        </View>
        <View style={{ flex: 1 }}>
          <Button
            variant="secondary"
            title={signedIn ? 'Réservations' : 'Se connecter'}
            onPress={() => router.push(signedIn ? '/reservations' : '/connexion')}
          />
        </View>
      </View>
      {stale && <Notice>Résultats enregistrés lors de votre dernière connexion.</Notice>}
      {error && <Notice kind="error">{error}</Notice>}
      {!items && !error ? (
        <Loading />
      ) : (
        <FlatList
          data={items ?? []}
          keyExtractor={(l) => l.id}
          ListEmptyComponent={<Text style={s.muted}>Aucune annonce.</Text>}
          renderItem={({ item }) => (
            <Link href={{ pathname: '/annonces/[id]', params: { id: item.id } }} asChild>
              <Pressable accessibilityRole="link" style={[s.card, { flexDirection: 'row', gap: 12 }]}>
                {item.cover ? (
                  <Image
                    source={{ uri: item.cover.variants?.w400 ?? item.cover.url }}
                    style={{ width: 88, height: 66, borderRadius: 8 }}
                    accessibilityIgnoresInvertColors
                  />
                ) : (
                  <View style={{ width: 88, height: 66, borderRadius: 8, backgroundColor: C.bg }} />
                )}
                <View style={{ flex: 1 }}>
                  <Text style={{ fontWeight: '700', color: C.text }}>{item.title}</Text>
                  <Text style={s.muted}>
                    {item.location.city}
                    {item.sponsored ? ' · Sponsorisé' : ''}
                  </Text>
                  <Text style={{ color: C.primary, fontWeight: '700' }}>
                    {formatMoney(item.price.amount, item.price.currency)} /{' '}
                    {PRICE_UNIT_LABEL[item.price.unit] ?? item.price.unit}
                  </Text>
                </View>
              </Pressable>
            </Link>
          )}
        />
      )}
    </View>
  );
}
