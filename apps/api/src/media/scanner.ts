import { Socket } from 'node:net';
import { Readable } from 'node:stream';

/** Analyse antivirus (§14.1). Résultat : propre, ou infecté avec le nom de la signature. */
export interface MediaScanner {
  scan(stream: Readable): Promise<{ clean: true } | { clean: false; signature: string }>;
}

export const MEDIA_SCANNER = Symbol('MEDIA_SCANNER');

/** Développement et tests uniquement : la configuration l'interdit en staging et production. */
export class NoopScanner implements MediaScanner {
  async scan(stream: Readable) {
    stream.resume();
    return { clean: true as const };
  }
}

/**
 * Client clamd (protocole INSTREAM) : chaque bloc est précédé de sa taille sur 4 octets,
 * un bloc vide termine l'envoi ; clamd répond « stream: OK » ou « stream: <signature> FOUND ».
 */
export class ClamAvScanner implements MediaScanner {
  constructor(
    private readonly host: string,
    private readonly port: number,
    private readonly timeoutMs = 60_000,
  ) {}

  scan(stream: Readable): Promise<{ clean: true } | { clean: false; signature: string }> {
    return new Promise((resolvePromise, reject) => {
      const socket = new Socket();
      let reply = '';
      const fail = (e: Error) => {
        socket.destroy();
        stream.destroy();
        reject(e);
      };
      socket.setTimeout(this.timeoutMs, () => fail(new Error('clamd : délai dépassé')));
      socket.on('error', fail);
      socket.on('data', (d) => (reply += d.toString()));
      socket.on('end', () => {
        const text = reply.replace(/\0/g, '').trim();
        if (/: OK$/.test(text)) return resolvePromise({ clean: true });
        const m = text.match(/: (.+) FOUND$/);
        if (m) return resolvePromise({ clean: false, signature: m[1]! });
        reject(new Error(`clamd : réponse inattendue « ${text} »`));
      });
      socket.connect(this.port, this.host, async () => {
        try {
          socket.write('zINSTREAM\0');
          for await (const chunk of stream as AsyncIterable<Buffer>) {
            const len = Buffer.alloc(4);
            len.writeUInt32BE(chunk.length);
            socket.write(len);
            socket.write(chunk);
          }
          socket.end(Buffer.alloc(4));
        } catch (e) {
          fail(e as Error);
        }
      });
    });
  }
}
