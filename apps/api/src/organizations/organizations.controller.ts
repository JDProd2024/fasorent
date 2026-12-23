import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { requestMeta } from '../common/request-context';
import { AuthContext, AuthedRequest, CurrentAuth } from '../auth/decorators';
import { RequireVerifiedPhone } from '../rbac/decorators';
import { AddMemberDto, AgencyDto, UpdateAgencyDto, CreateOrganizationDto, UpdateMemberDto } from './dto';
import { OrganizationsService } from './organizations.service';

const uuid = new ParseUUIDPipe({ version: '7' });

@ApiTags('organizations')
@ApiBearerAuth()
@RequireVerifiedPhone()
@Controller('organizations')
export class OrganizationsController {
  constructor(private readonly orgs: OrganizationsService) {}

  @Post()
  @ApiOperation({
    summary: 'Créer une organisation (compte professionnel) ; le créateur en est propriétaire',
  })
  create(@CurrentAuth() auth: AuthContext, @Body() dto: CreateOrganizationDto, @Req() req: AuthedRequest) {
    return this.orgs.create(auth, dto, requestMeta(req));
  }

  @Get()
  @ApiOperation({ summary: 'Mes organisations' })
  list(@CurrentAuth() auth: AuthContext) {
    return this.orgs.listMine(auth.userId);
  }

  @Get(':id')
  get(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.orgs.get(auth, id);
  }

  @Get(':id/members')
  members(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.orgs.members(auth, id);
  }

  @Post(':id/members')
  @ApiOperation({ summary: 'Ajouter un collaborateur (propriétaire ou gestionnaire)' })
  addMember(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: AddMemberDto,
    @Req() req: AuthedRequest,
  ) {
    return this.orgs.addMember(auth, id, dto, requestMeta(req));
  }

  @Patch(':id/members/:userId')
  updateMember(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Param('userId', uuid) userId: string,
    @Body() dto: UpdateMemberDto,
    @Req() req: AuthedRequest,
  ) {
    return this.orgs.updateMember(auth, id, userId, dto.role, requestMeta(req), dto.agencyId);
  }

  @Delete(':id/members/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeMember(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Param('userId', uuid) userId: string,
    @Req() req: AuthedRequest,
  ) {
    await this.orgs.removeMember(auth, id, userId, requestMeta(req));
  }

  @Get(':id/agencies')
  agencies(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.orgs.agencies(auth, id);
  }

  @Post(':id/agencies')
  createAgency(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: AgencyDto,
    @Req() req: AuthedRequest,
  ) {
    return this.orgs.createAgency(auth, id, dto, requestMeta(req));
  }

  @Patch(':id/agencies/:agencyId')
  updateAgency(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Param('agencyId', uuid) agencyId: string,
    @Body() dto: UpdateAgencyDto,
  ) {
    return this.orgs.updateAgency(auth, id, agencyId, dto);
  }

  @Delete(':id/agencies/:agencyId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeAgency(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Param('agencyId', uuid) agencyId: string,
    @Req() req: AuthedRequest,
  ) {
    await this.orgs.removeAgency(auth, id, agencyId, requestMeta(req));
  }
}
