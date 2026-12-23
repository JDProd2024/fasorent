import { execSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { authenticator } from 'otplib';

const API = 'http://localhost:3000/api/v1';
const PASSWORD = 'demo-fasorent-2027';

async function login(page: Page, phone: string) {
  await page.goto('/connexion');
  await page.getByLabel('Téléphone').fill(phone);
  await page.getByLabel('Mot de passe').fill(PASSWORD);
  await page.getByRole('button', { name: 'Se connecter' }).click();
}

function staff(role: string): string {
  const out = execSync(
    `sh -c 'cd ../api && if [ -f .env ]; then set -a; . ./.env; set +a; fi; node dist/scripts/demo-seed.js --staff=${role}'`,
  ).toString();
  return (JSON.parse(out.trim().split('\n').at(-1)!) as { phone: string }).phone;
}

async function api<T>(path: string, init: RequestInit & { token?: string } = {}): Promise<T> {
  const res = await fetch(API + path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
      ...(init.headers as Record<string, string>),
    },
  });
  if (!res.ok) throw new Error(`${path} → ${res.status} ${await res.text()}`);
  return (res.status === 204 ? undefined : await res.json()) as T;
}

/** Annonce soumise par la propriétaire de démonstration (identité vérifiée), avec une photo. */
async function submittedListing(): Promise<string> {
  const { accessToken: token } = await api<{ accessToken: string }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ phone: '+22670000001', password: PASSWORD }),
  });
  type Cat = { id: string; name: string; children?: Cat[] };
  const flat = (cs: Cat[]): Cat[] => cs.flatMap((c) => [c, ...flat(c.children ?? [])]);
  const res = await api<Cat[] | { items: Cat[] }>('/categories');
  const cat = flat(Array.isArray(res) ? res : res.items).find((c) => c.name === 'Agriculture et irrigation')!;
  const title = `Groupe à modérer ${randomBytes(3).toString('hex')}`;
  const l = await api<{ id: string }>('/listings', {
    method: 'POST',
    token,
    body: JSON.stringify({
      categoryId: cat.id,
      title,
      description: 'Motopompe 5 CV, révisée, livrée avec tuyaux.',
      basePriceAmount: 15000,
      basePriceUnit: 'DAY',
      city: 'Ouagadougou',
    }),
  });
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'latin1');
  ihdr.writeUInt32BE(640, 8);
  ihdr.writeUInt32BE(480, 12);
  ihdr.set([8, 2, 0, 0, 0], 16);
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    ihdr,
    randomBytes(64),
  ]);
  const up = await api<{ mediaId: string; upload: { url: string } }>('/media/uploads', {
    method: 'POST',
    token,
    body: JSON.stringify({
      purpose: 'LISTING_PHOTO',
      mimeType: 'image/png',
      sizeBytes: png.length,
      sha256: createHash('sha256').update(png).digest('hex'),
    }),
  });
  await fetch(up.upload.url, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: png });
  await api(`/media/${up.mediaId}/complete`, { method: 'POST', token });
  await api(`/listings/${l.id}/media`, {
    method: 'PUT',
    token,
    body: JSON.stringify({ items: [{ mediaId: up.mediaId, isCover: true }] }),
  });
  await api(`/listings/${l.id}/submit`, { method: 'POST', token });
  return title;
}

test.describe('Back-office', () => {
  test('un compte sans rôle d’équipe est refusé', async ({ page }) => {
    await login(page, '+22670000002');
    await expect(page.getByText('Ce compte n’a aucun rôle d’administration')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Modération' })).toHaveCount(0);
  });

  test('modération : la file affiche l’annonce soumise, la publication la retire de la file', async ({
    page,
  }) => {
    const title = await submittedListing();
    await login(page, '+22670000005');
    await page.getByRole('link', { name: 'Modération' }).click();
    const item = page.getByTestId('moderation-item').filter({ hasText: title });
    await expect(item).toBeVisible();
    // Le menu ne montre que les écrans permis : pas de versements pour un modérateur.
    await expect(page.getByRole('link', { name: 'Versements' })).toHaveCount(0);
    await item.getByRole('button', { name: 'Publier' }).click();
    await expect(page.getByText('Annonce publiée.')).toBeVisible();
    await expect(item).toHaveCount(0);
    // Visible dans la recherche publique.
    const found = await api<{ items: { title: string }[] }>(`/search?q=${encodeURIComponent(title)}`);
    expect(found.items.map((i) => i.title)).toContain(title);
  });

  test('refus : motif obligatoire (10 caractères au moins)', async ({ page }) => {
    const title = await submittedListing();
    await login(page, '+22670000005');
    await page.getByRole('link', { name: 'Modération' }).click();
    const item = page.getByTestId('moderation-item').filter({ hasText: title });
    await item.getByRole('button', { name: 'Refuser' }).click();
    const confirm = item.getByRole('button', { name: 'Confirmer' });
    await item.getByLabel('Motif : Refuser').fill('Trop court');
    await expect(confirm).toBeEnabled();
    await item.getByLabel('Motif : Refuser').fill('court');
    await expect(confirm).toBeDisabled();
    await item.getByLabel('Motif : Refuser').fill('Photos sans rapport avec le bien décrit');
    await confirm.click();
    await expect(page.getByText('Annonce refusée.')).toBeVisible();
  });

  test('analyste : tableau de bord lu au grand livre, contrôles de cohérence', async ({ page }) => {
    await login(page, '+22670000004');
    await expect(page.getByRole('heading', { name: /Tableau de bord/ })).toBeVisible();
    await expect(page.getByTestId('revenue')).toContainText('F CFA');
    await expect(page.getByText('Grand livre équilibré')).toBeVisible();
  });

  test('agent financier : MFA activé à la première connexion, puis exigé à chaque connexion', async ({
    page,
  }) => {
    const phone = staff('finance_agent');
    await login(page, phone);
    await expect(page).toHaveURL(/\/mfa$/);
    await page.getByRole('button', { name: 'Générer mon code secret' }).click();
    const secret = (await page.locator('code').textContent())!.trim();
    await page.getByLabel('Premier code affiché').fill(authenticator.generate(secret));
    await page.getByRole('button', { name: 'Activer' }).click();
    await expect(
      page
        .getByRole('heading', { name: 'Versements à approuver' })
        .or(page.getByRole('heading', { name: /Bonjour/ })),
    ).toBeVisible();
    await page.getByRole('link', { name: 'Versements' }).click();
    await expect(page.getByRole('heading', { name: 'Versements à approuver' })).toBeVisible();

    await page.getByRole('button', { name: 'Déconnexion' }).click();
    await login(page, phone);
    await expect(page.getByLabel('Code d’authentification')).toBeVisible();
    // Attendre un nouveau pas de 30 s : un code TOTP ne sert qu'une fois.
    await page.waitForTimeout(((30 - (Math.floor(Date.now() / 1000) % 30)) % 30) * 1000 + 1000);
    await page.getByLabel('Code d’authentification').fill(authenticator.generate(secret));
    await page.getByRole('button', { name: 'Valider' }).click();
    await expect(page.getByRole('link', { name: 'Versements' })).toBeVisible();
  });
});
