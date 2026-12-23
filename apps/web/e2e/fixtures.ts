import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';

export const DEMO_PASSWORD = 'demo-fasorent-2027';
export const DEMO = { owner: '+22670000001', renter: '+22670000002', pro: '+22670000003' };

/** Dernier code SMS envoyé à ce numéro (fournisseur « console » de développement). */
export function lastSmsCode(phone: string): string {
  const log = readFileSync(process.env.API_LOG!, 'utf8');
  const lines = log.split('\n').filter((l) => l.includes(`[sms:console] ${phone}`));
  const m = lines.at(-1)?.match(/code de vérification est (\d{6})/);
  if (!m) throw new Error(`Aucun SMS pour ${phone}`);
  return m[1]!;
}

export function randomPhone(): string {
  return `+2267${Math.floor(1_000_000 + Math.random() * 8_999_999)}`;
}

export async function login(page: Page, phone: string, password = DEMO_PASSWORD) {
  await page.goto('/connexion');
  await page.getByLabel('Téléphone').fill(phone);
  await page.getByLabel('Mot de passe').fill(password);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page).toHaveURL(/\/compte/);
}

/** Aucune barre de défilement horizontale : la page tient dans la largeur de l'écran. */
export async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

export function isoDay(offset: number): string {
  const d = new Date(Date.now() + offset * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/** Petite image PNG valide (en-tête et dimensions), unique à chaque appel. */
export function png(width = 640, height = 480): Buffer {
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'latin1');
  ihdr.writeUInt32BE(width, 8);
  ihdr.writeUInt32BE(height, 12);
  ihdr.set([8, 2, 0, 0, 0], 16);
  const noise = Buffer.from(Array.from({ length: 64 }, () => Math.floor(Math.random() * 256)));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ihdr, noise]);
}
