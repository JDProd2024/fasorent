import { sniffMime } from './sniff';

describe('sniffMime', () => {
  it.each([
    [Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]), 'image/jpeg'],
    [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]), 'image/png'],
    [Buffer.from('RIFF\0\0\0\0WEBPVP8 '), 'image/webp'],
    [Buffer.from('%PDF-1.7\n'), 'application/pdf'],
    [Buffer.from('\0\0\0\x18ftypmp42\0\0'), 'video/mp4'],
  ])('reconnaît %#', (buf, mime) => expect(sniffMime(buf)).toBe(mime));

  it('refuse un exécutable ou un script déguisé', () => {
    expect(sniffMime(Buffer.from('MZ\x90\0'))).toBeNull();
    expect(sniffMime(Buffer.from('<?php echo 1; ?>'))).toBeNull();
    expect(sniffMime(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg">'))).toBeNull();
  });
});
