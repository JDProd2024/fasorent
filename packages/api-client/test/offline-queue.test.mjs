import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OfflineQueue } from '../dist/offline-queue.js';

function memory() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
}

/** Faux serveur idempotent : une clé déjà vue renvoie la même réponse sans rien recréer. */
function server() {
  const seen = new Map();
  const created = [];
  let online = false;
  let failNext5xx = 0;
  return {
    created,
    setOnline: (v) => (online = v),
    fail5xx: (n) => (failNext5xx = n),
    send: async (a) => {
      if (!online) throw new Error('réseau indisponible');
      if (failNext5xx > 0) {
        failNext5xx--;
        return { status: 503 };
      }
      if (seen.has(a.idempotencyKey)) return seen.get(a.idempotencyKey);
      if (a.body?.invalid) return { status: 422, body: { error: { code: 'VALIDATION_FAILED' } } };
      created.push(a.body);
      const r = { status: 201, body: { id: created.length } };
      seen.set(a.idempotencyKey, r);
      return r;
    },
  };
}

test('REC-023 · hors ligne : la file est rejouée dans l’ordre, sans doublon', async () => {
  const srv = server();
  let n = 0;
  const q = new OfflineQueue(memory(), srv.send, { newKey: () => `k${++n}` });
  await q.enqueue({ method: 'POST', path: '/conversations/1/messages', body: { text: 'a' } });
  await q.enqueue({ method: 'POST', path: '/conversations/1/messages', body: { text: 'b' } });
  let r = await q.flush();
  assert.deepEqual(r, { sent: [], failed: [], remaining: 2 });
  assert.equal((await q.list())[0].attempts, 1);

  srv.setOnline(true);
  srv.fail5xx(1);
  r = await q.flush();
  assert.equal(r.remaining, 2, 'un 5xx arrête le rejeu sans perdre l’ordre');

  // Deux rejeux simultanés (retour réseau + ouverture de l'appli) partagent le même passage.
  const [r1, r2] = await Promise.all([q.flush(), q.flush()]);
  assert.equal(r1, r2);
  assert.deepEqual(r1.sent, ['k1', 'k2']);
  assert.deepEqual(
    srv.created.map((b) => b.text),
    ['a', 'b'],
  );
});

test('une action déjà reçue par le serveur (réponse perdue) n’est pas recréée', async () => {
  const srv = server();
  srv.setOnline(true);
  const storage = memory();
  const q = new OfflineQueue(storage, srv.send);
  const a = await q.enqueue({ method: 'POST', path: '/bookings/1/handovers', body: { kind: 'PICKUP' } });
  await srv.send(a); // envoyée, mais l'appli a été coupée avant d'enregistrer la réponse
  await q.enqueue({ ...a }); // ré-enfiler la même intention n'ajoute rien
  assert.equal((await q.list()).length, 1);
  const r = await q.flush();
  assert.deepEqual(r.sent, [a.id]);
  assert.equal(srv.created.length, 1);
});

test('une erreur définitive sort de la file et est signalée, la suite continue', async () => {
  const srv = server();
  srv.setOnline(true);
  const q = new OfflineQueue(memory(), srv.send);
  const bad = await q.enqueue({ method: 'POST', path: '/x', body: { invalid: true } });
  const ok = await q.enqueue({ method: 'POST', path: '/x', body: { v: 1 } });
  const r = await q.flush();
  assert.deepEqual(r.failed, [{ id: bad.id, status: 422, error: 'VALIDATION_FAILED' }]);
  assert.deepEqual(r.sent, [ok.id]);
  assert.equal(r.remaining, 0);
});
