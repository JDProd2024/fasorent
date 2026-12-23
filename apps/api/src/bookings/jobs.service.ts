import { Inject, Injectable, Logger, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import { ENV, Env } from '../config/env';
import { BookingsService } from './bookings.service';

/**
 * Tâches périodiques (A-09) : expiration des demandes et paiements en attente, libération des
 * blocages, passage en retard. Activées par JOBS_ENABLED (une seule instance en production) ;
 * chaque tâche est idempotente, un double passage ne change rien.
 */
@Injectable()
export class JobsService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(JobsService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly bookings: BookingsService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onModuleInit(): void {
    if (!this.env.JOBS_ENABLED) return;
    this.timer = setInterval(() => void this.tick(), this.env.JOBS_INTERVAL_SEC * 1000);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<{ expired: number; overdue: number }> {
    if (this.running) return { expired: 0, overdue: 0 };
    this.running = true;
    try {
      const expired = await this.bookings.expireDue();
      const overdue = await this.bookings.markOverdue();
      if (expired || overdue) this.logger.log(`Réservations expirées : ${expired}, en retard : ${overdue}`);
      return { expired, overdue };
    } catch (e) {
      this.logger.error(`Tâches périodiques : ${(e as Error).message}`);
      return { expired: 0, overdue: 0 };
    } finally {
      this.running = false;
    }
  }
}
