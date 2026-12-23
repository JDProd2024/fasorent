import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorCode, Permission } from '@fasorent/types';
import { ApiError } from '../common/api-error';
import { AuthedRequest } from '../auth/decorators';
import { PrismaService } from '../prisma/prisma.service';
import { REQUIRE_VERIFIED_PHONE, REQUIRED_PERMISSIONS } from './decorators';
import { RbacService } from './rbac.service';

/**
 * Contrôle côté serveur de chaque opération (§2) : permissions de plateforme et MFA.
 * Le contrôle de propriété et d'appartenance à une organisation se fait dans les services,
 * qui connaissent la ressource (voir OrganizationsService.assertCapability).
 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly rbac: RbacService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (ctx.getType() !== 'http') return true;
    const targets = [ctx.getHandler(), ctx.getClass()];
    const required = this.reflector.getAllAndMerge<Permission[]>(REQUIRED_PERMISSIONS, targets) ?? [];
    const needsPhone = this.reflector.getAllAndOverride<boolean>(REQUIRE_VERIFIED_PHONE, targets) ?? false;
    if (!required.length && !needsPhone) return true;

    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (!req.auth) throw ApiError.unauthorized();
    if (needsPhone && !req.auth.phoneVerified)
      throw ApiError.forbidden(ErrorCode.PHONE_NOT_VERIFIED, 'Téléphone non vérifié');
    if (!required.length) return true;

    const access = await this.rbac.access(req.auth.userId);
    let mfaMissing = false;
    for (const p of required) {
      const r = this.rbac.check(access, p, req.auth.mfa);
      if (r === 'denied') throw ApiError.forbidden(ErrorCode.FORBIDDEN, 'Permission insuffisante');
      if (r === 'mfa') mfaMissing = true;
    }
    if (mfaMissing) {
      const user = await this.prisma.user.findUniqueOrThrow({
        where: { id: req.auth.userId },
        select: { mfaEnabledAt: true },
      });
      throw user.mfaEnabledAt
        ? ApiError.forbidden(ErrorCode.MFA_REQUIRED, 'Reconnectez-vous avec votre second facteur')
        : ApiError.forbidden(
            ErrorCode.MFA_ENROLLMENT_REQUIRED,
            'Activez le second facteur pour utiliser ce rôle',
          );
    }
    return true;
  }
}
