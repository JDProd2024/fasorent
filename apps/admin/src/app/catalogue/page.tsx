'use client';

import { useState, type FormEvent } from 'react';
import { unwrap } from '@fasorent/api-client';
import { Alert, Button, Field, SelectField } from '@fasorent/ui';
import { JustifiedAction } from '@/components/Justify';
import { useAct } from '@/lib/act';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';

interface Tr {
  locale: string;
  name: string;
  description?: string | null;
}
interface Cat {
  id: string;
  slug: string;
  parentId: string | null;
  position: number;
  isActive: boolean;
  regulationLevel: string;
  effectiveRegulation: string;
  effectiveActive: boolean;
  categoryTranslations: Tr[];
}
interface Option {
  id: string;
  value: string;
  labels: Record<string, string>;
  isActive: boolean;
}
interface Attr {
  id: string;
  key: string;
  type: string;
  labels: Record<string, string>;
  unit: string | null;
  isRequired: boolean;
  isFilterable: boolean;
  isSensitive: boolean;
  isActive: boolean;
  attributeOptions: Option[];
}
interface CatDetail extends Cat {
  defaultBookingMode: string;
  holdMinutes: number;
  acceptHours: number;
  paymentHours: number;
  allowDirectPayment: boolean;
  categoryAttributes: Attr[];
}

const REG: Record<string, string> = {
  NONE: 'Libre',
  REINFORCED: 'Réglementée (vérification renforcée)',
  FORBIDDEN: 'Interdite',
};
const TYPES: Record<string, string> = {
  TEXT: 'Texte court',
  LONG_TEXT: 'Texte long',
  INTEGER: 'Nombre entier',
  DECIMAL: 'Nombre décimal',
  BOOLEAN: 'Oui / non',
  SELECT: 'Liste (un choix)',
  MULTI_SELECT: 'Liste (plusieurs choix)',
  DATE: 'Date',
  DATE_RANGE: 'Période',
  PHOTO: 'Photo',
};
const name = (c: { categoryTranslations: Tr[]; slug: string }, locale = 'fr') =>
  c.categoryTranslations.find((t) => t.locale === locale)?.name ?? c.slug;

/** Clé technique à partir d'un libellé : « Nombre de places » → nombre_de_places. */
const toKey = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(\d)/, 'a_$1')
    .slice(0, 40);
const toSlug = (s: string) => toKey(s).replace(/_/g, '-');

