import { Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';

/**
 * Argon2id (§14.1), paramètres recommandés par l'OWASP (19 Mio, 2 itérations).
 * Un hachage factice permet de répondre en temps constant quand le compte n'existe pas.
 */
const OPTIONS = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

@Injectable()
export class PasswordService {
  private dummy?: Promise<string>;

  hash(password: string): Promise<string> {
    return argon2.hash(password, OPTIONS);
  }

  async verify(hash: string | null | undefined, password: string): Promise<boolean> {
    if (!hash) {
      this.dummy ??= argon2.hash('fasorent-dummy-password', OPTIONS);
      await argon2.verify(await this.dummy, password).catch(() => false);
      return false;
    }
    return argon2.verify(hash, password).catch(() => false);
  }
}
