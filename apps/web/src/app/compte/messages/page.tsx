'use client';

import { useState, type FormEvent } from 'react';
import { formatDate, idempotencyKey, unwrap } from '@fasorent/api-client';
import { Alert, Button } from '@fasorent/ui';
import { errorMessage, useSession } from '@/lib/session';
import { useApi } from '@/lib/use-api';

interface Conversation {
  id: string;
  listing: { id: string; title: string } | null;
  members: { id: string; displayName: string | null }[];
  lastMessage: { body: string; createdAt: string } | null;
  unread: number;
}

interface Message {
  id: string;
  senderUserId: string;
  body: string;
  createdAt: string;
}

export default function Messages() {
  const { client, me } = useSession();
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const convs = useApi(
    async () => (await unwrap(client.GET('/api/v1/conversations'))) as unknown as Conversation[],
    [client],
  );
  const thread = useApi(async () => {
    if (!open) return [] as Message[];
    const r = (await unwrap(
      client.GET('/api/v1/conversations/{id}/messages', { params: { path: { id: open }, query: {} } }),
    )) as unknown as { items?: Message[] } | Message[];
    await client.POST('/api/v1/conversations/{id}/read', { params: { path: { id: open } } });
    const items = Array.isArray(r) ? r : (r.items ?? []);
    return [...items].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }, [client, open]);

  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const body = String(new FormData(form).get('body') ?? '').trim();
    if (!body || !open) return;
    setError(null);
    try {
      await unwrap(
        client.POST('/api/v1/conversations/{id}/messages', {
          params: { path: { id: open }, header: { 'idempotency-key': idempotencyKey() } } as never,
          body: { body },
        }),
      );
      form.reset();
      await thread.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <div className="fr-layout-2">
      <section>
        <h1>Messages</h1>
        {convs.error && <Alert kind="error">{convs.error}</Alert>}
        {convs.data?.length === 0 && <p className="fr-muted">Aucune conversation.</p>}
        <ul style={{ listStyle: 'none', padding: 0 }}>
          {convs.data?.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className="fr-panel"
                style={{
                  width: '100%',
                  textAlign: 'left',
                  marginBottom: 8,
                  cursor: 'pointer',
                  font: 'inherit',
                }}
                onClick={() => setOpen(c.id)}
                aria-pressed={open === c.id}
              >
                <strong>
                  {c.members
                    .filter((m) => m.id !== me?.id)
                    .map((m) => m.displayName)
                    .join(', ')}
                </strong>
                {c.unread > 0 && <span className="fr-badge fr-badge--warn"> {c.unread}</span>}
                <br />
                <span className="fr-muted">{c.listing?.title}</span>
                {c.lastMessage && <p style={{ margin: '4px 0 0' }}>{c.lastMessage.body.slice(0, 80)}</p>}
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section aria-live="polite">
        {open ? (
          <div className="fr-panel">
            {thread.data?.map((m) => (
              <p key={m.id} style={{ textAlign: m.senderUserId === me?.id ? 'right' : 'left' }}>
                <span className="fr-badge">{m.body}</span>
                <br />
                <small className="fr-muted">{formatDate(m.createdAt, { time: true })}</small>
              </p>
            ))}
            <form onSubmit={send} style={{ display: 'flex', gap: 8 }}>
              <label htmlFor="body" className="fr-sr-only">
                Votre message
              </label>
              <input id="body" name="body" className="fr-input" maxLength={4000} autoComplete="off" />
              <Button type="submit">Envoyer</Button>
            </form>
            <p className="fr-muted">
              Les numéros et liens de contact restent masqués tant qu’aucune réservation n’est confirmée.
            </p>
            {error && <Alert kind="error">{error}</Alert>}
          </div>
        ) : (
          <p className="fr-muted">Choisissez une conversation.</p>
        )}
      </section>
    </div>
  );
}
