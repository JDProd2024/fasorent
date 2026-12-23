import { Injectable } from '@nestjs/common';
import { VerificationKind } from '@prisma/client';
import { ApiError } from '../common/api-error';
import { RequestMeta } from '../common/request-context';
import { AuditService } from '../audit/audit.service';
import { AuthContext } from '../auth/decorators';
import { SessionService } from '../auth/session.service';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';
import { UpdateMeDto } from './dto';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  async me(auth: AuthContext) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: auth.userId },
      select: {
        id: true,
        phone: true,
        email: true,
        phoneVerifiedAt: true,
        emailVerifiedAt: true,
        locale: true,
        countryCode: true,
        createdAt: true,
        mfaEnabledAt: true,
        userProfile: {
          select: {
            displayName: true,
            firstName: true,
            lastName: true,
            bio: true,
            city: true,
            avatarMediaId: true,
          },
        },
        orgMemberships: {
          where: { removedAt: null },
          select: { role: true, organization: { select: { id: true, name: true } } },
        },
      },
    });
    const access = await this.rbac.access(auth.userId);
    const { mfaEnabledAt, orgMemberships, userProfile, ...rest } = user;
    return {
      ...rest,
      profile: userProfile,
      roles: access.roles.map((r) => r.key),
      permissions: [...access.grants.keys()].sort(),
      mfa: { enabled: mfaEnabledAt !== null, required: access.mfaRequired, session: auth.mfa },
      organizations: orgMemberships.map((m) => ({
        id: m.organization.id,
        name: m.organization.name,
        role: m.role,
      })),
    };
  }

  async updateMe(auth: AuthContext, dto: UpdateMeDto, meta: RequestMeta) {
    const { locale, ...profile } = dto;
    await this.prisma.$transaction(async (tx) => {
      if (locale) await tx.user.update({ where: { id: auth.userId }, data: { locale } });
      if (Object.keys(profile).length) {
        const clean = Object.fromEntries(
          Object.entries(profile).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]),
        );
        await tx.userProfile.update({ where: { userId: auth.userId }, data: clean });
      }
      await this.audit.log(
        {
          event: 'user.profile_updated',
          actorUserId: auth.userId,
          resourceType: 'user',
          resourceId: auth.userId,
          metadata: { fields: Object.keys(dto) },
        },
        meta,
        tx,
      );
    });
    return this.me(auth);
  }

  /** État de chaque vérification (dernière décision par type), §8.1. */
  async verification(auth: AuthContext) {
    const rows = await this.prisma.verification.findMany({
      where: { userId: auth.userId },
      orderBy: { createdAt: 'desc' },
      select: { kind: true, status: true, decidedAt: true, expiresAt: true, reason: true },
    });
    const latest = (kind: VerificationKind) =>
      rows.find((r) => r.kind === kind) ?? { kind, status: 'NOT_VERIFIED' as const };
    return { phone: latest('PHONE'), email: latest('EMAIL'), identity: latest('IDENTITY') };
  }

  async sessionsOf(auth: AuthContext) {
    const rows = await this.prisma.session.findMany({
      where: { userId: auth.userId, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, userAgent: true, ip: true, createdAt: true, expiresAt: true, mfaVerifiedAt: true },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((s) => ({ ...s, current: s.id === auth.sessionId }));
  }

  /** Contrôle de propriété : la session d'un autre compte répond 404. */
  async revokeSession(auth: AuthContext, sessionId: string, meta: RequestMeta): Promise<void> {
    const s = await this.prisma.session.findFirst({
      where: { id: sessionId, userId: auth.userId, revokedAt: null },
    });
    if (!s) throw ApiError.notFound('Session introuvable');
    await this.sessions.revoke(sessionId, 'user_revoked');
    await this.audit.log(
      {
        event: 'auth.session_revoked',
        actorUserId: auth.userId,
        resourceType: 'session',
        resourceId: sessionId,
      },
      meta,
    );
  }
}
