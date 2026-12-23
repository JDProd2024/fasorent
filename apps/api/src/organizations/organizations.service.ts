import { Injectable } from '@nestjs/common';
import { OrgRole, Prisma } from '@prisma/client';
import { ErrorCode, ORG_ROLE_CAPABILITIES, OrgCapability, Permission } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { parsePhone } from '../common/phone';
import { RequestMeta } from '../common/request-context';
import { AuditService } from '../audit/audit.service';
import { AuthContext } from '../auth/decorators';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';
import { AddMemberDto, CreateOrganizationDto } from './dto';

const MEMBER_SELECT = {
  role: true,
  agencyId: true,
  joinedAt: true,
  user: { select: { id: true, userProfile: { select: { displayName: true } } } },
} satisfies Prisma.OrganizationMemberSelect;

/**
 * Comptes professionnels (§9.1). Les droits sur une organisation viennent de l'appartenance
 * (OrgRole → capacités) ; un administrateur FasoRent peut lire grâce à organizations.read_all.
 * Une ressource d'une organisation dont on n'est pas membre répond 404 : on ne révèle pas son existence.
 */
@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
  ) {}

  async create(auth: AuthContext, dto: CreateOrganizationDto, meta: RequestMeta) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: auth.userId },
      select: { countryCode: true },
    });
    return this.prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({
        data: {
          name: dto.name.trim(),
          legalName: dto.legalName?.trim(),
          registrationNumber: dto.registrationNumber?.trim(),
          countryCode: user.countryCode,
          organizationMembers: { create: { userId: auth.userId, role: OrgRole.OWNER } },
        },
      });
      await this.audit.log(
        {
          event: 'organization.created',
          actorUserId: auth.userId,
          resourceType: 'organization',
          resourceId: org.id,
        },
        meta,
        tx,
      );
      return { ...org, myRole: OrgRole.OWNER };
    });
  }

  async listMine(userId: string) {
    const rows = await this.prisma.organizationMember.findMany({
      where: { userId, removedAt: null, organization: { deletedAt: null } },
      select: { role: true, organization: true },
      orderBy: { joinedAt: 'asc' },
    });
    return rows.map((r) => ({ ...r.organization, myRole: r.role }));
  }

  async get(auth: AuthContext, orgId: string) {
    const role = await this.assertCapability(
      auth,
      orgId,
      OrgCapability.VIEW,
      Permission.ORGANIZATIONS_READ_ALL,
    );
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
    return { ...org, myRole: role };
  }

  async members(auth: AuthContext, orgId: string) {
    await this.assertCapability(auth, orgId, OrgCapability.VIEW, Permission.ORGANIZATIONS_READ_ALL);
    const rows = await this.prisma.organizationMember.findMany({
      where: { organizationId: orgId, removedAt: null },
      select: MEMBER_SELECT,
      orderBy: { joinedAt: 'asc' },
    });
    return rows.map(toMember);
  }

  async addMember(auth: AuthContext, orgId: string, dto: AddMemberDto, meta: RequestMeta) {
    const myRole = await this.assertCapability(auth, orgId, OrgCapability.MANAGE_MEMBERS);
    this.assertCanGrant(myRole, dto.role);
    if (dto.agencyId) await this.agency(orgId, dto.agencyId);
    const { e164 } = parsePhone(dto.phone);
    const target = await this.prisma.user.findUnique({
      where: { phone: e164 },
      select: { id: true, phoneVerifiedAt: true, status: true },
    });
    if (!target?.phoneVerifiedAt || target.status !== 'ACTIVE')
      throw ApiError.notFound('Aucun compte actif et vérifié pour ce numéro');

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId: orgId, userId: target.id } },
      });
      if (existing && !existing.removedAt)
        throw ApiError.conflict(ErrorCode.CONFLICT, 'Déjà membre de cette organisation');
      const member = await tx.organizationMember.upsert({
        where: { organizationId_userId: { organizationId: orgId, userId: target.id } },
        update: {
          role: dto.role,
          agencyId: dto.agencyId ?? null,
          removedAt: null,
          invitedById: auth.userId,
          joinedAt: new Date(),
        },
        create: {
          organizationId: orgId,
          userId: target.id,
          role: dto.role,
          agencyId: dto.agencyId,
          invitedById: auth.userId,
        },
        select: MEMBER_SELECT,
      });
      await this.audit.log(
        {
          event: 'organization.member_added',
          actorUserId: auth.userId,
          resourceType: 'organization',
          resourceId: orgId,
          metadata: { userId: target.id, role: dto.role },
        },
        meta,
        tx,
      );
      return toMember(member);
    });
  }

  async updateMember(
    auth: AuthContext,
    orgId: string,
    userId: string,
    role: OrgRole,
    meta: RequestMeta,
    agencyId?: string | null,
  ) {
    const myRole = await this.assertCapability(auth, orgId, OrgCapability.MANAGE_MEMBERS);
    if (agencyId) await this.agency(orgId, agencyId);
    return this.prisma.$transaction(async (tx) => {
      const member = await this.activeMember(tx, orgId, userId);
      this.assertCanGrant(myRole, member.role);
      this.assertCanGrant(myRole, role);
      if (member.role === OrgRole.OWNER && role !== OrgRole.OWNER) await this.assertNotLastOwner(tx, orgId);
      const updated = await tx.organizationMember.update({
        where: { organizationId_userId: { organizationId: orgId, userId } },
        data: { role, ...(agencyId !== undefined ? { agencyId } : {}) },
        select: MEMBER_SELECT,
      });
      await this.audit.log(
        {
          event: 'organization.member_role_changed',
          actorUserId: auth.userId,
          resourceType: 'organization',
          resourceId: orgId,
          metadata: { userId, from: member.role, to: role, agencyId },
        },
        meta,
        tx,
      );
      return toMember(updated);
    });
  }

  /** Retirer un membre ; un membre peut aussi quitter l'organisation de lui-même. */
  async removeMember(auth: AuthContext, orgId: string, userId: string, meta: RequestMeta): Promise<void> {
    const self = userId === auth.userId;
    const myRole = await this.assertCapability(
      auth,
      orgId,
      self ? OrgCapability.VIEW : OrgCapability.MANAGE_MEMBERS,
    );
    await this.prisma.$transaction(async (tx) => {
      const member = await this.activeMember(tx, orgId, userId);
      if (!self) this.assertCanGrant(myRole, member.role);
      if (member.role === OrgRole.OWNER) await this.assertNotLastOwner(tx, orgId);
      await tx.organizationMember.update({
        where: { organizationId_userId: { organizationId: orgId, userId } },
        data: { removedAt: new Date() },
      });
      await this.audit.log(
        {
          event: self ? 'organization.member_left' : 'organization.member_removed',
          actorUserId: auth.userId,
          resourceType: 'organization',
          resourceId: orgId,
          metadata: { userId },
        },
        meta,
        tx,
      );
    });
  }

  /**
   * Vérifie qu'un utilisateur a une capacité sur l'organisation. Renvoie son rôle (null s'il
   * n'accède qu'au titre d'une permission de plateforme). Non-membre : 404, pas 403.
   */
  async assertCapability(
    auth: AuthContext,
    orgId: string,
    capability: OrgCapability,
    platformOverride?: Permission,
  ): Promise<OrgRole | null> {
    return (await this.access(auth, orgId, capability, platformOverride)).role;
  }

  /** Rôle et agence de rattachement (null : toute l'organisation). Mêmes refus qu'assertCapability. */
  async access(
    auth: AuthContext,
    orgId: string,
    capability: OrgCapability,
    platformOverride?: Permission,
  ): Promise<{ role: OrgRole | null; agencyId: string | null }> {
    const org = await this.prisma.organization.findFirst({
      where: { id: orgId, deletedAt: null },
      select: { id: true },
    });
    const member = org
      ? await this.prisma.organizationMember.findFirst({
          where: { organizationId: orgId, userId: auth.userId, removedAt: null },
          select: { role: true, agencyId: true },
        })
      : null;
    if (member) {
      if (ORG_ROLE_CAPABILITIES[member.role].includes(capability)) return member;
      throw ApiError.forbidden(ErrorCode.FORBIDDEN, 'Votre rôle dans cette organisation ne le permet pas');
    }
    if (org && platformOverride) {
      const access = await this.rbac.access(auth.userId);
      const r = this.rbac.check(access, platformOverride, auth.mfa);
      if (r === 'granted') return { role: null, agencyId: null };
      if (r === 'mfa') throw ApiError.forbidden(ErrorCode.MFA_REQUIRED, 'Second facteur requis');
    }
    throw ApiError.notFound('Organisation introuvable');
  }

  /**
   * Membre rattaché à une agence (§9.1) : il n'agit que sur les ressources de son agence.
   * Renvoie l'agence à appliquer (celle du membre, ou celle demandée pour un membre non restreint).
   */
  async assertAgency(
    auth: AuthContext,
    orgId: string,
    capability: OrgCapability,
    agencyId: string | null | undefined,
  ): Promise<{ role: OrgRole | null; agencyId: string | null }> {
    const a = await this.access(auth, orgId, capability);
    if (a.agencyId && agencyId !== undefined && agencyId !== a.agencyId)
      throw ApiError.forbidden(ErrorCode.FORBIDDEN, 'Hors du périmètre de votre agence');
    return { role: a.role, agencyId: a.agencyId ?? agencyId ?? null };
  }

  // ─────────────────────────── agences ───────────────────────────

  async agencies(auth: AuthContext, orgId: string) {
    await this.assertCapability(auth, orgId, OrgCapability.VIEW);
    return this.prisma.agency.findMany({
      where: { organizationId: orgId, deletedAt: null },
      orderBy: { name: 'asc' },
    });
  }

  async createAgency(
    auth: AuthContext,
    orgId: string,
    dto: { name: string; city?: string; address?: string },
    meta: RequestMeta,
  ) {
    await this.assertCapability(auth, orgId, OrgCapability.MANAGE_SETTINGS);
    const a = await this.prisma.agency.create({ data: { organizationId: orgId, ...dto } });
    await this.audit.log(
      {
        event: 'organization.agency_created',
        actorUserId: auth.userId,
        resourceType: 'organization',
        resourceId: orgId,
        metadata: { agencyId: a.id },
      },
      meta,
    );
    return a;
  }

  async updateAgency(
    auth: AuthContext,
    orgId: string,
    agencyId: string,
    dto: { name?: string; city?: string; address?: string },
  ) {
    await this.assertCapability(auth, orgId, OrgCapability.MANAGE_SETTINGS);
    await this.agency(orgId, agencyId);
    return this.prisma.agency.update({ where: { id: agencyId }, data: dto });
  }

  async removeAgency(auth: AuthContext, orgId: string, agencyId: string, meta: RequestMeta): Promise<void> {
    await this.assertCapability(auth, orgId, OrgCapability.MANAGE_SETTINGS);
    await this.agency(orgId, agencyId);
    const busy = await this.prisma.listing.count({
      where: { agencyId, deletedAt: null, status: { notIn: ['ARCHIVED'] } },
    });
    if (busy)
      throw ApiError.conflict(ErrorCode.CONFLICT, 'Agence encore utilisée par des annonces', {
        listings: busy,
      });
    await this.prisma.$transaction([
      this.prisma.organizationMember.updateMany({ where: { agencyId }, data: { agencyId: null } }),
      this.prisma.agency.update({ where: { id: agencyId }, data: { deletedAt: new Date() } }),
    ]);
    await this.audit.log(
      {
        event: 'organization.agency_removed',
        actorUserId: auth.userId,
        resourceType: 'organization',
        resourceId: orgId,
        metadata: { agencyId },
      },
      meta,
    );
  }

  /** Agence active de l'organisation, 422 sinon. */
  async agency(orgId: string, agencyId: string) {
    const a = await this.prisma.agency.findFirst({
      where: { id: agencyId, organizationId: orgId, deletedAt: null },
    });
    if (!a)
      throw ApiError.unprocessable(ErrorCode.VALIDATION_FAILED, 'Agence inconnue dans cette organisation');
    return a;
  }

  /** Seul un propriétaire attribue ou modifie le rôle OWNER. */
  private assertCanGrant(actorRole: OrgRole | null, role: OrgRole): void {
    if (role === OrgRole.OWNER && actorRole !== OrgRole.OWNER) {
      throw ApiError.forbidden(ErrorCode.FORBIDDEN, 'Seul un propriétaire peut gérer le rôle propriétaire');
    }
  }

  private async activeMember(tx: Prisma.TransactionClient, orgId: string, userId: string) {
    const m = await tx.organizationMember.findFirst({
      where: { organizationId: orgId, userId, removedAt: null },
    });
    if (!m) throw ApiError.notFound('Membre introuvable');
    return m;
  }

  private async assertNotLastOwner(tx: Prisma.TransactionClient, orgId: string): Promise<void> {
    // Verrou sur les propriétaires pour que deux retraits simultanés ne laissent pas l'organisation orpheline.
    const owners = await tx.$queryRaw<{ userId: string }[]>`
      SELECT "userId" FROM organization_members
      WHERE "organizationId" = ${orgId}::uuid AND role = 'OWNER' AND "removedAt" IS NULL
      FOR UPDATE`;
    if (owners.length <= 1)
      throw ApiError.conflict(ErrorCode.LAST_OWNER, 'L’organisation doit garder au moins un propriétaire');
  }
}

function toMember(m: Prisma.OrganizationMemberGetPayload<{ select: typeof MEMBER_SELECT }>) {
  return {
    userId: m.user.id,
    displayName: m.user.userProfile?.displayName ?? null,
    role: m.role,
    agencyId: m.agencyId,
    joinedAt: m.joinedAt,
  };
}
