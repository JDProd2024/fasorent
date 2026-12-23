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
    .setVersion('1.0.0')
    .addBearerAuth()
    .build();
  return optionalNamedQueries(SwaggerModule.createDocument(app, config));
}

/**
 * Un paramètre `@Query('nom') nom?: T` est publié « requis » par @nestjs/swagger, qui ne voit pas le
 * « ? ». Seuls ceux-ci le sont vraiment ; les autres filtres nommés sont rendus facultatifs pour que
 * le client typé (@fasorent/api-client) corresponde au comportement réel. Les DTO de requête ne sont
 * pas concernés : leur caractère requis vient de leurs décorateurs.
 */
const REQUIRED_NAMED_QUERIES = new Set([
  '/api/v1/listings/{id}/availability from',
  '/api/v1/listings/{id}/availability to',
]);

function optionalNamedQueries(doc: OpenAPIObject): OpenAPIObject {
  for (const [path, ops] of Object.entries(doc.paths))
    for (const op of Object.values(ops) as {
      parameters?: { in: string; name: string; required?: boolean; schema?: { type?: string } }[];
    }[])
      for (const p of op.parameters ?? [])
        if (
          p.in === 'query' &&
          p.required &&
          p.schema?.type === 'string' &&
          !REQUIRED_NAMED_QUERIES.has(`${path} ${p.name}`)
        )
          p.required = false;
  return doc;
}
