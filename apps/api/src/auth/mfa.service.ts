import { Inject, Injectable } from '@nestjs/common';
import { authenticator } from 'otplib';
import { decrypt, encrypt } from '../common/crypto';
import { ENV, Env } from '../config/env';

authenticator.options = { window: 1, step: 30, digits: 6 };

/** TOTP (RFC 6238) ; le secret est stocké chiffré en AES-256-GCM. */
@Injectable()
export class MfaService {
  constructor(@Inject(ENV) private readonly env: Env) {}

  newSecret(): { secret: string; encrypted: string } {
    const secret = authenticator.generateSecret(20);
    return { secret, encrypted: encrypt(this.env.MFA_ENCRYPTION_KEY, secret) };
  }

  otpauthUrl(secret: string, accountLabel: string): string {
    return authenticator.keyuri(accountLabel, 'FasoRent', secret);
  }

  /**
   * Renvoie le pas TOTP accepté, ou null. Un pas inférieur ou égal au dernier accepté est refusé :
   * un code intercepté ne peut pas être rejoué dans sa fenêtre de validité.
   */
  verify(encryptedSecret: string, code: string, lastStep: number | null): number | null {
    if (!/^\d{6}$/.test(code)) return null;
    const secret = decrypt(this.env.MFA_ENCRYPTION_KEY, encryptedSecret);
    const delta = authenticator.checkDelta(code, secret);
    if (delta === null) return null;
    const step = Math.floor(Date.now() / 1000 / 30) + delta;
    if (lastStep !== null && step <= lastStep) return null;
    return step;
  }
}
