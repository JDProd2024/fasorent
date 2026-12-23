import sharp from 'sharp';
import { webpVariants } from './variants';

describe('webpVariants', () => {
  it('produit des WebP réduits, sans agrandir ni conserver les métadonnées', async () => {
    const jpeg = await sharp({ create: { width: 2000, height: 1500, channels: 3, background: '#0b6b3a' } })
      .withMetadata({ exif: { IFD0: { Make: 'Appareil', Copyright: 'secret' } } })
      .jpeg()
      .toBuffer();
    const v = await webpVariants(jpeg);
    const small = await sharp(v.w400).metadata();
    const large = await sharp(v.w1200).metadata();
    expect(small).toMatchObject({ format: 'webp', width: 400, height: 300 });
    expect(large).toMatchObject({ format: 'webp', width: 1200, height: 900 });
    expect(small.exif).toBeUndefined();
    expect(v.w400.length).toBeLessThan(jpeg.length);

    const tiny = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#fff' } })
      .png()
      .toBuffer();
    expect((await sharp((await webpVariants(tiny)).w1200).metadata()).width).toBe(300);
  });

  it('refuse un fichier qui n’est pas une image décodable', async () => {
    await expect(webpVariants(Buffer.from('pas une image'))).rejects.toThrow();
  });
});
