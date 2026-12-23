'use client';

import { useState, type FormEvent } from 'react';
import { unwrap } from '@fasorent/api-client';
import { Alert, Button, Field, SelectField } from '@fasorent/ui';
import { JustifiedAction } from '@/components/Justify';
import { useAct } from '@/lib/act';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';

interface Country {
  code: string;
  name: string;
  currencyCode: string;
  timezone: string;
  phonePrefix: string;
  defaultLocale: string;
  isActive: boolean;
  currency: { code: string; symbol: string; minorUnit: number };
}

export default function Countries() {
  const { client } = useSession();
  const { data, error, reload } = useApi(
    async () => (await unwrap(client.GET('/api/v1/admin/countries'))) as unknown as Country[],
    [client],
  );
  const { msg, act } = useAct(reload);
  const [cur, setCur] = useState({ code: '', symbol: '', minorUnit: '0', why: '' });
  const [ctry, setCtry] = useState({
    code: '',
    name: '',
    currencyCode: 'XOF',
    timezone: '',
    phonePrefix: '',
    defaultLocale: 'fr',
    why: '',
  });
  const currencies = [...new Map((data ?? []).map((c) => [c.currency.code, c.currency])).values()];

  function addCurrency(e: FormEvent) {
    e.preventDefault();
    void act(`Devise ${cur.code} ajoutée.`, async () => {
      await unwrap(
        client.POST('/api/v1/admin/currencies', {
          body: {
            code: cur.code.toUpperCase(),
            symbol: cur.symbol,
            minorUnit: Number(cur.minorUnit),
            justification: cur.why.trim(),
          },
        }),
      );
      setCtry((c) => ({ ...c, currencyCode: cur.code.toUpperCase() }));
      setCur({ code: '', symbol: '', minorUnit: '0', why: '' });
    });
  }

  function addCountry(e: FormEvent) {
    e.preventDefault();
    const { why, ...body } = ctry;
    void act(`Pays ${ctry.name} ajouté, inactif jusqu’à son ouverture.`, async () => {
      await unwrap(
        client.POST('/api/v1/admin/countries', {
          body: { ...body, code: body.code.toUpperCase(), justification: why.trim() },
        }),
      );
      setCtry({
        code: '',
        name: '',
        currencyCode: 'XOF',
        timezone: '',
        phonePrefix: '',
        defaultLocale: 'fr',
        why: '',
      });
    });
  }

  return (
    <>
      <h1>Pays et devises</h1>
      <p className="fr-muted">
        Ajouter un pays ou une devise ne modifie aucun montant existant : chaque montant garde sa devise. Un
        pays ajouté reste fermé tant qu’il n’est pas activé.
      </p>
      {(error || msg) && <Alert kind={msg?.kind ?? 'error'}>{msg?.text ?? error}</Alert>}
      {data && (
        <div className="fr-table-wrap">
          <table className="fr-table" data-testid="countries">
            <thead>
              <tr>
                <th>Pays</th>
                <th>Devise</th>
                <th>Indicatif</th>
                <th>Fuseau</th>
                <th>État</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.map((c) => (
                <tr key={c.code}>
                  <td>
                    {c.name} ({c.code})
                  </td>
                  <td>
                    {c.currency.code} · {c.currency.symbol}
                  </td>
                  <td>{c.phonePrefix}</td>
                  <td>{c.timezone}</td>
                  <td>{c.isActive ? 'ouvert' : 'fermé'}</td>
                  <td>
                    <JustifiedAction
                      label={c.isActive ? 'Fermer' : 'Ouvrir'}
                      variant={c.isActive ? 'danger' : 'secondary'}
                      onConfirm={(reason) =>
                        act(c.isActive ? `${c.name} fermé.` : `${c.name} ouvert.`, () =>
                          unwrap(
                            client.PATCH('/api/v1/admin/countries/{code}', {
                              params: { path: { code: c.code } },
                              body: { isActive: !c.isActive, justification: reason },
                            }),
                          ),
                        )
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div style={{ display: 'grid', gap: 24, gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
        <form onSubmit={addCountry}>
          <h2>Nouveau pays</h2>
          <Field
            label="Code ISO (2 lettres)"
            name="countryCode"
            maxLength={2}
            value={ctry.code}
            onChange={(e) => setCtry({ ...ctry, code: e.target.value })}
          />
          <Field
            label="Nom"
            name="countryName"
            value={ctry.name}
            onChange={(e) => setCtry({ ...ctry, name: e.target.value })}
          />
          <SelectField
            label="Devise"
            name="countryCurrency"
            value={ctry.currencyCode}
            onChange={(e) => setCtry({ ...ctry, currencyCode: e.target.value })}
          >
            {currencies.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code}
              </option>
            ))}
            {!currencies.some((c) => c.code === ctry.currencyCode) && (
              <option value={ctry.currencyCode}>{ctry.currencyCode}</option>
            )}
          </SelectField>
          <Field
            label="Fuseau horaire"
            name="countryTz"
            placeholder="Africa/Abidjan"
            value={ctry.timezone}
            onChange={(e) => setCtry({ ...ctry, timezone: e.target.value })}
          />
          <Field
            label="Indicatif téléphonique"
            name="countryPrefix"
            placeholder="+225"
            value={ctry.phonePrefix}
            onChange={(e) => setCtry({ ...ctry, phonePrefix: e.target.value })}
          />
          <SelectField
            label="Langue par défaut"
            name="countryLocale"
            value={ctry.defaultLocale}
            onChange={(e) => setCtry({ ...ctry, defaultLocale: e.target.value })}
          >
            <option value="fr">Français</option>
            <option value="en">Anglais</option>
          </SelectField>
          <Field
            label="Justification"
            name="countryWhy"
            value={ctry.why}
            onChange={(e) => setCtry({ ...ctry, why: e.target.value })}
          />
          <Button
            type="submit"
            disabled={ctry.code.length !== 2 || !ctry.name.trim() || ctry.why.trim().length < 10}
          >
            Ajouter le pays
          </Button>
        </form>
        <form onSubmit={addCurrency}>
          <h2>Nouvelle devise</h2>
          <Field
            label="Code ISO (3 lettres)"
            name="currencyCode"
            maxLength={3}
            value={cur.code}
            onChange={(e) => setCur({ ...cur, code: e.target.value })}
          />
          <Field
            label="Symbole"
            name="currencySymbol"
            value={cur.symbol}
            onChange={(e) => setCur({ ...cur, symbol: e.target.value })}
          />
          <Field
            label="Décimales"
            name="currencyMinor"
            type="number"
            min={0}
            max={3}
            value={cur.minorUnit}
            onChange={(e) => setCur({ ...cur, minorUnit: e.target.value })}
            hint="0 pour le franc CFA, 2 pour le cédi ou le naira"
          />
          <Field
            label="Justification"
            name="currencyWhy"
            value={cur.why}
            onChange={(e) => setCur({ ...cur, why: e.target.value })}
          />
          <Button
            type="submit"
            disabled={cur.code.length !== 3 || !cur.symbol.trim() || cur.why.trim().length < 10}
          >
            Ajouter la devise
          </Button>
        </form>
      </div>
    </>
  );
}
