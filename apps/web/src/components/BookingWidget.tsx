'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { formatMoney, idempotencyKey, unwrap } from '@fasorent/api-client';
import { Alert, Button } from '@fasorent/ui';
import { errorMessage, useSession } from '@/lib/session';

interface Quote {
  breakdown: {
    subtotal: string;
    serviceFee: string;
    delivery: { amount: string };
    total: string;
    deposit: string;
  };
  currency: string;
  requiresIdentity: boolean;
}

const toIso = (d: string, hour: number) =>
  new Date(`${d}T${String(hour).padStart(2, '0')}:00:00Z`).toISOString();

/** Le prix vient toujours du serveur (§4.4) : ce composant n'affiche que le devis renvoyé par l'API. */
export function BookingWidget({
  listingId,
  ownerId,
  bookingMode,
  unit,
}: {
  listingId: string;
  ownerId: string;
  bookingMode: string;
  unit: string;
}) {
  const { me, client } = useSession();
  const router = useRouter();
  const today = new Date().toISOString().slice(0, 10);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [sent, setSent] = useState(false);
  // Une clé par intention : un double clic ou un nouvel essai après coupure ne crée qu'une réservation.
  const bookingKey = useRef(idempotencyKey());

  if (!me)
    return (
      <p>
        <Link href={`/connexion?suite=/annonces/${listingId}`} className="fr-btn">
          Se connecter pour réserver
        </Link>
      </p>
    );
  if (me.id === ownerId) return <p className="fr-muted">C’est votre annonce.</p>;

  const body = () => ({
    items: [{ listingId, quantity }],
    startsAt: toIso(start, 8),
    endsAt: unit === 'HOUR' ? toIso(start, 18) : toIso(end || start, 8),
    paymentMethod: 'PLATFORM' as const,
  });

  async function getQuote() {
    setError(null);
    setBusy(true);
    try {
      setQuote((await unwrap(client.POST('/api/v1/bookings/quote', { body: body() }))) as unknown as Quote);
      bookingKey.current = idempotencyKey();
    } catch (e) {
      setQuote(null);
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function book() {
    setError(null);
    setBusy(true);
    try {
      const b = (await unwrap(
        client.POST('/api/v1/bookings', {
          body: body(),
          params: { header: { 'idempotency-key': bookingKey.current } } as never,
        }),
      )) as unknown as { id: string };
      router.push(`/compte/reservations/${b.id}`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function contact() {
    setError(null);
    try {
      await unwrap(client.POST('/api/v1/conversations', { body: { listingId, message } }));
      setSent(true);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <div>
      <div className="fr-field">
        <label htmlFor="start">{unit === 'HOUR' ? 'Date' : 'Du'}</label>
        <input
          id="start"
          type="date"
          min={today}
          value={start}
          onChange={(e) => (setStart(e.target.value), setQuote(null))}
        />
      </div>
      {unit !== 'HOUR' && (
        <div className="fr-field">
          <label htmlFor="end">Au</label>
          <input
            id="end"
            type="date"
            min={start || today}
            value={end}
            onChange={(e) => (setEnd(e.target.value), setQuote(null))}
          />
        </div>
      )}
      <div className="fr-field">
        <label htmlFor="qty">Quantité</label>
        <input
          id="qty"
          type="number"
          min={1}
          max={500}
          value={quantity}
          onChange={(e) => (setQuantity(Number(e.target.value) || 1), setQuote(null))}
        />
      </div>
      {!quote ? (
        <Button
          type="button"
          onClick={getQuote}
          disabled={busy || !start || (unit !== 'HOUR' && !end)}
          style={{ width: '100%' }}
        >
          Voir le prix
        </Button>
      ) : (
        <div data-testid="quote">
          <table className="fr-table" style={{ marginBottom: 12 }}>
            <tbody>
              <tr>
                <td>Location</td>
                <td>{formatMoney(Number(quote.breakdown.subtotal), quote.currency)}</td>
              </tr>
              {Number(quote.breakdown.delivery.amount) > 0 && (
                <tr>
                  <td>Livraison</td>
                  <td>{formatMoney(Number(quote.breakdown.delivery.amount), quote.currency)}</td>
                </tr>
              )}
              <tr>
                <td>Frais de service</td>
                <td>{formatMoney(Number(quote.breakdown.serviceFee), quote.currency)}</td>
              </tr>
              <tr>
                <th>Total</th>
                <th data-testid="quote-total">
                  {formatMoney(Number(quote.breakdown.total), quote.currency)}
                </th>
              </tr>
              {Number(quote.breakdown.deposit) > 0 && (
                <tr>
                  <td>Caution (restituée)</td>
                  <td>{formatMoney(Number(quote.breakdown.deposit), quote.currency)}</td>
                </tr>
              )}
            </tbody>
          </table>
          {quote.requiresIdentity && (
            <Alert>Une vérification d’identité vous sera demandée pour ce montant.</Alert>
          )}
          <Button type="button" onClick={book} disabled={busy} style={{ width: '100%' }}>
            {bookingMode === 'INSTANT' ? 'Réserver' : 'Envoyer la demande'}
          </Button>
        </div>
      )}
      {error && <Alert kind="error">{error}</Alert>}
      <hr style={{ margin: '20px 0', border: 0, borderTop: '1px solid var(--fr-line)' }} />
      {sent ? (
        <Alert kind="ok">Message envoyé. Retrouvez la conversation dans votre espace.</Alert>
      ) : (
        <div className="fr-field">
          <label htmlFor="msg">Une question au propriétaire ?</label>
          <textarea
            id="msg"
            rows={3}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            maxLength={2000}
          />
          <Button type="button" variant="secondary" onClick={contact} disabled={!message.trim()}>
            Envoyer
          </Button>
        </div>
      )}
    </div>
  );
}