export default function Catalogue() {
  const { client } = useSession();
  const [selected, setSelected] = useState<string | null>(null);
  const tree = useApi(
    async () => (await unwrap(client.GET('/api/v1/admin/categories'))) as unknown as Cat[],
    [client],
  );
  const detail = useApi(
    async () =>
      selected
        ? ((await unwrap(
            client.GET('/api/v1/admin/categories/{id}', { params: { path: { id: selected } } }),
          )) as unknown as CatDetail)
        : null,
    [client, selected],
  );
  const reload = async () => {
    await Promise.all([tree.reload(), detail.reload()]);
  };
  const { msg, act } = useAct(reload);

  const cats = tree.data ?? [];
  const children = (pid: string | null) =>
    cats
      .filter((c) => c.parentId === pid)
      .sort((a, b) => a.position - b.position || a.slug.localeCompare(b.slug));
  const rows: { c: Cat; depth: number }[] = [];
  const walk = (pid: string | null, depth: number) =>
    children(pid).forEach((c) => {
      rows.push({ c, depth });
      walk(c.id, depth + 1);
    });
  walk(null, 0);

  const [newCat, setNewCat] = useState({ name: '', parentId: '' });
  function createCategory(e: FormEvent) {
    e.preventDefault();
    void act('Catégorie créée, visible aussitôt.', async () => {
      const c = (await unwrap(
        client.POST('/api/v1/admin/categories', {
          body: {
            slug: toSlug(newCat.name),
            ...(newCat.parentId ? { parentId: newCat.parentId } : {}),
            translations: [{ locale: 'fr', name: newCat.name.trim() }],
          },
        }),
      )) as unknown as { id: string };
      setNewCat({ name: '', parentId: '' });
      setSelected(c.id);
    });
  }

  return (
    <>
      <h1>Catalogue</h1>
      <p className="fr-muted">
        Une catégorie créée ou modifiée ici est visible aussitôt sur le site et l’application, sans
        redéploiement. Désactiver une catégorie masque aussi ses sous-catégories.
      </p>
      {(tree.error || msg) && <Alert kind={msg?.kind ?? 'error'}>{msg?.text ?? tree.error}</Alert>}
      <div style={{ display: 'grid', gap: 24, gridTemplateColumns: 'minmax(260px, 1fr) 2fr' }}>
        <section>
          <ul style={{ listStyle: 'none', padding: 0 }} data-testid="category-tree">
            {rows.map(({ c, depth }) => (
              <li key={c.id} style={{ paddingLeft: depth * 16, opacity: c.effectiveActive ? 1 : 0.5 }}>
                <button
                  type="button"
                  className="fr-link"
                  style={{
                    background: 'none',
                    border: 0,
                    padding: '2px 0',
                    cursor: 'pointer',
                    fontWeight: selected === c.id ? 700 : 400,
                  }}
                  onClick={() => setSelected(c.id)}
                >
                  {name(c)}
                </button>
                {c.effectiveRegulation !== 'NONE' && (
                  <small className="fr-muted"> · {REG[c.effectiveRegulation]}</small>
                )}
                {!c.effectiveActive && <small className="fr-muted"> · inactive</small>}
              </li>
            ))}
          </ul>
          <h2>Nouvelle catégorie</h2>
          <form onSubmit={createCategory}>
            <Field
              label="Nom (français)"
              name="newName"
              value={newCat.name}
              onChange={(e) => setNewCat({ ...newCat, name: e.target.value })}
              hint={newCat.name ? `Adresse : /${toSlug(newCat.name)}` : undefined}
            />
            <SelectField
              label="Parent"
              name="newParent"
              value={newCat.parentId}
              onChange={(e) => setNewCat({ ...newCat, parentId: e.target.value })}
            >
              <option value="">Aucun (famille principale)</option>
              {rows.map(({ c, depth }) => (
                <option key={c.id} value={c.id}>
                  {'— '.repeat(depth)}
                  {name(c)}
                </option>
              ))}
            </SelectField>
            <Button type="submit" disabled={newCat.name.trim().length < 2}>
              Créer
            </Button>
          </form>
        </section>
        <section>
          {!selected && <p className="fr-muted">Choisissez une catégorie.</p>}
          {detail.data && <CategoryPanel key={detail.data.id} c={detail.data} act={act} />}
        </section>
      </div>
    </>
  );
}

