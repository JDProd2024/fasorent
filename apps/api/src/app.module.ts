import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AdminModule } from './admin/admin.module';
import { BookingsModule } from './bookings/bookings.module';
import { CategoriesModule } from './categories/categories.module';
import { IdempotencyModule } from './common/idempotency.service';
import { FinanceModule } from './finance/finance.module';
import { MessagingModule } from './messaging/messaging.module';
import { NotificationsModule } from './notifications/notifications.module';
import { TrustModule } from './trust/trust.module';
import { ProModule } from './pro/pro.module';
import { ListingsModule } from './listings/listings.module';
import { MediaModule } from './media/media.module';
import { SearchModule } from './search/search.module';
import { AuditModule } from './audit/audit.module';
import { AuthGuard } from './auth/auth.guard';
import { AuthModule } from './auth/auth.module';
import { HttpExceptionFilter } from './common/http-exception.filter';
import { requestId } from './common/request-id.middleware';
import { ConfigModule } from './config/config.module';
import { HealthController } from './health/health.controller';
import { OrganizationsModule } from './organizations/organizations.module';
import { PermissionsGuard } from './rbac/permissions.guard';
import { RbacModule } from './rbac/rbac.module';
import { PrismaModule } from './prisma/prisma.module';
import { SmsModule } from './sms/sms.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    ConfigModule,
    PrismaModule,
    AuditModule,
    SmsModule,
    RbacModule,
    // Limite globale par IP ; les routes d'authentification ont des limites plus strictes.
    // Stockage en mémoire au lot 1 ; passage sur Redis quand l'API tournera en plusieurs instances.
    ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', ttl: 60_000, limit: 120 }],
      skipIf: () => process.env.NODE_ENV === 'test' && process.env.THROTTLE_IN_TESTS !== '1',
    }),
    AuthModule,
    UsersModule,
    OrganizationsModule,
    AdminModule,
    MediaModule,
    CategoriesModule,
    ListingsModule,
    SearchModule,
    IdempotencyModule,
    BookingsModule,
    FinanceModule,
    MessagingModule,
    NotificationsModule,
    TrustModule,
    ProModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
    // Ordre d'exécution : limite de débit, authentification, puis permissions.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useExisting: AuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(requestId).forRoutes('*');
  }
}
