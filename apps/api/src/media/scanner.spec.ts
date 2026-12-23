import { createServer, Server } from 'node:net';
import { Readable } from 'node:stream';
import { ClamAvScanner } from './scanner';

/** Faux clamd : relit le flux INSTREAM et répond selon le contenu reçu. */
function fakeClamd(): Promise<{ server: Server; port: number; received: () => Buffer }> {
  let data = Buffer.alloc(0);
  const server = createServer((sock) => {
    let buf = Buffer.alloc(0);
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      const cmd = 'zINSTREAM\0';
      if (buf.length < cmd.length) return;
      let off = cmd.length;
      const chunks: Buffer[] = [];
      while (off + 4 <= buf.length) {
        const len = buf.readUInt32BE(off);
        if (len === 0) {
          data = Buffer.concat(chunks);
          sock.end(
            data.includes(Buffer.from('EICAR')) ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0',
          );
          return;
        }
        if (off + 4 + len > buf.length) return;
        chunks.push(buf.subarray(off + 4, off + 4 + len));
        off += 4 + len;
      }
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, port: (server.address() as { port: number }).port, received: () => data }),
    ),
  );
}

describe('ClamAvScanner (protocole INSTREAM)', () => {
  it('fichier propre puis fichier infecté', async () => {
    const { server, port, received } = await fakeClamd();
    const scanner = new ClamAvScanner('127.0.0.1', port, 5000);
    await expect(
      scanner.scan(Readable.from([Buffer.from('bonjour '), Buffer.from('FasoRent')])),
    ).resolves.toEqual({ clean: true });
    expect(received().toString()).toBe('bonjour FasoRent');
    await expect(scanner.scan(Readable.from([Buffer.from('X5O!P%@AP EICAR test')]))).resolves.toEqual({
      clean: false,
      signature: 'Eicar-Test-Signature',
    });
    server.close();
  });

  it('erreur si clamd est injoignable', async () => {
    await expect(
      new ClamAvScanner('127.0.0.1', 1, 1000).scan(Readable.from([Buffer.from('x')])),
    ).rejects.toThrow();
  });
});