function CategoryPanel({
  c,
  act,
}: {
  c: CatDetail;
  act: (ok: string, fn: () => Promise<unknown>) => Promise<void>;
}) {
  const { client } = useSession();
  const id = c.id;
  const [s, setS] = useState({
    regulationLevel: c.regulationLevel,
    defaultBookingMode: c.defaultBookingMode,
    holdMinutes: String(c.holdMinutes),
    acceptHours: String(c.acceptHours),
    paymentHours: String(c.paymentHours),
    allowDirectPayment: c.allowDirectPayment,
    position: String(c.position),
    justification: '',
  });
  const [en, setEn] = useState(name(c, 'en') === c.slug ? '' : name(c, 'en'));
  const [attr, setAttr] = useState({
    label: '',
    type: 'TEXT',
    unit: '',
    options: '',
    required: false,
    filterable: true,
  });
  const regChanged = s.regulationLevel !== c.regulationLevel;

  function saveSettings(e: FormEvent) {
    e.preventDefault();
    void act('Réglages enregistrés.', () =>
      unwrap(
        client.PATCH('/api/v1/admin/categories/{id}', {
          params: { path: { id } },
          body: {
            regulationLevel: s.regulationLevel as 'NONE',
            defaultBookingMode: s.defaultBookingMode as 'INSTANT',
            holdMinutes: Number(s.holdMinutes),
            acceptHours: Number(s.acceptHours),
            paymentHours: Number(s.paymentHours),
            allowDirectPayment: s.allowDirectPayment,
            position: Number(s.position),
            ...(s.justification.trim() ? { justification: s.justification.trim() } : {}),
          },
        }),
      ),
    );
  }

  function addAttribute(e: FormEvent) {
    e.preventDefault();
    const opts = attr.options
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean);
    void act('Attribut ajouté ; il s’applique aussi aux sous-catégories.', async () => {
      await unwrap(
        client.POST('/api/v1/admin/categories/{id}/attributes', {
          params: { path: { id } },
          body: {
            key: toKey(attr.label),
            type: attr.type as 'TEXT',
            labels: { fr: attr.label.trim() } as never,
            isRequired: attr.required,
            isFilterable: attr.filterable,
            ...(attr.unit.trim() ? { unit: attr.unit.trim() } : {}),
            ...(opts.length && attr.type.endsWith('SELECT')
              ? {
                  options: opts.map((o, i) => ({ value: toKey(o), labels: { fr: o } as never, position: i })),
                }
              : {}),
          },
        }),
      );
      setAttr({ label: '', type: 'TEXT', unit: '', options: '', required: false, filterable: true });
    });
  }

  const patchAttr = (a: Attr, body: Record<string, boolean>, ok: string) =>
    void act(ok, () =>
      unwrap(client.PATCH('/api/v1/admin/attributes/{id}', { params: { path: { id: a.id } }, body })),
    );

  return (
    <>
      <h2 data-testid="category-title">{name(c)}</h2>
      <p className="fr-muted">
        Adresse /{c.slug} · {c.isActive ? 'active' : 'inactive'}
      </p>
      <JustifiedAction
        label={c.isActive ? 'Désactiver' : 'Réactiver'}
        variant={c.isActive ? 'danger' : 'secondary'}
        onConfirm={(reason) =>
          act(c.isActive ? 'Catégorie désactivée.' : 'Catégorie réactivée.', () =>
            unwrap(
              client.PATCH('/api/v1/admin/categories/{id}', {
                params: { path: { id } },
                body: { isActive: !c.isActive, justification: reason },
              }),
            ),
          )
        }
      />

      <h3>Réglages</h3>
      <form onSubmit={saveSettings} style={{ maxWidth: 520 }}>
        <SelectField
          label="Réglementation"
          name="regulationLevel"
          value={s.regulationLevel}
          onChange={(e) => setS({ ...s, regulationLevel: e.target.value })}
        >
          {Object.entries(REG).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Réservation par défaut"
          name="defaultBookingMode"
          value={s.defaultBookingMode}
          onChange={(e) => setS({ ...s, defaultBookingMode: e.target.value })}
        >
          <option value="INSTANT">Immédiate</option>
          <option value="REQUEST">Sur demande</option>
          <option value="VERIFIED">Locataires vérifiés</option>
        </SelectField>
        <Field
          label="Blocage temporaire (minutes, 5 à 120)"
          name="holdMinutes"
          type="number"
          min={5}
          max={120}
          value={s.holdMinutes}
          onChange={(e) => setS({ ...s, holdMinutes: e.target.value })}
        />
        <Field
          label="Délai d’acceptation (heures, 1 à 168)"
          name="acceptHours"
          type="number"
          min={1}
          max={168}
          value={s.acceptHours}
          onChange={(e) => setS({ ...s, acceptHours: e.target.value })}
        />
        <Field
          label="Délai de paiement (heures, 1 à 72)"
          name="paymentHours"
          type="number"
          min={1}
          max={72}
          value={s.paymentHours}
          onChange={(e) => setS({ ...s, paymentHours: e.target.value })}
        />
        <Field
          label="Ordre d’affichage"
          name="position"
          type="number"
          min={0}
          value={s.position}
          onChange={(e) => setS({ ...s, position: e.target.value })}
        />
        <label style={{ display: 'block', margin: '8px 0' }}>
          <input
            type="checkbox"
            checked={s.allowDirectPayment}
            onChange={(e) => setS({ ...s, allowDirectPayment: e.target.checked })}
          />{' '}
          Paiement direct au propriétaire autorisé
        </label>
        <Field
          label={
            regChanged
              ? 'Justification (obligatoire pour changer la réglementation)'
              : 'Justification (facultative)'
          }
          name="settingsJustification"
          value={s.justification}
          onChange={(e) => setS({ ...s, justification: e.target.value })}
        />
        <Button type="submit" disabled={regChanged && s.justification.trim().length < 10}>
          Enregistrer
        </Button>
      </form>

      <h3>Traduction anglaise</h3>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void act('Traduction enregistrée.', () =>
            unwrap(
              client.PUT('/api/v1/admin/categories/{id}/translations', {
                params: { path: { id } },
                body: { locale: 'en', name: en.trim() },
              }),
            ),
          );
        }}
        style={{ display: 'flex', gap: 8, alignItems: 'end' }}
      >
        <Field label="Nom (anglais)" name="nameEn" value={en} onChange={(e) => setEn(e.target.value)} />
        <Button type="submit" variant="secondary" disabled={en.trim().length < 2}>
          Enregistrer
        </Button>
      </form>

      <h3>Attributs propres à cette catégorie</h3>
      {c.categoryAttributes.length === 0 && (
        <p className="fr-muted">Aucun (les attributs des catégories parentes s’appliquent).</p>
      )}
      {c.categoryAttributes.length > 0 && (
        <div className="fr-table-wrap">
          <table className="fr-table" data-testid="attributes">
            <thead>
              <tr>
                <th>Attribut</th>
                <th>Type</th>
                <th>Obligatoire</th>
                <th>Filtre</th>
                <th>Actif</th>
              </tr>
            </thead>
            <tbody>
              {c.categoryAttributes.map((a) => (
                <tr key={a.id} style={a.isActive ? undefined : { opacity: 0.5 }}>
                  <td>
                    {a.labels.fr ?? a.key}
                    {a.unit && <small className="fr-muted"> ({a.unit})</small>}
                    {a.isSensitive && <small className="fr-muted"> · jamais public</small>}
                    {a.attributeOptions.length > 0 && (
                      <>
                        <br />
                        <small className="fr-muted">
                          {a.attributeOptions.map((o) => o.labels.fr ?? o.value).join(', ')}
                        </small>
                      </>
                    )}
                  </td>
                  <td>{TYPES[a.type] ?? a.type}</td>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`${a.labels.fr ?? a.key} obligatoire`}
                      checked={a.isRequired}
                      onChange={() => patchAttr(a, { isRequired: !a.isRequired }, 'Attribut mis à jour.')}
                    />
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`${a.labels.fr ?? a.key} filtrable`}
                      checked={a.isFilterable}
                      onChange={() => patchAttr(a, { isFilterable: !a.isFilterable }, 'Attribut mis à jour.')}
                    />
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`${a.labels.fr ?? a.key} actif`}
                      checked={a.isActive}
                      onChange={() => patchAttr(a, { isActive: !a.isActive }, 'Attribut mis à jour.')}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <h3>Nouvel attribut</h3>
      <form onSubmit={addAttribute} style={{ maxWidth: 520 }}>
        <Field
          label="Libellé (français)"
          name="attrLabel"
          value={attr.label}
          onChange={(e) => setAttr({ ...attr, label: e.target.value })}
        />
        <SelectField
          label="Type"
          name="attrType"
          value={attr.type}
          onChange={(e) => setAttr({ ...attr, type: e.target.value })}
        >
          {Object.entries(TYPES).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </SelectField>
        {attr.type.endsWith('SELECT') && (
          <Field
            label="Choix, séparés par des virgules"
            name="attrOptions"
            value={attr.options}
            onChange={(e) => setAttr({ ...attr, options: e.target.value })}
          />
        )}
        <Field
          label="Unité (facultative)"
          name="attrUnit"
          value={attr.unit}
          onChange={(e) => setAttr({ ...attr, unit: e.target.value })}
        />
        <label style={{ display: 'block' }}>
          <input
            type="checkbox"
            checked={attr.required}
            onChange={(e) => setAttr({ ...attr, required: e.target.checked })}
          />{' '}
          Obligatoire pour publier
        </label>
        <label style={{ display: 'block', marginBottom: 8 }}>
          <input
            type="checkbox"
            checked={attr.filterable}
            onChange={(e) => setAttr({ ...attr, filterable: e.target.checked })}
          />{' '}
          Proposé comme filtre de recherche
        </label>
        <Button
          type="submit"
          disabled={attr.label.trim().length < 2 || (attr.type.endsWith('SELECT') && !attr.options.trim())}
        >
          Ajouter l’attribut
        </Button>
      </form>
    </>
  );
}
