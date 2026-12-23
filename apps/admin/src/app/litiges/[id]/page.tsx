'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { formatDate, formatMoney, unwrap } from '@fasorent/api-client';
import { Alert, Button, Field, SelectField, STATUS_LABEL, TextArea } from '@fasorent/ui';
import { JustifiedAction } from '@/components/Justify';
import { useAct } from '@/lib/act';
import { useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';

interface DisputeView {
  id: string;
  type: string;
  description: string;
  status: string;
  openedById: string;
  assignedAgentId: string | null;
  outcome: string | null;
  decisionText: string | null;
  decidedAt: string | null;
  createdAt: string;
  booking: {
    reference: string;
    renterUserId: string;
    ownerUserId: string;
    status: string;
    currency: string;
    totalAmount: number | string;
    depositAmount: number | string;
  };
  evidence: {
    id: string;
    submittedById: string;
    description: string | null;
    sha256: string | null;
    createdAt: string;
    url: string | null;
  }[];
  messages: { id: string; authorUserId: string; body: string; internal: boolean; createdAt: string }[];
}

const OUTCOMES: Record<string, string> = {
  IN_FAVOR_OF_RENTER: 'En faveur du locataire',
  IN_FAVOR_OF_OWNER: 'En faveur du propriétaire',
  SPLIT: 'Partagé',
  NO_ACTION: 'Sans suite',
};
const CLOSED = ['DECIDED', 'CLOSED'];

export default function DisputeDetail() {
  const { id } = useParams<{ id: string }>();
  const { client, me } = useSession();
  const {
    data: d,
    error,
    reload,
  } = useApi(
    async () =>
      (await unwrap(
        client.GET('/api/v1/disputes/{id}', { params: { path: { id } } }),
      )) as unknown as DisputeView,
    [client, id],
  );
  const { msg, act } = useAct(reload);
  const [note, setNote] = useState('');
  const [outcome, setOutcome] = useState('IN_FAVOR_OF_RENTER');
  const [text, setText] = useState('');
  const [refund, setRefund] = useState('');
  const [retain, setRetain] = useState('');

  if (!d) return error ? <Alert kind="error">{error}</Alert> : <p className="fr-muted">Chargement…</p>;
  const party = (uid: string) =>
    uid === d.booking.renterUserId
      ? 'Locataire'
      : uid === d.booking.ownerUserId
        ? 'Propriétaire'
        : uid === me?.id
          ? 'Moi'
          : 'Agent';
  const cur = d.booking.currency;
  const total = Number(d.booking.totalAmount);
  const deposit = Number(d.booking.depositAmount);
  const open = !CLOSED.includes(d.status);
  const mine = d.assignedAgentId === me?.id;

  function sendNote(e: FormEvent, internal: boolean) {
    e.preventDefault();
    void act(internal ? 'Note interne ajoutée.' : 'Message envoyé aux parties.', async () => {
      await unwrap(
        client.POST('/api/v1/disputes/{id}/messages', {
          params: { path: { id } },
          body: { body: note, internal },
        }),
      );
      setNote('');
    });
  }

  function decide(e: FormEvent) {
    e.preventDefault();
    void act('Décision enregistrée et notifiée aux deux parties.', () =>
      unwrap(
        client.POST('/api/v1/admin/disputes/{id}/decide', {
          params: { path: { id } },
          body: {
            outcome: outcome as 'IN_FAVOR_OF_RENTER',
            decisionText: text.trim(),
            ...(refund ? { refundAmount: Number(refund) } : {}),
            ...(retain ? { depositRetainAmount: Number(retain) } : {}),
          },
        }),
      ),
    );
  }

  return (
    <>
      <p>
        <Link href="/litiges" className="fr-link">
          ← Litiges
        </Link>
      </p>
      <h1>Litige · réservation {d.booking.reference}</h1>
      {(error || msg) && <Alert kind={msg?.kind ?? 'error'}>{msg?.text ?? error}</Alert>}
      <dl className="fr-dl">
        <dt>Statut</dt>
        <dd data-testid="dispute-status">{STATUS_LABEL[d.status] ?? d.status}</dd>
        <dt>Type</dt>
        <dd>{d.type}</dd>
        <dt>Ouvert le</dt>
        <dd>
          {formatDate(d.createdAt, { time: true })} par {party(d.openedById).toLowerCase()}
        </dd>
        <dt>Montants</dt>
        <dd>
          location {formatMoney(total, cur)} · caution {formatMoney(deposit, cur)}
        </dd>
        <dt>Agent</dt>
        <dd>{mine ? 'moi' : d.assignedAgentId ? 'un autre agent' : 'aucun'}</dd>
      </dl>
      <h2>Exposé</h2>
      <p style={{ whiteSpace: 'pre-wrap' }}>{d.description}</p>

      <h2>Preuves ({d.evidence.length})</h2>
      {d.evidence.length === 0 && <p className="fr-muted">Aucune preuve versée.</p>}
      <ul>
        {d.evidence.map((e) => (
          <li key={e.id}>
            {formatDate(e.createdAt, { time: true })} · {party(e.submittedById)} :{' '}
            {e.description ?? 'fichier'}{' '}
            {e.url && (
              <a href={e.url} target="_blank" rel="noreferrer" className="fr-link">
                consulter
              </a>
            )}
            {e.sha256 && <small className="fr-muted"> · empreinte {e.sha256.slice(0, 12)}…</small>}
          </li>
        ))}
      </ul>

      <h2>Échanges</h2>
      {d.messages.length === 0 && <p className="fr-muted">Aucun échange.</p>}
      <ul data-testid="dispute-messages">
        {d.messages.map((m) => (
          <li key={m.id}>
            <strong>{party(m.authorUserId)}</strong>
            {m.internal && <em> (note interne)</em>} · {formatDate(m.createdAt, { time: true })}
            <br />
            {m.body}
          </li>
        ))}
      </ul>

      {open && (
        <>
          {!d.assignedAgentId && (
            <Button
              variant="secondary"
              onClick={() =>
                void act('Litige pris en charge.', () =>
                  unwrap(
                    client.POST('/api/v1/admin/disputes/{id}/assign', {
                      params: { path: { id } },
                      body: {} as never,
                    }),
                  ),
                )
              }
            >
              Prendre en charge
            </Button>
          )}
          <form onSubmit={(e) => sendNote(e, true)} style={{ marginTop: 16 }}>
            <TextArea
              label="Message ou note"
              name="note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={4000}
            />
            <Button type="submit" variant="secondary" disabled={!note.trim()}>
              Note interne
            </Button>{' '}
            <Button
              type="button"
              variant="secondary"
              disabled={!note.trim()}
              onClick={(e) => sendNote(e, false)}
            >
              Écrire aux parties
            </Button>
          </form>
          <p>
            <JustifiedAction
              label="Demander des informations"
              variant="secondary"
              onConfirm={(q) =>
                act('Demande envoyée aux parties.', () =>
                  unwrap(
                    client.POST('/api/v1/admin/disputes/{id}/request-info', {
                      params: { path: { id } },
                      body: { justification: q },
                    }),
                  ),
                )
              }
            />
          </p>

          <h2>Décision</h2>
          <form onSubmit={decide} data-testid="dispute-decide">
            <SelectField
              label="Issue"
              name="outcome"
              value={outcome}
              onChange={(e) => setOutcome(e.target.value)}
            >
              {Object.entries(OUTCOMES).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </SelectField>
            <Field
              label={`Remboursement au locataire (${cur})`}
              name="refund"
              type="number"
              min={1}
              max={total}
              value={refund}
              onChange={(e) => setRefund(e.target.value)}
              hint={`Au plus ${formatMoney(total, cur)}, sur le paiement de la réservation. Laisser vide pour aucun.`}
            />
            <Field
              label={`Caution retenue au profit du propriétaire (${cur})`}
              name="retain"
              type="number"
              min={0}
              max={deposit}
              value={retain}
              onChange={(e) => setRetain(e.target.value)}
              hint={`Au plus ${formatMoney(deposit, cur)} ; le reste est restitué.`}
            />
            <TextArea
              label="Décision motivée (30 caractères au moins, envoyée aux deux parties)"
              name="decisionText"
              value={text}
              onChange={(e) => setText(e.target.value)}
              minLength={30}
              maxLength={8000}
            />
            <Button type="submit" variant="danger" disabled={text.trim().length < 30}>
              Rendre la décision
            </Button>
          </form>
        </>
      )}
      {!open && d.outcome && (
        <>
          <h2>Décision</h2>
          <p>
            <strong>{OUTCOMES[d.outcome] ?? d.outcome}</strong>
            {d.decidedAt && ` · ${formatDate(d.decidedAt, { time: true })}`}
          </p>
          <p style={{ whiteSpace: 'pre-wrap' }}>{d.decisionText}</p>
        </>
      )}
    </>
  );
}
