import { Global, Module } from '@nestjs/common';
import { ENV, Env } from '../config/env';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { CHANNEL_SENDERS, ChannelSender, ConsoleChannelSender, ExpoPushSender } from './senders';

@Global()
@Module({
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    {
      provide: CHANNEL_SENDERS,
      inject: [ENV, PrismaService],
      // Push : Expo (relais FCM/APNs). E-mail : prestataire à brancher (docs/integrations.md).
      useFactory: (env: Env, prisma: PrismaService): ChannelSender[] => [
        ...(env.PUSH_PROVIDER === 'console' ? [new ConsoleChannelSender('PUSH')] : []),
        ...(env.PUSH_PROVIDER === 'expo'
          ? [
              new ExpoPushSender(env.EXPO_ACCESS_TOKEN, async (token) => {
                await prisma.pushDevice.deleteMany({ where: { token } });
              }),
            ]
          : []),
        ...(env.EMAIL_PROVIDER === 'console' ? [new ConsoleChannelSender('EMAIL')] : []),
      ],
    },
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
