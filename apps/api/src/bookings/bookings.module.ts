import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CategoriesModule } from '../categories/categories.module';
import { ContractsService } from '../contracts/contracts.service';
import { ListingsModule } from '../listings/listings.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { RbacModule } from '../rbac/rbac.module';
import {
  AdminBookingsController,
  BookingsController,
  CalendarController,
  DeliveriesController,
} from './bookings.controller';
import { BookingsService } from './bookings.service';
import { CalendarService } from './calendar.service';
import { HandoversService } from './handovers.service';
import { JobsService } from './jobs.service';

@Module({
  imports: [AuthModule, CategoriesModule, ListingsModule, OrganizationsModule, RbacModule],
  controllers: [BookingsController, DeliveriesController, CalendarController, AdminBookingsController],
  providers: [BookingsService, ContractsService, HandoversService, CalendarService, JobsService],
  exports: [BookingsService, ContractsService, JobsService],
})
export class BookingsModule {}
