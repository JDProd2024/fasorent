/**
 * Amorçage : attribue un rôle de plateforme depuis le serveur (premier super administrateur).
 * Ensuite, les rôles s'attribuent par l'API (POST /admin/users/:id/roles), avec MFA et journal.
 * Usage : pnpm --filter @fasorent/api admin:grant-role -- +22670123456 super_admin "justification"
 */
import { ActorType, PrismaClient } from '@prisma/client';
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';

async function main(): Promise<void> {
  const [rawPhone, roleKey, ...why] = process.argv.slice(2);
  const justification = why.join(' ').trim();
  if (!rawPhone || !roleKey || justification.length < 10) {
    throw new Error('Usage : grant-role <téléphone> <rôle> <justification d’au moins 10 caractères>');
  }
  const phone = parsePhoneNumberFromString(rawPhone, 'BF')?.number;
  const prisma = new PrismaClient();
  try {
    const user = phone ? await prisma.user.findUnique({ where: { phone } }) : null;
    if (!user?.phoneVerifiedAt) throw new Error('Compte introuvable ou téléphone non vérifié');
    const role = await prisma.role.findUnique({ where: { key: roleKey } });
    if (!role) throw new Error(`Rôle inconnu : ${roleKey} (lancer db:seed ?)`);
    await prisma.$transaction(async (tx) => {
      await tx.userRole.upsert({
        where: { userId_roleId: { userId: user.id, roleId: role.id } },
        update: {},
        create: { userId: user.id, roleId: role.id },
      });
      await tx.auditLog.create({
        data: {
          event: 'role.granted_from_cli',
          actorType: ActorType.SYSTEM,
          resourceType: 'user',
          resourceId: user.id,
          metadata: { role: roleKey, justification, osUser: process.env.USER ?? null },
        },
      });
    });
    process.stdout.write(
      `Rôle ${roleKey} attribué à ${phone}.${role.requiresMfa ? ' Le compte devra activer le MFA pour l’exercer.' : ''}\n`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  process.stderr.write(`${e instanceof Error ? e.message : e}\n`);
  process.exitCode = 1;
});
