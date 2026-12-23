#!/usr/bin/env node
/**
 * Charge progressive de l'API (§15.1, REC-027) : P50/P95/P99 par route, sans dépendance.
 *
 *   node infra/perf/load.mjs [--base http://localhost:3000] [--duration 20] [--steps 5,10,20,40]
 *
 * Routes courantes, publiques et authentifiées (compte de démonstration, pnpm db:demo).
 * La limite de débit par IP de l'API s'applique : lancer l'API avec NODE_ENV=test (limites désactivées) pour mesurer
 * la capacité brute (jamais en production).
 */
const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const BASE = arg('base', 'http://localhost:3000') + '/api/v1';
const DURATION = Number(arg('duration', '20')) * 1000;
const STEPS = arg('steps', '5,10,20,40').split(',').map(Number);
const TARGET_P95 = 500;

async function json(path, init) {
  const r = await fetch(BASE + path, init);
  if (!r.ok) throw new Error(`${path} → ${r.status}`);
  return r.json();
}

const { accessToken } = await json('/auth/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ phone: '+22670000002', password: 'demo-fasorent-2027' }),
});
const auth = { Authorization: `Bearer ${accessToken}` };
const sample = (await json('/search?pageSize=20')).items;
if (!sample.length) throw new Error('Aucune annonce : lancer pnpm --filter @fasorent/api db:demo');
const pick = () => sample[Math.floor(Math.random() * sample.length)].id;
const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

const ROUTES = [
  ['GET /search', () => fetch(`${BASE}/search?q=chaises`)],
  ['GET /search (filtres)', () => fetch(`${BASE}/search?category=evenementiel&sort=price_asc&pageSize=20`)],
  ['GET /listings/:id', () => fetch(`${BASE}/listings/${pick()}`)],
  ['GET /categories', () => fetch(`${BASE}/categories`)],
  [
    'GET /listings/:id/availability',
    () => fetch(`${BASE}/listings/${pick()}/availability?from=${day(30)}&to=${day(60)}`),
  ],
  [
    'POST /bookings/quote',
    () => {
      const o = 30 + Math.floor(Math.random() * 300);
      return fetch(`${BASE}/bookings/quote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...auth },
        body: JSON.stringify({
          items: [{ listingId: pick(), quantity: 1 }],
          startsAt: `${day(o)}T08:00:00.000Z`,
          endsAt: `${day(o + 2)}T08:00:00.000Z`,
          paymentMethod: 'PLATFORM',
        }),
      });
    },
  ],
  ['GET /users/me', () => fetch(`${BASE}/users/me`, { headers: auth })],
  ['GET /bookings', () => fetch(`${BASE}/bookings?as=renter`, { headers: auth })],
];

const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];

async function step(concurrency) {
  const lat = new Map(ROUTES.map(([n]) => [n, []]));
  const errors = new Map(ROUTES.map(([n]) => [n, 0]));
  const end = Date.now() + DURATION;
  let i = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (Date.now() < end) {
        const [name, run] = ROUTES[i++ % ROUTES.length];
        const t = performance.now();
        try {
          const r = await run();
          await r.arrayBuffer();
          if (r.status >= 400 && r.status !== 422) errors.set(name, errors.get(name) + 1);
        } catch {
          errors.set(name, errors.get(name) + 1);
        }
        lat.get(name).push(performance.now() - t);
      }
    }),
  );
  const rows = [...lat].map(([name, xs]) => {
    const s = xs.sort((a, b) => a - b);
    return {
      route: name,
      n: s.length,
      p50: Math.round(pct(s, 50)),
      p95: Math.round(pct(s, 95)),
      p99: Math.round(pct(s, 99)),
      erreurs: errors.get(name),
    };
  });
  const total = rows.reduce((a, r) => a + r.n, 0);
  return { concurrency, rps: Math.round(total / (DURATION / 1000)), rows };
}

const report = [];
for (const c of STEPS) {
  const r = await step(c);
  report.push(r);
  console.log(`\n## ${c} clients simultanés · ${r.rps} req/s`);
  console.table(r.rows);
}
const worst = Math.max(...report.flatMap((r) => r.rows.map((x) => x.p95)));
console.log(`\nP95 le plus élevé : ${worst} ms (objectif ≤ ${TARGET_P95} ms)`);
if (process.argv.includes('--json')) console.log(JSON.stringify(report));
process.exitCode = worst <= TARGET_P95 ? 0 : 1;
