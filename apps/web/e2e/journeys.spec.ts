import { expect, test } from '@playwright/test';
import { DEMO, expectNoHorizontalScroll, isoDay, lastSmsCode, login, png, randomPhone } from './fixtures';

test.describe('REC-022 · parcours connectés', () => {
  test('inscription avec code SMS, puis espace personnel', async ({ page }) => {
    const phone = randomPhone();
    await page.goto('/inscription');
    await page.getByLabel('Nom affiché').fill('Testeur Web');
    await page.getByLabel('Téléphone').fill(phone);
    await page.getByLabel('Mot de passe').fill('mot-de-passe-solide-2027');
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Continuer' }).click();
    await expect(page.getByRole('heading', { name: 'Vérifiez votre téléphone' })).toBeVisible();
    await page.getByLabel('Code reçu').fill(lastSmsCode(phone));
    await page.getByRole('button', { name: 'Valider' }).click();
    await expect(page.getByRole('heading', { name: 'Bonjour Testeur Web' })).toBeVisible();
    await expectNoHorizontalScroll(page);
  });

  test('l’espace personnel exige une connexion et revient à la page demandée', async ({ page }) => {
    await page.goto('/compte/reservations');
    await expect(page).toHaveURL(/\/connexion\?suite=%2Fcompte%2Freservations/);
    await page.getByLabel('Téléphone').fill(DEMO.renter);
    await page.getByLabel('Mot de passe').fill('demo-fasorent-2027');
    await page.getByRole('button', { name: 'Se connecter' }).click();
    await expect(page).toHaveURL(/\/compte\/reservations$/);
  });

  test('mauvais mot de passe : message clair', async ({ page }) => {
    await page.goto('/connexion');
    await page.getByLabel('Téléphone').fill(DEMO.renter);
    await page.getByLabel('Mot de passe').fill('pas-le-bon-mot-de-passe');
    await page.getByRole('button', { name: 'Se connecter' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page).toHaveURL(/\/connexion/);
  });

  test('locataire : devis calculé par le serveur, réservation, paiement lancé', async ({ page }, info) => {
    await login(page, DEMO.renter);
    await page.goto('/recherche?q=chaises');
    await page.getByTestId('listing-card').filter({ hasText: 'Lot de 100 chaises' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lot de 100 chaises plastiques');
    // Dates différentes par projet pour ne pas épuiser le stock entre deux exécutions.
    const offset = 30 + (info.project.name === 'mobile' ? 0 : 3) + Math.floor(Math.random() * 200) * 6;
    await page.getByLabel('Du', { exact: true }).fill(isoDay(offset));
    await page.getByLabel('Au', { exact: true }).fill(isoDay(offset + 2));
    await page.getByRole('button', { name: 'Voir le prix' }).click();
    // 2 jours × 10 000 = 20 000 + 5 % de frais de service = 21 000.
    await expect(page.getByTestId('quote-total')).toHaveText(/21\s000 F CFA/);
    await page.getByRole('button', { name: 'Réserver' }).click();
    await expect(page).toHaveURL(/\/compte\/reservations\/[0-9a-f-]{36}/);
    await expect(page.getByTestId('booking-status')).toHaveText('Paiement attendu');
    await page.getByRole('button', { name: /^Payer/ }).click();
    await expect(page.getByText('Paiement lancé')).toBeVisible();
    await expectNoHorizontalScroll(page);
  });

  test('propriétaire : brouillon puis envoi en modération', async ({ page }) => {
    await login(page, DEMO.owner);
    await page.goto('/compte/annonces/nouvelle');
    const title = `Groupe électrogène ${Date.now().toString(36)}`;
    await page.getByLabel('Catégorie').selectOption({ label: 'Agriculture et irrigation' });
    await page.getByLabel('Titre').fill(title);
    await page.getByLabel('Description').fill('Groupe électrogène 5 kVA, démarrage électrique, plein fait.');
    await page.getByLabel('Prix (F CFA)').fill('15000');
    await page
      .getByLabel('Photos')
      .setInputFiles({ name: 'groupe.png', mimeType: 'image/png', buffer: png() });
    await page.getByRole('button', { name: 'Enregistrer le brouillon' }).click();
    await expect(page).toHaveURL(/\/compte\/annonces$/);
    const row = page.getByRole('row').filter({ hasText: title });
    await expect(row).toContainText('Brouillon');
    await row.getByRole('button', { name: 'Soumettre' }).click();
    await expect(row).toContainText('Soumise');
  });
});
