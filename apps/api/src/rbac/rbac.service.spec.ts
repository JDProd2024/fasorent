import { Permission } from '@fasorent/types';
import { RbacService, UserAccess } from './rbac.service';

const svc = new RbacService({} as never);

function access(roles: { key: string; requiresMfa: boolean; perms: string[] }[]): UserAccess {
  const grants = new Map<string, { role: string; requiresMfa: boolean }[]>();
  for (const r of roles)
    for (const p of r.perms)
      grants.set(p, [...(grants.get(p) ?? []), { role: r.key, requiresMfa: r.requiresMfa }]);
  return { roles, grants, mfaRequired: roles.some((r) => r.requiresMfa) };
}

describe('RbacService.check', () => {
  it('refuse une permission accordée par aucun rôle', () => {
    expect(svc.check(access([]), Permission.USERS_READ, true)).toBe('denied');
  });

  it('exige le MFA quand seuls des rôles MFA accordent la permission', () => {
    const a = access([{ key: 'finance_agent', requiresMfa: true, perms: [Permission.REFUNDS_APPROVE] }]);
    expect(svc.check(a, Permission.REFUNDS_APPROVE, false)).toBe('mfa');
    expect(svc.check(a, Permission.REFUNDS_APPROVE, true)).toBe('granted');
  });

  it('accorde sans MFA si un rôle sans MFA accorde aussi la permission', () => {
    const a = access([
      { key: 'admin', requiresMfa: true, perms: [Permission.USERS_READ] },
      { key: 'support', requiresMfa: false, perms: [Permission.USERS_READ] },
    ]);
    expect(svc.check(a, Permission.USERS_READ, false)).toBe('granted');
  });
});
