import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { BookingsModule } from '../bookings/bookings.module';
import { JobsService } from '../bookings/jobs.service';
import { NotificationsService } from '../notifications/notifications.service';
import { FinanceModule } from '../finance/finance.module';
import { ListingsModule } from '../listings/listings.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { RbacModule } from '../rbac/rbac.module';
import { DisputesService } from './disputes.service';
import { KycService } from './kyc.service';
import { ReportsService } from './reports.service';
import { ReviewsService } from './reviews.service';
import { DisputesController, KycController, ReportsController, ReviewsController } from './trust.controller';

@Module({
  imports: [AdminModule, BookingsModule, FinanceModule, ListingsModule, OrganizationsModule, RbacModule],
  controllers: [ReviewsController, ReportsController, DisputesController, KycController],
  providers: [ReviewsService, ReportsService, DisputesService, KycService],
  exports: [ReviewsService, KycService],
})
export class TrustModule {
  constructor(
    jobs: JobsService,
    reviews: ReviewsService,
    kyc: KycService,
    notifications: NotificationsService,
  ) {
    jobs.register('Avis publiés en fin de délai', () => reviews.publishDue());
    jobs.register('Pièces KYC purgées', () => kyc.purgeDue());
    // En dernier : les événements produits par les tâches précédentes partent au même passage.
    jobs.register('Événements notifiés', () => notifications.dispatch());
  }
}
