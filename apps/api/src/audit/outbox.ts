import { Prisma } from '@prisma/client';

/**
 * Outbox transactionnel : l'événement est écrit dans la même transaction que le changement d'état,
 * puis relayé vers la file par le worker (lot 3). Aucun événement perdu, aucun événement fantôme.
 */
export async function emitEvent(
  tx: Prisma.TransactionClient,
  event: { aggregateType: string; aggregateId: string; type: string; payload: Prisma.InputJsonValue },
): Promise<void> {
  await tx.outboxEvent.create({ data: event });
}
