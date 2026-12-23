/**
 * Données de référence, idempotentes (relançables à chaque déploiement) :
 * devises, pays, rôles et permissions recopiés depuis @fasorent/types.
 * Usage : pnpm --filter @fasorent/api db:seed
 */
import { PrismaClient } from '@prisma/client';
import { PERMISSION_DESCRIPTIONS, ROLES } from '@fasorent/types';
import { seedBookingReference } from './booking-seed';
import { seedCatalog } from './catalog-seed';

export async function seed(prisma: PrismaClient): Promise<void> {
  await prisma.currency.upsert({
    where: { code: 'XOF' },
    update: {},
    create: { code: 'XOF', minorUnit: 0, symbol: 'FCFA' },
  });
  await prisma.country.upsert({
    where: { code: 'BF' },
    update: { isActive: true },
    create: {
      code: 'BF',
      name: 'Burkina Faso',
      currencyCode: 'XOF',
      timezone: 'Africa/Ouagadougou',
      phonePrefix: '+226',
      defaultLocale: 'fr',
      isActive: true,
    },
  });

  for (const [key, description] of Object.entries(PERMISSION_DESCRIPTIONS)) {
    await prisma.permission.upsert({ where: { key }, update: { description }, create: { key, description } });
  }
  const perms = new Map((await prisma.permission.findMany()).map((p) => [p.key, p.id]));

  for (const def of ROLES) {
    const role = await prisma.role.upsert({
      where: { key: def.key },
      update: { name: def.name, requiresMfa: def.requiresMfa, isSystem: true },
      create: { key: def.key, name: def.name, requiresMfa: def.requiresMfa, isSystem: true },
    });
    // La définition en code fait foi : on retire les permissions qui n'y figurent plus.
    const wanted = def.permissions.map((k) => perms.get(k)!);
    await prisma.rolePermission.deleteMany({ where: { roleId: role.id, permissionId: { notIn: wanted } } });
    await prisma.rolePermission.createMany({
      data: wanted.map((permissionId) => ({ roleId: role.id, permissionId })),
      skipDuplicates: true,
    });
  }

  await seedCatalog(prisma);
  await seedBookingReference(prisma);
}

if (require.main === module) {
  const prisma = new PrismaClient();
  seed(prisma)
    .then(() => process.stdout.write('Seed terminé.\n'))
    .catch((e) => {
      process.stderr.write(`${e instanceof Error ? e.stack : e}\n`);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
