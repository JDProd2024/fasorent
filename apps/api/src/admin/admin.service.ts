import { Injectable } from '@nestjs/common';
import { Prisma, UserStatus } from '@prisma/client';
import { ErrorCode, ROLES } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { RequestMeta } from '../common/request-context';
import { AuditService } from '../audit/audit.service';
import { emitEvent } from '../audit/outbox';
import { AuthContext } from '../auth/decorators';
import { SessionService } from '../auth/session.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuditQuery, UserSearchQuery } from './dto';

const USER_SUMMARY = {
  id: true,
  phone: true,
  email: true,
  status: true,
  phoneVerifiedAt: true,
  countryCode: true,
  createdAt: true,
  lastLoginAt: true,
  mfaEnabledAt: true,
  userProfile: { select: { displayName: true } },
  userRoles: { select: { role: { select: { key: true } } } },
} satisfies Prisma.UserSelect;

type UserSummary = Prisma.UserGetPayload<{ select: typeof USER_SUMMARY }>;

function summary(u: UserSummary) {
  const { userProfile, userRoles, mfaEnabledAt, ...rest } = u;
  return {
    ...rest,
    displayName: userProfile?.displayName ?? null,
    roles: userRoles.map((r) => r.role.key),
    mfaEnabled: mfaEnabledAt !== null,
  };
}

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  roles() {
    return ROLES.map(({ key, name, requiresMfa, permissions }) => ({ key, name, requiresMfa, permissions }));
  }

  async searchUsers(q: UserSearchQuery) {
    const term = q.q?.trim();
    const where: Prisma.UserWhereInput = term
      ? {
          OR: [
            { phone: { contains: term } },
            { email: { contains: term, mode: 'insensitive' } },
            { userProfile: { displayName: { contains: term, mode: 'insensitive' } } },
          ],
        }
      : {};
    const rows = await this.prisma.user.findMany({
      where: { ...where, ...(q.cursor ? { id: { lt: q.cursor } } : {}) },
      select: USER_SUMMARY,
      orderBy: { id: 'desc' },
      take: q.limit + 1,
    });
    return page(rows.map(summary), q.limit);
  }

  async getUser(id: string) {
    const u = await this.prisma.user.findUnique({ where: { id }, select: USER_SUMMARY });
    if (!u) throw ApiError.notFound('Utilisateur introuvable');
    return summary(u);
  }

  async grantRole(
    auth: AuthContext,
    userId: string,
    roleKey: string,
    justification: string,
    meta: RequestMeta,
  ) {
    this.assertNotSelf(auth, userId);
    await this.getUser(userId);
    const role = await this.prisma.role.findUnique({ where: { key: roleKey } });
    if (!role) throw ApiError.badRequest(ErrorCode.ROLE_UNKNOWN, 'Rôle inconnu (seed non exécuté ?)');
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.userRole.findUnique({
        where: { userId_roleId: { userId, roleId: role.id } },
      });
      if (existing) throw ApiError.conflict(ErrorCode.CONFLICT, 'Rôle déjà attribué');
      await tx.userRole.create({ data: { userId, roleId: role.id, grantedById: auth.userId } });
      await this.audit.adminAction(
        {
          actorUserId: auth.userId,
          action: 'role.grant',
          resourceType: 'user',
          resourceId: userId,
          justification,
          after: { role: roleKey },
        },
        meta,
        tx,
      );
    });
    return this.getUser(userId);
  }

  async revokeRole(
    auth: AuthContext,
    userId: string,
    roleKey: string,
    justification: string,
    meta: RequestMeta,
  ) {
    this.assertNotSelf(auth, userId);
    const role = await this.prisma.role.findUnique({ where: { key: roleKey } });
    if (!role) throw ApiError.badRequest(ErrorCode.ROLE_UNKNOWN, 'Rôle inconnu');
    await this.prisma.$transaction(async (tx) => {
      const r = await tx.userRole.deleteMany({ where: { userId, roleId: role.id } });
      if (r.count === 0) throw ApiError.notFound('Ce compte n’a pas ce rôle');
      await this.audit.adminAction(
        {
          actorUserId: auth.userId,
          action: 'role.revoke',
          resourceType: 'user',
          resourceId: userId,
          justification,
          before: { role: roleKey },
        },
        meta,
        tx,
      );
    });
    return this.getUser(userId);
  }

  /** Suspendre ou fermer un compte ferme toutes ses sessions immédiatement. */
  async setStatus(
    auth: AuthContext,
    userId: string,
    status: UserStatus,
    justification: string,
    meta: RequestMeta,
  ) {
    this.assertNotSelf(auth, userId);
    const before = await this.getUser(userId);
    if (before.status === status) return before;
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { status } });
      if (status !== 'ACTIVE') await this.sessions.revokeAll(userId, 'suspended', tx);
      await this.audit.adminAction(
        {
          actorUserId: auth.userId,
          action: 'user.status',
          resourceType: 'user',
          resourceId: userId,
          justification,
          before: { status: before.status },
          after: { status },
        },
        meta,
        tx,
      );
      await emitEvent(tx, {
        aggregateType: 'user',
        aggregateId: userId,
        type: 'user.status_changed',
        payload: { userId, from: before.status, to: status },
      });
    });
    return this.getUser(userId);
  }

  /** Téléphone d'authentification perdu : secret effacé, sessions révoquées, réenrôlement imposé. */
  async resetMfa(auth: AuthContext, userId: string, justification: string, meta: RequestMeta) {
    this.assertNotSelf(auth, userId);
    const before = await this.getUser(userId);
    await this.prisma.$transaction(async (tx) => {
      const u = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { mfaEnabledAt: true } });
      await tx.user.update({
        where: { id: userId },
        data: { mfaSecretEnc: null, mfaEnabledAt: null, mfaLastStep: null },
      });
      await this.sessions.revokeAll(userId, 'user_revoked', tx);
      await this.audit.adminAction(
        {
          actorUserId: auth.userId,
          action: 'user.mfa_reset',
          resourceType: 'user',
          resourceId: userId,
          justification,
          before: { mfaEnabled: u.mfaEnabledAt !== null },
          after: { mfaEnabled: false },
        },
        meta,
        tx,
      );
    });
    return before;
  }

  async auditLogs(q: AuditQuery) {
    const rows = await this.prisma.auditLog.findMany({
      where: { actorUserId: q.actorUserId, event: q.event, ...(q.cursor ? { id: { lt: q.cursor } } : {}) },
      orderBy: { id: 'desc' },
      take: q.limit + 1,
    });
    return page(rows, q.limit);
  }

  async adminActions(q: AuditQuery) {
    const rows = await this.prisma.adminAction.findMany({
      where: { actorUserId: q.actorUserId, action: q.event, ...(q.cursor ? { id: { lt: q.cursor } } : {}) },
      orderBy: { id: 'desc' },
      take: q.limit + 1,
    });
    return page(rows, q.limit);
  }

  /** Moindre privilège : personne ne modifie ses propres rôles ni son propre statut. */
  private assertNotSelf(auth: AuthContext, userId: string): void {
    if (auth.userId === userId)
      throw ApiError.forbidden(ErrorCode.CANNOT_MODIFY_SELF, 'Impossible de modifier son propre compte');
  }
}

/** Pagination par curseur sur les identifiants UUID v7 (triés dans le temps). */
function page<T extends { id: string }>(rows: T[], limit: number) {
  const items = rows.slice(0, limit);
  return { items, nextCursor: rows.length > limit ? (items.at(-1)?.id ?? null) : null };
}
