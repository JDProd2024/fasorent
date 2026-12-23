import { Global, Module } from '@nestjs/common';
import { ENV, Env } from '../config/env';
import { ConsoleSmsSender, SMS_SENDER } from './sms.sender';

@Global()
@Module({
  providers: [
    {
      provide: SMS_SENDER,
      inject: [ENV],
      useFactory: (env: Env) => {
        switch (env.SMS_PROVIDER) {
          case 'console':
            return new ConsoleSmsSender();
        }
      },
    },
  ],
  exports: [SMS_SENDER],
})
export class SmsModule {}
