import { INestApplication, ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { ENV, Env } from './config/env';

export const API_PREFIX = 'api/v1';

/** Réglages HTTP communs au serveur et aux tests e2e : les tests exercent exactement la même pile. */
export function configureApp(app: NestExpressApplication): void {
  const env = app.get<Env>(ENV);
  app.setGlobalPrefix(API_PREFIX);
  app.use(helmet());
  app.set('trust proxy', env.TRUST_PROXY ? 1 : false);
  app.disable('x-powered-by');
  app.useBodyParser('json', { limit: '100kb' });
  // Import d'annonces (§9.1) : fichier CSV brut, jusqu'à 1 000 lignes.
  app.useBodyParser('text', { type: 'text/csv', limit: '2mb' });
  app.enableCors({
    origin: env.CORS_ORIGINS.length ? env.CORS_ORIGINS : false,
    credentials: true,
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id'],
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      stopAtFirstError: false,
    }),
  );
  app.enableShutdownHooks();
}

export function buildOpenApi(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('FasoRent API')
    .setDescription(
      'API de la place de marché FasoRent (FASORENT-SPEC-001, §13). Erreurs : { error: { code, message, details?, requestId } }.',
    )
    .setVersion('1.0.0-lot1')
    .addBearerAuth()
    .build();
  return SwaggerModule.createDocument(app, config);
}
