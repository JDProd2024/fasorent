import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { ENV, Env } from './config/env';
import { buildOpenApi, configureApp } from './setup';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: false,
    rawBody: true, // webhooks : signature calculée sur le corps brut (§6.3)
  });
  configureApp(app);
  const env = app.get<Env>(ENV);
  if (env.NODE_ENV !== 'production') SwaggerModule.setup('api/docs', app, buildOpenApi(app));
  await app.listen(env.PORT);
  new Logger('Bootstrap').log(`API FasoRent prête sur le port ${env.PORT} (${env.NODE_ENV})`);
}

void bootstrap();
