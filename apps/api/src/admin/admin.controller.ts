import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Permission } from '@fasorent/types';
import { requestMeta } from '../common/request-context';
import { AuthContext, AuthedRequest, CurrentAuth } from '../auth/decorators';
import { RequirePermissions } from '../rbac/decorators';
import { AdminService } from './admin.service';
import { AuditQuery, GrantRoleDto, JustifiedDto, SetStatusDto, UserSearchQuery } from './dto';

const uuid = new ParseUUIDPipe({ version: '7' });

@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('roles')
  @RequirePermissions(Permission.USERS_READ)
  @ApiOperation({ summary: 'Rôles de plateforme et leurs permissions' })
  roles() {
    return this.admin.roles();
  }

  @Get('users')
  @RequirePermissions(Permission.USERS_READ)
  users(@Query() q: UserSearchQuery) {
    return this.admin.searchUsers(q);
  }

  @Get('users/:id')
  @RequirePermissions(Permission.USERS_READ)
  user(@Param('id', uuid) id: string) {
    return this.admin.getUser(id);
  }

  @Patch('users/:id/status')
  @RequirePermissions(Permission.USERS_SUSPEND)
  @ApiOperation({ summary: 'Suspendre, fermer ou réactiver un compte (justification obligatoire)' })
  setStatus(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: SetStatusDto,
    @Req() req: AuthedRequest,
  ) {
    return this.admin.setStatus(auth, id, dto.status, dto.justification, requestMeta(req));
  }

  @Post('users/:id/roles')
  @RequirePermissions(Permission.ROLES_ASSIGN)
  @ApiOperation({ summary: 'Attribuer un rôle de plateforme (super administrateur, MFA, justification)' })
  grant(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: GrantRoleDto,
    @Req() req: AuthedRequest,
  ) {
    return this.admin.grantRole(auth, id, dto.role, dto.justification, requestMeta(req));
  }

  @Delete('users/:id/roles/:role')
  @RequirePermissions(Permission.ROLES_ASSIGN)
  @ApiOperation({ summary: 'Retirer un rôle de plateforme (justification dans le corps)' })
  revoke(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Param('role') role: string,
    @Body() dto: JustifiedDto,
    @Req() req: AuthedRequest,
  ) {
    return this.admin.revokeRole(auth, id, role, dto.justification, requestMeta(req));
  }

  @Post('users/:id/mfa/reset')
  @RequirePermissions(Permission.ROLES_ASSIGN)
  @ApiOperation({
    summary:
      'Réinitialiser le second facteur (téléphone perdu) : sessions coupées, réenrôlement à la connexion',
  })
  resetMfa(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: JustifiedDto,
    @Req() req: AuthedRequest,
  ) {
    return this.admin.resetMfa(auth, id, dto.justification, requestMeta(req));
  }

  @Get('audit-logs')
  @RequirePermissions(Permission.AUDIT_READ)
  auditLogs(@Query() q: AuditQuery) {
    return this.admin.auditLogs(q);
  }

  @Get('admin-actions')
  @RequirePermissions(Permission.AUDIT_READ)
  adminActions(@Query() q: AuditQuery) {
    return this.admin.adminActions(q);
  }
}
