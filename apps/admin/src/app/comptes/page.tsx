'use client';

import { useState, type FormEvent } from 'react';
import { formatDate, unwrap } from '@fasorent/api-client';
import { Permission, ROLES } from '@fasorent/types';
import { Alert, Button, Field, STATUS_LABEL } from '@fasorent/ui';
import { JustifiedAction } from '@/components/Justify';
import { useAct } from '@/lib/act';
import { useSession } from '@/lib/session';

interface UserRow {
  id: string;
  phone: string;
  email: string | null;
  displayName: string | null;
  status: string;
  roles: string[];
  mfaEnabled: boolean;
  createdAt: string;
  lastLoginAt: string | null;
}

const ROLE_LABEL: Record<string, string> = Object.fromEntries(ROLES.map((r) => [r.key, r.name]));
const STAFF_ROLES = ROLES.map((r) => r.key);

export default function Accounts() {
  const { client, me } = useSession();
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<UserRow[] | null>(null);
  const [role, setRole] = useState<Record<string, string>>({});
  const can = (p: string) => me?.permissions.includes(p) ?? false;

  async function search(e?: FormEvent) {
    e?.preventDefault();
    const res = (await unwrap(
      client.GET('/api/v1/admin/users', {
        params: { query: { q: q.trim() || undefined, limit: 50 as never } },
      }),
    )) as unknown as { items: UserRow[] };
    setRows(res.items);
  }
  const { msg, act } = useAct(() => search());

  return (
    <>
      <h1>Comptes</h1>
      <form
        onSubmit={(e) => void search(e).catch(() => undefined)}
        style={{ display: 'flex', gap: 8, alignItems: 'end' }}
      >
        <Field label="Téléphone, e-mail ou nom" name="q" value={q} onChange={(e) => setQ(e.target.value)} />
        <Button type="submit">Rechercher</Button>
      </form>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      {rows?.length === 0 && <p className="fr-muted">Aucun compte.</p>}
      {rows && rows.length > 0 && (
        <div className="fr-table-wrap">
          <table className="fr-table">
            <thead>
              <tr>
                <th>Compte</th>
                <th>Statut</th>
                <th>Rôles</th>
                <th>Second facteur</th>
                <th>Dernière connexion</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => {
                const self = u.id === me?.id;
                return (
                  <tr key={u.id} data-testid="account-row">
                    <td>
                      {u.displayName ?? '—'}
                      <br />
                      <small className="fr-muted">
                        {u.phone}
                        {u.email ? ` · ${u.email}` : ''}
                      </small>
                    </td>
                    <td>{STATUS_LABEL[u.status] ?? u.status}</td>
                    <td>
                      {u.roles.length === 0 && '—'}
                      {u.roles.map((r) => (
                        <span key={r} style={{ display: 'block' }}>
                          {ROLE_LABEL[r] ?? r}{' '}
                          {can(Permission.ROLES_ASSIGN) && !self && (
                            <JustifiedAction
                              label="Retirer"
                              variant="secondary"
                              onConfirm={(reason) =>
                                act('Rôle retiré.', () =>
                                  unwrap(
                                    client.DELETE('/api/v1/admin/users/{id}/roles/{role}', {
                                      params: { path: { id: u.id, role: r } },
                                      body: { justification: reason },
                                    }),
                                  ),
                                )
                              }
                            />
                          )}
                        </span>
                      ))}
                    </td>
                    <td>{u.mfaEnabled ? 'activé' : 'non'}</td>
                    <td>{u.lastLoginAt ? formatDate(u.lastLoginAt, { time: true }) : '—'}</td>
                    <td>
                      {self && <span className="fr-muted">votre compte</span>}
                      {!self && can(Permission.USERS_SUSPEND) && (
                        <JustifiedAction
                          label={u.status === 'ACTIVE' ? 'Suspendre' : 'Réactiver'}
                          variant={u.status === 'ACTIVE' ? 'danger' : 'secondary'}
                          onConfirm={(reason) =>
                            act(
                              u.status === 'ACTIVE'
                                ? 'Compte suspendu, sessions coupées.'
                                : 'Compte réactivé.',
                              () =>
                                unwrap(
                                  client.PATCH('/api/v1/admin/users/{id}/status', {
                                    params: { path: { id: u.id } },
                                    body: {
                                      status: (u.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE') as 'ACTIVE',
                                      justification: reason,
                                    },
                                  }),
                                ),
                            )
                          }
                        />
                      )}
                      {!self && can(Permission.ROLES_ASSIGN) && (
                        <>
                          <span style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                            <select
                              className="fr-input"
                              aria-label={`Rôle à attribuer à ${u.displayName ?? u.phone}`}
                              value={role[u.id] ?? ''}
                              onChange={(e) => setRole({ ...role, [u.id]: e.target.value })}
                            >
                              <option value="">Attribuer un rôle…</option>
                              {STAFF_ROLES.filter((k) => !u.roles.includes(k)).map((k) => (
                                <option key={k} value={k}>
                                  {ROLE_LABEL[k]}
                                </option>
                              ))}
                            </select>
                            {role[u.id] && (
                              <JustifiedAction
                                label="Attribuer"
                                onConfirm={(reason) =>
                                  act('Rôle attribué.', () =>
                                    unwrap(
                                      client.POST('/api/v1/admin/users/{id}/roles', {
                                        params: { path: { id: u.id } },
                                        body: { role: role[u.id] as 'moderator', justification: reason },
                                      }),
                                    ),
                                  )
                                }
                              />
                            )}
                          </span>
                          {u.mfaEnabled && (
                            <JustifiedAction
                              label="Réinitialiser le second facteur"
                              variant="secondary"
                              onConfirm={(reason) =>
                                act(
                                  'Second facteur réinitialisé ; le compte le réactivera à la connexion.',
                                  () =>
                                    unwrap(
                                      client.POST('/api/v1/admin/users/{id}/mfa/reset', {
                                        params: { path: { id: u.id } },
                                        body: { justification: reason },
                                      }),
                                    ),
                                )
                              }
                            />
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
