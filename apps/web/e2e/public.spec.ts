import { expect, test } from '@playwright/test';
import { expectNoHorizontalScroll } from './fixtures';

test.describe('REC-022 · pages publiques', () => {
  test('accueil, recherche sans accents, détail d’annonce et profil', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Louez');
    await expect(page.getByTestId('listing-card').first()).toBeVisible();
    await expectNoHorizontalScroll(page);

    await page.getByLabel('Que voulez-vous louer ?').fill('chapiteau');
    await page.getByRole('button', { name: 'Rechercher' }).click();
    await expect(page).toHaveURL(/recherche\?q=chapiteau/);
    const card = page.getByTestId('listing-card').filter({ hasText: 'Chapiteau 200 places' });
    await expect(card).toBeVisible();
    await expectNoHorizontalScroll(page);

    await card.click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Chapiteau 200 places');
    await expect(page.getByText('120 000 F CFA / jour')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Se connecter pour réserver' })).toBeVisible();
    await expectNoHorizontalScroll(page);
  });

  test('filtres : catégorie et ville', async ({ page }) => {
    await page.goto('/recherche?city=Bobo-Dioulasso');
    const titles = await page.getByTestId('listing-card').locator('h3').allTextContents();
    expect(titles.length).toBeGreaterThan(0);
    expect(titles).not.toContain('Bâche de réception 10 x 20 m');
  });

  test('profil public d’un propriétaire, sans numéro de téléphone', async ({ page }) => {
    await page.goto('/recherche?q=bache');
    await page.getByTestId('listing-card').filter({ hasText: 'Bâche de réception' }).click();
    await page.getByRole('link', { name: 'Awa Ouédraogo' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Awa Ouédraogo');
    await expect(page.locator('body')).not.toContainText('+226');
  });

  test('pages d’information et 404', async ({ page }) => {
    const pages: [string, string][] = [
      ['/faq', 'Questions fréquentes'],
      ['/conditions', 'Conditions générales d’utilisation'],
      ['/confidentialite', 'Politique de confidentialité'],
    ];
    for (const [path, title] of pages)
      await page.goto(path).then(() => expect(page.getByRole('heading', { level: 1 })).toHaveText(title));
    const r = await page.goto('/annonces/00000000-0000-7000-8000-000000000000');
    expect(r?.status()).toBe(404);
  });

  test('en-têtes de sécurité', async ({ request }) => {
    const r = await request.get('/');
    expect(r.headers()['x-frame-options']).toBe('DENY');
    expect(r.headers()['x-content-type-options']).toBe('nosniff');
    expect(r.headers()['x-powered-by']).toBeUndefined();
  });
});

test.describe('Sécurité (§14)', () => {
  test('en-têtes de sécurité du site', async ({ request }) => {
    const res = await request.get('/');
    const h = res.headers();
    expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(h['content-security-policy']).toContain("object-src 'none'");
    expect(h['x-frame-options']).toBe('DENY');
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['strict-transport-security']).toContain('max-age=');
    expect(h['x-powered-by']).toBeUndefined();
  });
});
