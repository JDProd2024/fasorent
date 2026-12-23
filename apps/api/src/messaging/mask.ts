/**
 * Masquage des coordonnées avant confirmation de la réservation (A-23) : empêche le contournement
 * de la plateforme (et de ses garanties) en échangeant numéros et adresses dès le premier message.
 */
const EMAIL =
  /[A-Za-z0-9._%+-]+\s*(?:@|\(at\)|\[at\])\s*[A-Za-z0-9.-]+\s*(?:\.|\(dot\)|\[dot\])\s*[A-Za-z]{2,}/gi;
// 8 chiffres ou plus, éventuellement séparés par espaces, points, tirets ou précédés de +226 / 00226.
const PHONE = /(?:\+|00)?\d(?:[\s.\-/]?\d){7,}/g;
const LINKS = /\b(?:wa\.me|chat\.whatsapp\.com|t\.me)\/\S+/gi;

export const MASK = '[coordonnées masquées]';

export function maskContacts(text: string): { text: string; masked: boolean } {
  let masked = false;
  const out = text
    .replace(EMAIL, () => ((masked = true), MASK))
    .replace(LINKS, () => ((masked = true), MASK))
    .replace(PHONE, () => ((masked = true), MASK));
  return { text: out, masked };
}
