/**
 * Générateur PDF minimal (texte seul, Helvetica, encodage WinAnsi pour les accents français).
 * Suffisant pour un contrat lisible, imprimable et dont l'empreinte est stable : aucune date de
 * création n'est écrite dans le fichier, le même texte donne les mêmes octets.
 */
const PAGE_W = 595;
const PAGE_H = 842;
const MARGIN = 56;
const SIZE = 10;
const LEADING = 14;
const MAX_CHARS = 95;

function wrap(text: string): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    if (!para.trim()) {
      out.push('');
      continue;
    }
    let line = '';
    for (const word of para.split(/\s+/)) {
      if ((line + ' ' + word).trim().length > MAX_CHARS) {
        out.push(line);
        line = word;
      } else line = (line + ' ' + word).trim();
    }
    out.push(line);
  }
  return out;
}

function escape(s: string): Buffer {
  const bytes: number[] = [];
  for (const ch of s.normalize('NFC')) {
    let c = ch.codePointAt(0)!;
    if (ch === '’' || ch === '‘') c = 0x27;
    else if (ch === '«' || ch === '»') c = ch === '«' ? 0xab : 0xbb;
    else if (ch === '€') c = 0x80;
    else if (ch === '–' || ch === '—') c = 0x2d;
    else if (ch === '\u202f' || ch === '\u00a0') c = 0x20;
    else if (c > 0xff) c = 0x3f;
    if (c === 0x28 || c === 0x29 || c === 0x5c) bytes.push(0x5c);
    bytes.push(c);
  }
  return Buffer.from(bytes);
}

export function renderPdf(text: string): Buffer {
  const lines = wrap(text);
  const perPage = Math.floor((PAGE_H - 2 * MARGIN) / LEADING);
  const pages: string[][] = [];
  for (let i = 0; i < lines.length; i += perPage) pages.push(lines.slice(i, i + perPage));
  if (!pages.length) pages.push(['']);

  const objects: Buffer[] = [];
  const add = (b: Buffer | string) =>
    objects.push(Buffer.isBuffer(b) ? b : Buffer.from(b, 'latin1')) && objects.length;
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add(''); // pages, rempli plus bas
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const kids: number[] = [];
  for (const [i, page] of pages.entries()) {
    const parts: Buffer[] = [
      Buffer.from(`BT /F1 ${SIZE} Tf ${LEADING} TL ${MARGIN} ${PAGE_H - MARGIN} Td\n`, 'latin1'),
    ];
    for (const l of page) parts.push(Buffer.from('('), escape(l), Buffer.from(') Tj T*\n'));
    parts.push(
      Buffer.from(
        `ET\nBT /F1 8 Tf ${PAGE_W - MARGIN - 40} ${MARGIN / 2} Td (${i + 1}/${pages.length}) Tj ET\n`,
      ),
    );
    const stream = Buffer.concat(parts);
    const content = add(
      Buffer.concat([
        Buffer.from(`<< /Length ${stream.length} >>\nstream\n`),
        stream,
        Buffer.from('\nendstream'),
      ]),
    );
    kids.push(
      add(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${content} 0 R >>`,
      ),
    );
  }
  objects[1] = Buffer.from(
    `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`,
  );

  const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  let offset = chunks[0]!.length;
  const offsets: number[] = [];
  for (const [i, obj] of objects.entries()) {
    offsets.push(offset);
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), obj, Buffer.from('\nendobj\n')]);
    chunks.push(b);
    offset += b.length;
  }
  const xref = [
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`,
    ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`),
  ].join('');
  chunks.push(
    Buffer.from(
      `${xref}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`,
    ),
  );
  return Buffer.concat(chunks);
}
