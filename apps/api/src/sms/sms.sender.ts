/**
 * Envoi de SMS derrière une interface (§11.4 : pas de couplage direct à un fournisseur).
 * Le prestataire réel sera branché après sélection (étape 5, onglet Prestataires).
 */
export interface SmsSender {
  send(to: string, text: string): Promise<void>;
}

export const SMS_SENDER = Symbol('SMS_SENDER');

/**
 * Développement et tests uniquement : la configuration interdit ce fournisseur en staging
 * et en production. Les messages sont gardés en mémoire pour que les tests lisent les codes.
 */
export class ConsoleSmsSender implements SmsSender {
  readonly sent: { to: string; text: string; at: Date }[] = [];

  async send(to: string, text: string): Promise<void> {
    this.sent.push({ to, text, at: new Date() });
    if (process.env.NODE_ENV === 'development') {
      process.stdout.write(`[sms:console] ${to} ← ${text}\n`);
    }
  }

  lastTo(to: string): string | undefined {
    for (let i = this.sent.length - 1; i >= 0; i--) if (this.sent[i]!.to === to) return this.sent[i]!.text;
    return undefined;
  }
}
