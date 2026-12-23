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
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { requestMeta } from '../common/request-context';
import { AuthContext, AuthedRequest, CurrentAuth } from '../auth/decorators';
import {
  BlockDto,
  CreateAssetDto,
  InventoryLocationDto,
  MaintenanceDto,
  UpdateAssetDto,
} from '../listings/dto';
import { InventoryService } from './inventory.service';

const uuid = new ParseUUIDPipe({ version: '7' });

@ApiTags('inventaire')
@ApiBearerAuth()
@Controller()
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Get('listings/:id/assets')
  assets(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.inventory.assets(auth, id);
  }

  @Post('listings/:id/assets')
  createAsset(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: CreateAssetDto,
    @Req() req: AuthedRequest,
  ) {
    return this.inventory.createAsset(auth, id, dto, requestMeta(req));
  }

  @Get('listings/:id/blocks')
  blocks(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.inventory.blocks(auth, id);
  }

  @Post('listings/:id/blocks')
  @ApiOperation({ summary: 'Bloquer une période (une unité ou toutes)' })
  block(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: BlockDto,
    @Req() req: AuthedRequest,
  ) {
    return this.inventory.block(auth, id, dto, requestMeta(req));
  }

  @Delete('listings/:id/blocks/:blockId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeBlock(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Param('blockId', uuid) blockId: string,
    @Req() req: AuthedRequest,
  ) {
    await this.inventory.removeBlock(auth, id, blockId, requestMeta(req));
  }

  @Get('assets/:id')
  @ApiOperation({ summary: 'Unité : état, lieu, historique de maintenance, occupations à venir' })
  asset(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.inventory.asset(auth, id);
  }

  @Patch('assets/:id')
  updateAsset(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: UpdateAssetDto,
    @Req() req: AuthedRequest,
  ) {
    return this.inventory.updateAsset(auth, id, dto, requestMeta(req));
  }

  @Post('assets/:id/maintenance')
  @ApiOperation({ summary: 'Planifier une maintenance : l’unité devient indisponible sur la période' })
  maintenance(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: MaintenanceDto,
    @Req() req: AuthedRequest,
  ) {
    return this.inventory.maintenance(auth, id, dto, requestMeta(req));
  }

  @Get('inventory-locations')
  @ApiQuery({ name: 'organizationId', required: false })
  locations(
    @CurrentAuth() auth: AuthContext,
    @Query('organizationId', new ParseUUIDPipe({ optional: true })) organizationId?: string,
  ) {
    return this.inventory.locations(auth, organizationId);
  }

  @Post('inventory-locations')
  createLocation(@CurrentAuth() auth: AuthContext, @Body() dto: InventoryLocationDto) {
    return this.inventory.createLocation(auth, dto);
  }
}
