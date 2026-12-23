import { Global, Module } from '@nestjs/common';
import { ENV, Env } from '../config/env';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { CHANNEL_SENDERS, ChannelSender, ConsoleChannelSender } from './senders';

@Global()
@Module({
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    {
      provide: CHANNEL_SENDERS,
      inject: [ENV],
      // Prestataires push (FCM/APNs) et e-mail à brancher (voir docs/prestataires.md).
      useFactory: (env: Env): ChannelSender[] => [
        ...(env.PUSH_PROVIDER === 'console' ? [new ConsoleChannelSender('PUSH')] : []),
        ...(env.EMAIL_PROVIDER === 'console' ? [new ConsoleChannelSender('EMAIL')] : []),
      ],
    },
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
