'use client';

import { useState, type FormEvent } from 'react';
import { formatDate, formatMoney, unwrap } from '@fasorent/api-client';
import { Alert, Button, Field, SelectField } from '@fasorent/ui';
import { useAct } from '@/lib/act';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';

interface Rule {
  id: string;
  categoryId: string | null;
  ownerType: string;
  payer: 'RENTER' | 'OWNER';
  rateBps: number | null;
  fixedAmount: number | string | null;
  minAmount: number | string | null;
  maxAmount: number | string | null;
  currency: string;
  priority: number;
  effectiveFrom: string;
  effectiveTo: string | null;
}
interface Category {
  id: string;
  name: string;
  children?: Category[];
}

const PAYER = { OWNER: 'Commission (propriétaire)', RENTER: 'Frais de service (locataire)' };
const OWNER = { ANY: 'Tous', INDIVIDUAL: 'Particuliers', PROFESSIONAL: 'Professionnels' } as Record<
  string,
  string
>;

function flat(cats: Category[], depth = 0): { id: string; label: string }[] {
  return cats.flatMap((c) => [
    { id: c.id, label: `${'— '.repeat(depth)}${c.name}` },
    ...flat(c.children ?? [], depth + 1),
  ]);
}

export default function Commissions() {
  const { client } = useSession();
  const { data, error, reload } = useApi(async () => {
    const [rules, cats] = await Promise.all([
      unwrap(client.GET('/api/v1/admin/finance/commission-rules')),
      unwrap(client.GET('/api/v1/categories')),
    ]);
    return { rules: rules as unknown as Rule[], cats: flat(cats as unknown as Category[]) };
  }, [client]);
  const { msg, act } = useAct(reload);
  const [form, setForm] = useState({
    payer: 'OWNER',
    categoryId: '',
    ownerType: 'ANY',
    rate: '',
    min: '',
    max: '',
    why: '',
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm({ ...form, [k]: e.target.value });
  const now = Date.now();
  const active = (r: Rule) =>
    new Date(r.effectiveFrom).getTime() <= now && (!r.effectiveTo || new Date(r.effectiveTo).getTime() > now);
  const catName = (id: string | null) =>
    id ? (data?.cats.find((c) => c.id === id)?.label.replace(/^(— )+/, '') ?? id) : 'Toutes';

  function submit(e: FormEvent) {
    e.preventDefault();
    const current = data?.rules.find(
      (r) =>
        active(r) &&
        r.payer === form.payer &&
        (r.categoryId ?? '') === form.categoryId &&
        r.ownerType === form.ownerType,
    );
    void act('Nouvelle règle en vigueur ; l’ancienne est close et conservée.', () =>
      unwrap(
        client.POST('/api/v1/admin/finance/commission-rules', {
          body: {
            countryCode: 'BF',
            payer: form.payer as 'OWNER',
            ownerType: form.ownerType as 'ANY',
            ...(form.categoryId ? { categoryId: form.categoryId } : {}),
            rateBps: Math.round(Number(form.rate.replace(',', '.')) * 100),
            ...(form.min ? { minAmount: Number(form.min) } : {}),
            ...(form.max ? { maxAmount: Number(form.max) } : {}),
            ...(current ? { supersedesId: current.id } : {}),
            justification: form.why.trim(),
          },
        }),
      ),
    );
  }

  return (
    <>
      <h1>Commissions et frais de service</h1>
      <p className="fr-muted">
        Une règle n’est jamais modifiée : la nouvelle version clôt l’ancienne. Les réservations déjà
        confirmées gardent le taux figé à leur création.
      </p>
      {(error || msg) && <Alert kind={msg?.kind ?? 'error'}>{msg?.text ?? error}</Alert>}
      {data && (
        <div className="fr-table-wrap">
          <table className="fr-table" data-testid="rules">
            <thead>
              <tr>
                <th>Type</th>
                <th>Catégorie</th>
                <th>Propriétaires</th>
                <th>Taux</th>
                <th>Plancher / plafond</th>
                <th>Période</th>
              </tr>
            </thead>
            <tbody>
              {data.rules.map((r) => (
                <tr key={r.id} style={active(r) ? undefined : { opacity: 0.55 }}>
                  <td>{PAYER[r.payer]}</td>
                  <td>{catName(r.categoryId)}</td>
                  <td>{OWNER[r.ownerType] ?? r.ownerType}</td>
                  <td>
                    {r.rateBps !== null ? `${(r.rateBps / 100).toLocaleString('fr-FR')} %` : ''}
                    {r.fixedAmount !== null ? ` ${formatMoney(Number(r.fixedAmount), r.currency)}` : ''}
                  </td>
                  <td>
                    {r.minAmount !== null ? formatMoney(Number(r.minAmount), r.currency) : '—'} /{' '}
                    {r.maxAmount !== null ? formatMoney(Number(r.maxAmount), r.currency) : '—'}
                  </td>
                  <td>
                    {formatDate(r.effectiveFrom)} → {r.effectiveTo ? formatDate(r.effectiveTo) : 'en vigueur'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <h2>Nouvelle version</h2>
      <form onSubmit={submit} style={{ maxWidth: 520 }}>
        <SelectField label="Type" name="payer" value={form.payer} onChange={set('payer')}>
          <option value="OWNER">{PAYER.OWNER}</option>
          <option value="RENTER">{PAYER.RENTER}</option>
        </SelectField>
        <SelectField label="Catégorie" name="categoryId" value={form.categoryId} onChange={set('categoryId')}>
          <option value="">Toutes (règle par défaut)</option>
          {data?.cats.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Propriétaires concernés"
          name="ownerType"
          value={form.ownerType}
          onChange={set('ownerType')}
        >
          {Object.entries(OWNER).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </SelectField>
        <Field
          label="Taux (%)"
          name="rate"
          inputMode="decimal"
          required
          value={form.rate}
          onChange={set('rate')}
        />
        <Field
          label="Plancher (F CFA, facultatif)"
          name="min"
          type="number"
          min={0}
          value={form.min}
          onChange={set('min')}
        />
        <Field
          label="Plafond (F CFA, facultatif)"
          name="max"
          type="number"
          min={0}
          value={form.max}
          onChange={set('max')}
        />
        <Field
          label="Justification (décision, date)"
          name="why"
          required
          minLength={10}
          value={form.why}
          onChange={set('why')}
        />
        <Button type="submit" disabled={!form.rate || form.why.trim().length < 10}>
          Appliquer
        </Button>
      </form>
    </>
  );
}
