import { Body, Controller, Get, Post, Query, Req, ParseUUIDPipe } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { ErrorCode, Permission } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { requestMeta } from '../common/request-context';
import { AuditService } from '../audit/audit.service';
import { AuthContext, AuthedRequest, CurrentAuth } from '../auth/decorators';
import { PrismaService } from '../prisma/prisma.service';
import { RequirePermissions } from '../rbac/decorators';
import { VerificationDecisionDto } from './dto';

/**
 * Revue manuelle des vérifications d'identité et d'entreprise (back-office). Le prestataire KYC
 * (Smile ID proposé) viendra au lot 7 ; d'ici là, et ensuite en secours, la décision est humaine,
 * justifiée et journalisée.
 */
@ApiTags('admin')
@ApiBearerAuth()
@RequirePermissions(Permission.VERIFICATIONS_REVIEW)
@Controller('admin/verifications')
export class VerificationsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Post()
  @ApiOperation({ summary: 'Enregistrer une décision de vérification (identité ou entreprise)' })
  async decide(
    @CurrentAuth() auth: AuthContext,
    @Body() dto: VerificationDecisionDto,
    @Req() req: AuthedRequest,
  ) {
    if (Boolean(dto.userId) === Boolean(dto.organizationId))
      throw ApiError.badRequest(ErrorCode.VALIDATION_FAILED, 'userId ou organizationId, l’un des deux');
    if ((dto.kind === 'IDENTITY') !== Boolean(dto.userId))
      throw ApiError.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'IDENTITY pour une personne, BUSINESS pour une organisation',
      );
    if (dto.userId === auth.userId)
      throw ApiError.forbidden(ErrorCode.CANNOT_MODIFY_SELF, 'Impossible de valider sa propre identité');
    const subject = dto.userId
      ? await this.prisma.user.findFirst({ where: { id: dto.userId, deletedAt: null } })
      : await this.prisma.organization.findFirst({ where: { id: dto.organizationId, deletedAt: null } });
    if (!subject) throw ApiError.notFound();
    return this.prisma.$transaction(async (tx) => {
      const v = await tx.verification.create({
        data: {
          kind: dto.kind,
          status: dto.status,
          userId: dto.userId,
          organizationId: dto.organizationId,
          providerKey: 'manual',
          reviewedById: auth.userId,
          reason: dto.justification,
          decidedAt: new Date(),
          expiresAt: dto.expiresAt ? new Date(dto.expiresAt) : undefined,
        },
      });
      await this.audit.adminAction(
        {
          actorUserId: auth.userId,
          action: 'verification.decide',
          resourceType: dto.userId ? 'user' : 'organization',
          resourceId: dto.userId ?? dto.organizationId,
          justification: dto.justification,
          after: { kind: dto.kind, status: dto.status },
        },
        requestMeta(req),
        tx,
      );
      return v;
    });
  }

  @Get()
  @ApiQuery({ name: 'userId', required: false })
  @ApiQuery({ name: 'organizationId', required: false })
  list(
    @Query('userId', new ParseUUIDPipe({ optional: true })) userId?: string,
    @Query('organizationId', new ParseUUIDPipe({ optional: true })) organizationId?: string,
  ) {
    if (!userId && !organizationId)
      throw ApiError.badRequest(ErrorCode.VALIDATION_FAILED, 'userId ou organizationId requis');
    return this.prisma.verification.findMany({
      where: { userId, organizationId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }
}
