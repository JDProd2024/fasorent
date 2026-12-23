import { Global, Module } from '@nestjs/common';
import { ENV, Env } from '../config/env';
import { MediaController } from './media.controller';
import { MediaService } from './media.service';
import { ClamAvScanner, MEDIA_SCANNER, NoopScanner } from './scanner';
import { LocalStorage, OBJECT_STORAGE, S3Storage } from './storage';

@Global()
@Module({
  controllers: [MediaController],
  providers: [
    MediaService,
    {
      provide: OBJECT_STORAGE,
      inject: [ENV],
      useFactory: (env: Env) => (env.STORAGE_DRIVER === 's3' ? new S3Storage(env) : new LocalStorage(env)),
    },
    {
      provide: MEDIA_SCANNER,
      inject: [ENV],
      useFactory: (env: Env) =>
        env.MEDIA_SCANNER === 'clamav'
          ? new ClamAvScanner(env.CLAMAV_HOST, env.CLAMAV_PORT)
          : new NoopScanner(),
    },
  ],
  exports: [MediaService, OBJECT_STORAGE],
})
export class MediaModule {}
