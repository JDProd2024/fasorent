import { Module } from '@nestjs/common';
import { BookingsModule } from '../bookings/bookings.module';
import { JobsService } from '../bookings/jobs.service';
import { FinanceModule } from '../finance/finance.module';
import { ListingsModule } from '../listings/listings.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { BillingService } from './billing.service';
import { ImportService } from './import.service';
import { AdminProController, ProController } from './pro.controller';
import { StatsService } from './stats.service';

@Module({
  imports: [BookingsModule, FinanceModule, ListingsModule, OrganizationsModule],
  controllers: [ProController, AdminProController],
  providers: [ImportService, BillingService, StatsService],
})
export class ProModule {
  constructor(jobs: JobsService, billing: BillingService) {
    jobs.register('Abonnements expirés', () => billing.expireDue());
  }
}
