import { Injectable } from '@nestjs/common';
import { Permission } from '@fasorent/types';
import { PrismaService } from '../prisma/prisma.service';

export interface UserAccess {
  roles: { key: string; requiresMfa: boolean }[];
  /** Pour chaque permission, les rôles qui l'accordent et s'ils exigent le MFA. */
  grants: Map<string, { role: string; requiresMfa: boolean }[]>;
  mfaRequired: boolean;
}

@Injectable()
export class RbacService {
  constructor(private readonly prisma: PrismaService) {}

  async access(userId: string): Promise<UserAccess> {
    const rows = await this.prisma.userRole.findMany({
      where: { userId },
      select: {
        role: {
          select: {
            key: true,
            requiresMfa: true,
            rolePermissions: { select: { permission: { select: { key: true } } } },
          },
        },
      },
    });
    const grants = new Map<string, { role: string; requiresMfa: boolean }[]>();
    for (const { role } of rows) {
      for (const rp of role.rolePermissions) {
        const list = grants.get(rp.permission.key) ?? [];
        list.push({ role: role.key, requiresMfa: role.requiresMfa });
        grants.set(rp.permission.key, list);
      }
    }
    const roles = rows.map((r) => ({ key: r.role.key, requiresMfa: r.role.requiresMfa }));
    return { roles, grants, mfaRequired: roles.some((r) => r.requiresMfa) };
  }

  /**
   * Résultat d'une vérification de permission :
   * - "granted" : un rôle l'accorde et ses conditions de MFA sont remplies ;
   * - "mfa" : seuls des rôles exigeant le MFA l'accordent et la session n'est pas MFA ;
   * - "denied" : aucun rôle ne l'accorde.
   */
  check(access: UserAccess, permission: Permission, sessionMfa: boolean): 'granted' | 'mfa' | 'denied' {
    const grants = access.grants.get(permission);
    if (!grants?.length) return 'denied';
    if (sessionMfa || grants.some((g) => !g.requiresMfa)) return 'granted';
    return 'mfa';
  }
}
