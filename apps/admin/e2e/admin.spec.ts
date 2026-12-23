import { execSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { authenticator } from 'otplib';

const API = 'http://localhost:3000/api/v1';
const PASSWORD = 'demo-fasorent-2027';

/**
 * Connexion par le formulaire. La limite de 10 connexions par minute et par adresse (§14.1) reste active :
 * la suite en enchaîne davantage, elle attend donc la fenêtre suivante quand l'API répond 429.
 */
async function login(page: Page, phone: string) {
  for (let attempt = 0; attempt < 2; attempt++) {
    await page.goto('/connexion');
    await page.getByLabel('Téléphone').fill(phone);
    await page.getByLabel('Mot de passe').fill(PASSWORD);
    const answer = page.waitForResponse(
      (r) => r.url().includes('/api/session/login') && r.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Se connecter' }).click();
    if ((await answer).status() !== 429) return;
    await page.waitForTimeout(61_000);
  }
}

function staff(role: string): string {
  const out = execSync(
    `sh -c 'cd ../api && if [ -f .env ]; then set -a; . ./.env; set +a; fi; node dist/scripts/demo-seed.js --staff=${role}'`,
  ).toString();
  return (JSON.parse(out.trim().split('\n').at(-1)!) as { phone: string }).phone;
}

function demoDispute(): { disputeId: string; reference: string } {
  const out = execSync(
    `sh -c 'cd ../api && if [ -f .env ]; then set -a; . ./.env; set +a; fi; node dist/scripts/demo-seed.js --dispute'`,
  ).toString();
  return JSON.parse(out.trim().split('\n').at(-1)!) as { disputeId: string; reference: string };
}

/** Compte d'équipe neuf à rôle sensible : connexion puis enrôlement du second facteur. */
async function staffWithMfa(page: Page, role: string): Promise<void> {
  const phone = staff(role);
  await login(page, phone);
  await expect(page).toHaveURL(/\/mfa$/);
  await page.getByRole('button', { name: 'Générer mon code secret' }).click();
  const secret = (await page.locator('code').textContent())!.trim();
  await page.getByLabel('Premier code affiché').fill(authenticator.generate(secret));
  await page.getByRole('button', { name: 'Activer' }).click();
  await expect(page.getByRole('button', { name: 'Déconnexion' })).toBeVisible();
  await expect(page).not.toHaveURL(/\/mfa$/);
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
  test.describe.configure({ timeout: 150_000 });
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

  test('administrateur : fiche de litige, note interne, décision motivée', async ({ page }) => {
    const { reference } = demoDispute();
    await staffWithMfa(page, 'admin');
    await page.getByRole('link', { name: 'Litiges' }).click();
    const row = page.getByRole('row').filter({ hasText: reference });
    await row.getByTestId('dispute-open').click();
    await expect(page.getByRole('heading', { name: `Litige · réservation ${reference}` })).toBeVisible();
    await expect(page.getByText('Les tuyaux étaient dans le coffre')).toBeVisible();

    await page.getByRole('button', { name: 'Prendre en charge' }).click();
    await expect(page.getByText('Litige pris en charge.')).toBeVisible();
    await page.getByLabel('Message ou note').fill('Photos de remise à demander au propriétaire.');
    await page.getByRole('button', { name: 'Note interne' }).click();
    await expect(page.getByTestId('dispute-messages')).toContainText('(note interne)');

    const form = page.getByTestId('dispute-decide');
    await form.getByLabel('Issue').selectOption('NO_ACTION');
    const submit = form.getByRole('button', { name: 'Rendre la décision' });
    await form.getByLabel(/Décision motivée/).fill('Trop court');
    await expect(submit).toBeDisabled();
    await form
      .getByLabel(/Décision motivée/)
      .fill('Le constat de remise mentionne les tuyaux : la réclamation n’est pas établie.');
    await submit.click();
    await expect(page.getByText('Décision enregistrée et notifiée aux deux parties.')).toBeVisible();
    await expect(page.getByText('Sans suite')).toBeVisible();
    await expect(page.getByTestId('dispute-decide')).toHaveCount(0);
  });

  test('super administrateur : règle de commission versionnée, attribution d’un rôle', async ({ page }) => {
    await staffWithMfa(page, 'super_admin');
    await page.getByRole('link', { name: 'Commissions' }).click();
    await expect(page.getByRole('heading', { name: 'Commissions et frais de service' })).toBeVisible();
    await expect(page.getByTestId('rules').locator('tbody tr').first()).toBeVisible();
    const before = await page.getByTestId('rules').locator('tbody tr').count();
    await page.getByLabel('Propriétaires concernés').selectOption('PROFESSIONAL');
    await page.getByLabel('Taux (%)').fill('12,5');
    await page.getByLabel('Justification (décision, date)').fill('Grille pro, décision du comité du 23/12');
    await page.getByRole('button', { name: 'Appliquer' }).click();
    await expect(page.getByText('Nouvelle règle en vigueur')).toBeVisible();
    await expect(page.getByTestId('rules').locator('tbody tr')).toHaveCount(before + 1);
    await expect(page.getByTestId('rules')).toContainText('12,5 %');

    const target = staff('moderator');
    await page.getByRole('link', { name: 'Comptes' }).click();
    await page.getByLabel('Téléphone, e-mail ou nom').fill(target);
    await page.getByRole('button', { name: 'Rechercher' }).click();
    const row = page.getByTestId('account-row');
    await expect(row).toHaveCount(1);
    await row.getByLabel(/Rôle à attribuer/).selectOption('support');
    await row.getByRole('button', { name: 'Attribuer' }).click();
    await row.getByLabel('Motif : Attribuer').fill('Renfort support pendant les fêtes');
    await row.getByRole('button', { name: 'Confirmer' }).click();
    await expect(page.getByText('Rôle attribué.')).toBeVisible();
    await expect(row).toContainText('Support');
  });

  test('administrateur : catégorie créée, attribut ajouté, visible aussitôt dans le catalogue public', async ({
    page,
  }) => {
    const label = `Sonorisation ${randomBytes(2).toString('hex')}`;
    await staffWithMfa(page, 'admin');
    await page.getByRole('link', { name: 'Catalogue' }).click();
    await page.getByLabel('Nom (français)').fill(label);
    await page.getByLabel('Parent').selectOption({ label: 'Événementiel' });
    await page.getByRole('button', { name: 'Créer' }).click();
    await expect(page.getByText('Catégorie créée, visible aussitôt.')).toBeVisible();
    await expect(page.getByTestId('category-title')).toHaveText(label);

    await page.getByLabel('Libellé (français)').fill('Puissance');
    await page.getByLabel('Type', { exact: true }).last().selectOption('SELECT');
    await page.getByLabel('Choix, séparés par des virgules').fill('500 W, 1 000 W, 2 000 W');
    await page.getByRole('button', { name: 'Ajouter l’attribut' }).click();
    await expect(page.getByText('Attribut ajouté')).toBeVisible();
    await expect(page.getByTestId('attributes')).toContainText('1 000 W');
    await page.getByLabel('Puissance obligatoire').click();
    await expect(page.getByText('Attribut mis à jour.')).toBeVisible();
    await expect(page.getByLabel('Puissance obligatoire')).toBeChecked();

    // Passer la catégorie en réglementée exige une justification.
    await page.getByLabel('Réglementation').selectOption('REINFORCED');
    await expect(page.getByRole('button', { name: 'Enregistrer' }).first()).toBeDisabled();
    await page.getByLabel(/Justification \(obligatoire/).fill('Matériel soumis à agrément, avis A-02');
    await page.getByRole('button', { name: 'Enregistrer' }).first().click();
    await expect(page.getByText('Réglages enregistrés.')).toBeVisible();

    type Cat = { name: string; children?: Cat[] };
    const flat = (cs: Cat[]): Cat[] => cs.flatMap((c) => [c, ...flat(c.children ?? [])]);
    const res = await api<Cat[] | { items: Cat[] }>('/categories');
    expect(flat(Array.isArray(res) ? res : res.items).map((c) => c.name)).toContain(label);
  });

  test('super administrateur : nouvelle devise et nouveau pays, fermé jusqu’à son ouverture', async ({
    page,
  }) => {
    const letters = () => String.fromCharCode(65 + Math.floor(Math.random() * 26));
    const currency = `Z${letters()}${letters()}`;
    const country = `Q${letters()}`;
    await staffWithMfa(page, 'super_admin');
    await page.getByRole('link', { name: 'Pays et devises' }).click();
    await expect(page.getByTestId('countries')).toContainText('BF');

    await page.getByLabel('Code ISO (3 lettres)').fill(currency);
    await page.getByLabel('Symbole').fill('¤');
    await page.getByLabel('Décimales').fill('2');
    await page.getByLabel('Justification').last().fill('Préparation de l’ouverture régionale');
    await page.getByRole('button', { name: 'Ajouter la devise' }).click();
    await expect(page.getByText(`Devise ${currency} ajoutée.`)).toBeVisible();

    await page.getByLabel('Code ISO (2 lettres)').fill(country);
    await page.getByLabel('Nom', { exact: true }).fill(`Pays test ${country}`);
    await page.getByLabel('Devise', { exact: true }).selectOption(currency);
    await page.getByLabel('Fuseau horaire').fill('Africa/Abidjan');
    await page.getByLabel('Indicatif téléphonique').fill('+999');
    await page.getByLabel('Justification').first().fill('Préparation de l’ouverture régionale');
    await page.getByRole('button', { name: 'Ajouter le pays' }).click();
    await expect(page.getByText(`Pays Pays test ${country} ajouté`)).toBeVisible();
    const row = page
      .getByTestId('countries')
      .getByRole('row')
      .filter({ hasText: `(${country})` });
    await expect(row).toContainText('fermé');
    await expect(row).toContainText(currency);
  });
});
