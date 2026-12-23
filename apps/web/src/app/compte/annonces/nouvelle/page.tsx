'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { unwrap } from '@fasorent/api-client';
import { Alert, Button, Field, SelectField, TextArea } from '@fasorent/ui';
import { errorMessage, useSession } from '@/lib/session';
import { uploadFile } from '@/lib/upload';
import { useApi } from '@/lib/use-api';
import type { Category } from '@/lib/types';

function flatten(cats: Category[], depth = 0): { id: string; label: string }[] {
  return cats.flatMap((c) => [
    { id: c.id, label: `${'— '.repeat(depth)}${c.name}` },
    ...flatten(c.children ?? [], depth + 1),
  ]);
}

/** Création d'un brouillon (§3.4) ; la publication passe par la modération (§3.5). */
export default function NewListing() {
  const { client, me } = useSession();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { data: cats } = useApi(
    async () => flatten((await unwrap(client.GET('/api/v1/categories'))) as unknown as Category[]),
    [client],
  );

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const org = String(f.get('organizationId') || '');
    setBusy(true);
    setError(null);
    try {
      const created = (await unwrap(
        client.POST('/api/v1/listings', {
          body: {
            categoryId: String(f.get('categoryId')),
            title: String(f.get('title')),
            description: String(f.get('description')),
            basePriceAmount: Number(f.get('price')),
            basePriceUnit: String(f.get('unit')) as 'DAY',
            depositAmount: Number(f.get('deposit') || 0),
            quantity: Number(f.get('quantity') || 1),
            city: String(f.get('city')),
            ...(org ? { organizationId: org } : {}),
          },
        }),
      )) as unknown as { id: string };
      const files = (f.getAll('photos') as File[]).filter((x) => x.size > 0);
      if (files.length) {
        const ids: string[] = [];
        for (const file of files) ids.push(await uploadFile(client, file, 'LISTING_PHOTO'));
        await unwrap(
          client.PUT('/api/v1/listings/{id}/media', {
            params: { path: { id: created.id } },
            body: { items: ids.map((mediaId, i) => ({ mediaId, isCover: i === 0 })) },
          }),
        );
      }
      router.push('/compte/annonces');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="fr-panel" style={{ maxWidth: 640 }}>
      <h1>Nouvelle annonce</h1>
      {me && me.organizations.length > 0 && (
        <SelectField label="Publier au nom de" name="organizationId" defaultValue="">
          <option value="">Moi-même</option>
          {me.organizations.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </SelectField>
      )}
      <SelectField label="Catégorie" name="categoryId" required defaultValue="">
        <option value="" disabled>
          Choisir…
        </option>
        {cats?.map((c) => (
          <option key={c.id} value={c.id}>
            {c.label}
          </option>
        ))}
      </SelectField>
      <Field label="Titre" name="title" required minLength={5} maxLength={120} />
      <TextArea label="Description" name="description" required minLength={20} maxLength={5000} />
      <Field label="Prix (F CFA)" name="price" type="number" min={1} required />
      <SelectField label="Par" name="unit" defaultValue="DAY">
        <option value="HOUR">heure</option>
        <option value="DAY">jour</option>
        <option value="WEEK">semaine</option>
        <option value="MONTH">mois</option>
      </SelectField>
      <Field label="Caution (F CFA)" name="deposit" type="number" min={0} defaultValue={0} />
      <Field
        label="Nombre d’unités identiques"
        name="quantity"
        type="number"
        min={1}
        max={500}
        defaultValue={1}
      />
      <Field label="Ville" name="city" required defaultValue={me?.profile?.city ?? 'Ouagadougou'} />
      <Field
        label="Photos"
        name="photos"
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        hint="Une photo au moins pour publier ; la première sert de couverture. 10 Mo par photo, 20 au plus."
      />
      {error && <Alert kind="error">{error}</Alert>}
      <Button type="submit" disabled={busy}>
        Enregistrer le brouillon
      </Button>
    </form>
  );
}
