'use client';

import { useParams } from 'next/navigation';
import { useState, type ChangeEvent } from 'react';
import { formatMoney, unwrap } from '@fasorent/api-client';
import { Alert, Stat } from '@fasorent/ui';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';

interface OrgStats {
  organization: { id: string; name: string };
  netEarnings: number;
  paidOut: number;
  bookings: Record<string, number>;
  listings: Record<string, number>;
}

interface ImportResult {
  total: number;
  created: number;
  failed: number;
  errors: { line: number; errors: string[] }[];
}

/** Espace professionnel (§9.1) : indicateurs, import et export CSV, rapport PDF. */
export default function ProSpace() {
  const { orgId } = useParams<{ orgId: string }>();
  const { client } = useSession();
  const [result, setResult] = useState<ImportResult | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const { data, error } = useApi(
    async () =>
      (await unwrap(
        client.GET('/api/v1/organizations/{id}/stats', { params: { path: { id: orgId }, query: {} } }),
      )) as unknown as OrgStats,
    [client, orgId],
  );

  async function download(path: string, name: string) {
    const r = await client.GET(path as '/api/v1/exports/listings.csv', {
      params: { query: { organizationId: orgId } } as never,
      parseAs: 'blob',
    });
    if (!r.data) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(r.data as Blob);
    a.download = name;
    a.click();
  }

  async function onFile(e: ChangeEvent<HTMLInputElement>, dryRun: boolean) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    // Le contrat décrit un corps texte/csv : envoi direct du fichier, jeton ajouté par le client.
    const r = await client.POST('/api/v1/listings/import', {
      params: { query: { organizationId: orgId, dryRun: String(dryRun) } },
      body: (await file.text()) as never,
      bodySerializer: (b: unknown) => b as string,
      headers: { 'Content-Type': 'text/csv' },
    });
    const err = (r as { error?: { error?: { message?: string } } }).error;
    if (err) setImportError(err.error?.message ?? 'Import refusé');
    else setResult(r.data as unknown as ImportResult);
    e.target.value = '';
  }

  if (error) return <Alert kind="error">{error}</Alert>;
  if (!data) return <p className="fr-muted">Chargement…</p>;
  return (
    <>
      <h1>{data.organization.name}</h1>
      <div className="fr-stats">
        <Stat label="Revenus nets (30 jours)" value={formatMoney(data.netEarnings)} />
        <Stat label="Versé" value={formatMoney(data.paidOut)} />
        <Stat label="Annonces publiées" value={data.listings.PUBLISHED ?? 0} />
        <Stat label="Réservations" value={Object.values(data.bookings).reduce((a, b) => a + b, 0)} />
      </div>
      <h2>Annonces en masse</h2>
      <p className="fr-muted">
        Colonnes : titre ; description ; categorie ; prix ; unite ; ville ; quantite ; agence ;
        attr:&lt;clé&gt;. Les annonces sont créées en brouillon.
      </p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <label className="fr-btn fr-btn--secondary">
          Vérifier un fichier
          <input type="file" accept=".csv,text/csv" hidden onChange={(e) => void onFile(e, true)} />
        </label>
        <label className="fr-btn">
          Importer
          <input type="file" accept=".csv,text/csv" hidden onChange={(e) => void onFile(e, false)} />
        </label>
        <button
          type="button"
          className="fr-btn fr-btn--secondary"
          onClick={() => void download('/api/v1/exports/listings.csv', 'annonces.csv')}
        >
          Exporter en CSV
        </button>
        <button
          type="button"
          className="fr-btn fr-btn--secondary"
          onClick={() => void download(`/api/v1/organizations/${orgId}/reports/activity.pdf`, 'rapport.pdf')}
        >
          Rapport PDF
        </button>
      </div>
      {importError && <Alert kind="error">{importError}</Alert>}
      {result && (
        <Alert kind={result.failed ? 'info' : 'ok'}>
          {result.created} créée(s) sur {result.total}, {result.failed} en erreur.
          {result.errors.length > 0 && (
            <ul>
              {result.errors.map((e) => (
                <li key={e.line}>
                  Ligne {e.line} : {e.errors.join(' ; ')}
                </li>
              ))}
            </ul>
          )}
        </Alert>
      )}
    </>
  );
}
