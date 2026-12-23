import sharp from 'sharp';

/** Largeurs servies : vignette de liste et image de fiche (§15.1, LCP sur réseau mobile). */
export const VARIANT_WIDTHS = { w400: 400, w1200: 1200 } as const;
export type VariantName = keyof typeof VARIANT_WIDTHS;
export const VARIANT_MIMES = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * Dérivés WebP d'une photo publique. L'orientation EXIF est appliquée puis toutes les métadonnées sont
 * retirées (coordonnées GPS, appareil) : les dérivés ne révèlent pas le lieu de la prise de vue.
 * Jamais d'agrandissement ; au plus 40 millions de pixels décodés (bombe de décompression).
 */
export async function webpVariants(input: Buffer): Promise<Record<VariantName, Buffer>> {
  const out = {} as Record<VariantName, Buffer>;
  for (const [name, width] of Object.entries(VARIANT_WIDTHS) as [VariantName, number][]) {
    out[name] = await sharp(input, { limitInputPixels: 40_000_000, failOn: 'error' })
      .rotate()
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: 78, effort: 4 })
      .toBuffer();
  }
  return out;
}

export const variantKey = (storageKey: string, name: VariantName) => `${storageKey}.${name}.webp`;
