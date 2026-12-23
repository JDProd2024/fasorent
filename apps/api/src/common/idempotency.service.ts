import { createHash } from 'node:crypto';
import { Global, Injectable, Module } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ErrorCode } from '@fasorent/types';
import { ApiError } from './api-error';
import { PrismaService } from '../prisma/prisma.service';

const TTL_MS = 24 * 3600_000;

/**
 * Idempotence des opérations sensibles (§6.3, EX-29) : la même clé envoyée deux fois rejoue la
 * première réponse sans refaire l'opération ; une clé réutilisée pour une autre requête est refusée.
 * La clé est réservée avant l'exécution (clé primaire), ce qui sérialise deux envois simultanés.
 */
@Injectable()
export class IdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  async run<T>(
    key: string | undefined,
    userId: string,
    scope: string,
    request: unknown,
    fn: () => Promise<T>,
  ): Promise<T> {
    if (!key || !/^[A-Za-z0-9_-]{8,128}$/.test(key))
      throw ApiError.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'En-tête Idempotency-Key obligatoire (8 à 128 caractères alphanumériques)',
      );
    const id = `${userId}:${scope}:${key}`;
    const requestHash = createHash('sha256').update(stableJson(request)).digest('hex');
    await this.prisma.idempotencyKey.deleteMany({ where: { key: id, expiresAt: { lt: new Date() } } });
    try {
      await this.prisma.idempotencyKey.create({
        data: { key: id, userId, scope, requestHash, expiresAt: new Date(Date.now() + TTL_MS) },
      });
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== 'P2002') throw e;
      const existing = await this.prisma.idempotencyKey.findUnique({ where: { key: id } });
      if (!existing) return this.run(key, userId, scope, request, fn);
      if (existing.requestHash !== requestHash)
        throw ApiError.unprocessable(
          ErrorCode.IDEMPOTENCY_MISMATCH,
          'Cette clé d’idempotence a déjà servi pour une autre requête',
        );
      if (existing.responseStatus === null)
        throw ApiError.conflict(ErrorCode.CONFLICT, 'La même requête est déjà en cours de traitement');
      return existing.responseBody as T;
    }
    try {
      const result = await fn();
      await this.prisma.idempotencyKey.update({
        where: { key: id },
        data: { responseStatus: 200, responseBody: JSON.parse(stableJson(result)) as Prisma.InputJsonValue },
      });
      return result;
    } catch (e) {
      // Échec : la clé est libérée pour permettre un nouvel essai.
      await this.prisma.idempotencyKey.delete({ where: { key: id } }).catch(() => undefined);
      throw e;
    }
  }
}

export function stableJson(v: unknown): string {
  return JSON.stringify(v, (_k, val: unknown) => {
    if (typeof val === 'bigint') return Number(val);
    if (val && typeof val === 'object' && !Array.isArray(val) && !(val instanceof Date))
      return Object.fromEntries(Object.entries(val).sort(([a], [b]) => a.localeCompare(b)));
    return val;
  });
}

@Global()
@Module({ providers: [IdempotencyService], exports: [IdempotencyService] })
export class IdempotencyModule {}
