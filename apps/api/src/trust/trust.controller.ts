import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Permission } from '@fasorent/types';
import { JustifiedDto } from '../admin/dto';
import { requestMeta } from '../common/request-context';
import { AuthContext, AuthedRequest, CurrentAuth, Public } from '../auth/decorators';
import { RequirePermissions } from '../rbac/decorators';
import {
  DisputeDecisionDto,
  DisputeMessageDto,
  EvidenceDto,
  OpenDisputeDto,
  ReportDecisionDto,
  ReportDto,
  ReviewDto,
  ReviewVerificationDto,
  SubmitVerificationDto,
} from './dto';
import { DisputesService } from './disputes.service';
import { KycService } from './kyc.service';
import { ReportsService } from './reports.service';
import { ReviewsService } from './reviews.service';

const uuid = new ParseUUIDPipe({ version: '7' });

@ApiTags('avis')
@ApiBearerAuth()
@Controller()
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Post('bookings/:id/reviews')
  @ApiOperation({ summary: 'Donner son avis après une location terminée (double aveugle)' })
  create(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Body() dto: ReviewDto) {
    return this.reviews.create(auth, id, dto);
  }

  @Get('bookings/:id/reviews')
  forBooking(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.reviews.forBooking(auth, id);
  }

  @Public()
  @Get('users/:id/reviews')
  forUser(@Param('id', uuid) id: string) {
    return this.reviews.publicFor({ subjectUserId: id });
  }

  @Public()
  @Get('listings/:id/reviews')
  forListing(@Param('id', uuid) id: string) {
    return this.reviews.publicFor({ listingId: id });
  }
}

@ApiTags('signalements')
@ApiBearerAuth()
@Controller()
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Post('reports')
  create(@CurrentAuth() auth: AuthContext, @Body() dto: ReportDto) {
    return this.reports.create(auth, dto);
  }

  @Get('admin/reports')
  @RequirePermissions(Permission.REPORTS_HANDLE)
  queue(@Query('status') status?: string) {
    return this.reports.queue(status);
  }

  @Post('admin/reports/:id/decide')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.REPORTS_HANDLE)
  decide(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: ReportDecisionDto,
    @Req() req: AuthedRequest,
  ) {
    return this.reports.decide(auth, id, dto.action, dto.justification, requestMeta(req));
  }
}

@ApiTags('litiges')
@ApiBearerAuth()
@Controller()
export class DisputesController {
  constructor(private readonly disputes: DisputesService) {}

  @Post('bookings/:id/disputes')
  open(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: OpenDisputeDto,
    @Req() req: AuthedRequest,
  ) {
    return this.disputes.open(auth, id, dto, requestMeta(req));
  }

  @Get('disputes/:id')
  view(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.disputes.view(auth, id);
  }

  @Post('disputes/:id/evidence')
  evidence(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Body() dto: EvidenceDto) {
    return this.disputes.addEvidence(auth, id, dto);
  }

  @Post('disputes/:id/messages')
  message(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Body() dto: DisputeMessageDto) {
    return this.disputes.message(auth, id, dto);
  }

  @Get('admin/disputes')
  @RequirePermissions(Permission.DISPUTES_DECIDE)
  queue(@Query('status') status?: string) {
    return this.disputes.queue(status);
  }

  @Post('admin/disputes/:id/assign')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.DISPUTES_DECIDE)
  assign(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AuthedRequest) {
    return this.disputes.assign(auth, id, requestMeta(req));
  }

  @Post('admin/disputes/:id/request-info')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.DISPUTES_DECIDE)
  requestInfo(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: JustifiedDto,
    @Req() req: AuthedRequest,
  ) {
    return this.disputes.requestInfo(auth, id, dto.justification, requestMeta(req));
  }

  @Post('admin/disputes/:id/decide')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.DISPUTES_DECIDE)
  decide(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: DisputeDecisionDto,
    @Req() req: AuthedRequest,
  ) {
    return this.disputes.decide(auth, id, dto, requestMeta(req));
  }
}

@ApiTags('vérification')
@ApiBearerAuth()
@Controller()
export class KycController {
  constructor(private readonly kyc: KycService) {}

  @Post('verifications')
  @ApiOperation({ summary: 'Déposer un dossier de vérification d’identité ou d’entreprise' })
  submit(@CurrentAuth() auth: AuthContext, @Body() dto: SubmitVerificationDto, @Req() req: AuthedRequest) {
    return this.kyc.submit(auth, dto, requestMeta(req));
  }

  @Get('verifications/me')
  mine(@CurrentAuth() auth: AuthContext) {
    return this.kyc.mine(auth);
  }

  @Get('admin/verifications/queue')
  @RequirePermissions(Permission.VERIFICATIONS_REVIEW)
  queue() {
    return this.kyc.queue();
  }

  @Get('admin/verifications/:id')
  @RequirePermissions(Permission.VERIFICATIONS_REVIEW)
  detail(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AuthedRequest) {
    return this.kyc.detail(auth, id, requestMeta(req));
  }

  @Post('admin/verifications/:id/review')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(Permission.VERIFICATIONS_REVIEW)
  review(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() dto: ReviewVerificationDto,
    @Req() req: AuthedRequest,
  ) {
    return this.kyc.review(auth, id, dto, requestMeta(req));
  }
}
