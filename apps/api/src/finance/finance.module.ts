import { Module } from '@nestjs/common';
import { BookingsModule } from '../bookings/bookings.module';
import { ENV, Env } from '../config/env';
import { OrganizationsModule } from '../organizations/organizations.module';
import { AdminFinanceController, PaymentsController, PayoutsController } from './finance.controller';
import { LedgerService } from './ledger.service';
import { PaymentsService } from './payments.service';
import { PayoutsService } from './payouts.service';
import { PAYMENT_PROVIDER, SandboxProvider } from './provider';

@Module({
  imports: [BookingsModule, OrganizationsModule],
  controllers: [PaymentsController, PayoutsController, AdminFinanceController],
  providers: [
    LedgerService,
    PaymentsService,
    PayoutsService,
    {
      provide: PAYMENT_PROVIDER,
      inject: [ENV],
      // Un seul adaptateur tant qu'aucun prestataire agréé n'est sous contrat (A-13).
      useFactory: (env: Env) => new SandboxProvider(env.PAYMENT_SANDBOX_SECRET),
    },
  ],
  exports: [LedgerService, PaymentsService, PAYMENT_PROVIDER],
})
export class FinanceModule {}
