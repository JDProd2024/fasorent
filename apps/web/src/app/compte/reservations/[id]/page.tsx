'use client';

import { useParams } from 'next/navigation';
import { useRef, useState } from 'react';
import { formatDate, formatMoney, idempotencyKey, unwrap } from '@fasorent/api-client';
import { Alert, Button, STATUS_LABEL, statusTone } from '@fasorent/ui';
import { errorMessage, useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';

interface BookingView {
  id: string;
  reference: string;
  status: string;
  startsAt: string;
  endsAt: string;
  totalAmount: number;
  depositAmount: number;
  currency: string;
  paymentMethod: string;
  viewerRole: 'renter' | 'owner' | 'admin';
  renter: { displayName: string | null; phone: string | null };
  owner: { displayName: string | null; phone: string | null };
  bookingItems: { quantity: number; listing: { id: string; title: string } }[];
  cancellationPolicy: { name: string } | null;
}

interface Payment {
  id: string;
  status: string;
  providerReference?: string;
  instructions?: { type: 'ussd' | 'redirect'; value: string };
}

export default function BookingPage() {
  const { id } = useParams<{ id: string }>();
  const { client } = useSession();
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [payment, setPayment] = useState<Payment | null>(null);
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const payKey = useRef(idempotencyKey());
  const {
    data: b,
    error,
    reload,
  } = useApi(
    async () =>
      (await unwrap(
        client.GET('/api/v1/bookings/{id}', { params: { path: { id } } }),
      )) as unknown as BookingView,
    [client, id],
  );

  async function act(label: string, fn: () => Promise<unknown>) {
    setMsg(null);
    try {
      await fn();
      setMsg({ kind: 'ok', text: label });
      await reload();
    } catch (e) {
      setMsg({ kind: 'error', text: errorMessage(e) });
    }
  }

  const pay = () =>
    act('Paiement lancé : validez-le sur votre téléphone.', async () => {
      const p = (await unwrap(
        client.POST('/api/v1/bookings/{id}/payments', {
          params: { path: { id }, header: { 'idempotency-key': payKey.current } } as never,
          body: { purpose: 'BOOKING' },
        }),
      )) as unknown as Payment;
      setPayment(p);
    });

  if (error) return <Alert kind="error">{error}</Alert>;
  if (!b) return <p className="fr-muted">Chargement…</p>;
  const other = b.viewerRole === 'renter' ? b.owner : b.renter;
  const tone = statusTone(b.status);
  return (
    <section>
      <h1>Réservation {b.reference}</h1>
      <p>
        <span className={`fr-badge${tone ? ` fr-badge--${tone}` : ''}`} data-testid="booking-status">
          {STATUS_LABEL[b.status] ?? b.status}
        </span>
      </p>
      <div className="fr-panel">
        <p>
          <strong>{b.bookingItems.map((i) => `${i.listing.title} × ${i.quantity}`).join(', ')}</strong>
        </p>
        <p>
          Du {formatDate(b.startsAt, { time: true })} au {formatDate(b.endsAt, { time: true })}
        </p>
        <p>
          Total : <strong>{formatMoney(b.totalAmount, b.currency)}</strong>
          {b.depositAmount > 0 && <> · caution {formatMoney(b.depositAmount, b.currency)}</>}
        </p>
        <p>
          {b.viewerRole === 'renter' ? 'Propriétaire' : 'Locataire'} : {other.displayName}
          {other.phone ? ` · ${other.phone}` : ' · numéro visible après confirmation'}
        </p>
        {b.cancellationPolicy && (
          <p className="fr-muted">Politique d’annulation : {b.cancellationPolicy.name}</p>
        )}
      </div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {payment?.instructions?.type === 'ussd' && (
        <Alert>
          Composez <strong>{payment.instructions.value}</strong> sur votre téléphone et validez avec votre
          code secret Mobile Money. La réservation est confirmée dès la réponse de l’opérateur.
        </Alert>
      )}
      {payment?.instructions?.type === 'redirect' && (
        <p>
          <a className="fr-btn" href={payment.instructions.value} rel="noreferrer">
            Continuer vers le paiement sécurisé
          </a>
        </p>
      )}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 16 }}>
        {b.viewerRole === 'owner' && b.status === 'REQUESTED' && (
          <>
            <Button
              onClick={() =>
                act('Demande acceptée.', () =>
                  unwrap(client.POST('/api/v1/bookings/{id}/accept', { params: { path: { id } } })),
                )
              }
            >
              Accepter
            </Button>
            <Button
              variant="danger"
              onClick={() =>
                act('Demande refusée.', () =>
                  unwrap(
                    client.POST('/api/v1/bookings/{id}/reject', {
                      params: { path: { id } },
                      body: { reason: 'Indisponible à ces dates' },
                    }),
                  ),
                )
              }
            >
              Refuser
            </Button>
          </>
        )}
        {b.viewerRole === 'renter' && b.status === 'AWAITING_PAYMENT' && b.paymentMethod === 'PLATFORM' && (
          <Button onClick={pay}>Payer {formatMoney(b.totalAmount, b.currency)}</Button>
        )}
        {['CONFIRMED', 'ACTIVE', 'COMPLETED'].includes(b.status) && (
          <a
            className="fr-btn fr-btn--secondary"
            href={`/api/v1/bookings/${id}/contract`}
            target="_blank"
            rel="noreferrer"
          >
            Contrat
          </a>
        )}
        {['REQUESTED', 'AWAITING_PAYMENT', 'CONFIRMED'].includes(b.status) && (
          <Button
            variant="secondary"
            onClick={() =>
              confirm('Annuler cette réservation ?') &&
              act('Réservation annulée.', () =>
                unwrap(
                  client.POST('/api/v1/bookings/{id}/cancel', {
                    params: { path: { id } },
                    body: {
                      reason: b.viewerRole === 'renter' ? 'RENTER_REQUEST' : 'OWNER_REQUEST',
                      details: 'Annulation depuis le site',
                    },
                  }),
                ),
              )
            }
          >
            Annuler
          </Button>
        )}
      </div>
      {b.status === 'COMPLETED' && (
        <form
          className="fr-panel"
          style={{ marginTop: 16 }}
          onSubmit={(e) => {
            e.preventDefault();
            void act(
              'Avis enregistré : il sera publié quand l’autre partie aura donné le sien, ou à la fin du délai.',
              () =>
                unwrap(
                  client.POST('/api/v1/bookings/{id}/reviews', {
                    params: { path: { id } },
                    body: { rating, comment: comment || undefined },
                  }),
                ),
            );
          }}
        >
          <h2>Laisser un avis</h2>
          <div className="fr-field">
            <label htmlFor="rating">Note</label>
            <select id="rating" value={rating} onChange={(e) => setRating(Number(e.target.value))}>
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>
                  {n} / 5
                </option>
              ))}
            </select>
          </div>
          <div className="fr-field">
            <label htmlFor="comment">Commentaire</label>
            <textarea
              id="comment"
              rows={3}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              maxLength={2000}
            />
          </div>
          <Button type="submit">Envoyer l’avis</Button>
        </form>
      )}
    </section>
  );
}
