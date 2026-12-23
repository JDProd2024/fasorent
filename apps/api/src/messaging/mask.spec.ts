import { MASK, maskContacts } from './mask';

describe('masquage des coordonnées (A-23)', () => {
  it.each([
    'Appelle-moi au 70 12 34 56',
    'mon numéro : +226 70-12-34-56',
    'whatsapp 0022670123456',
    'écris à awa.ouedraogo@example.bf',
    'awa (at) example (dot) bf',
    'lien wa.me/22670123456',
    '70.12.34.56',
  ])('masque « %s »', (text) => {
    const r = maskContacts(text);
    expect(r.masked).toBe(true);
    expect(r.text).toContain(MASK);
    expect(r.text).not.toMatch(/\d{2}[\s.-]?\d{2}[\s.-]?\d{2}[\s.-]?\d{2}/);
  });

  it('laisse les montants, dates et quantités usuels', () => {
    for (const text of [
      'Prix : 25 000 F pour 3 jours',
      'Le 12/01 à 8 h',
      'Je prends 2 tentes et 150 chaises',
    ]) {
      expect(maskContacts(text)).toEqual({ text, masked: false });
    }
  });
});
