import { z } from 'zod';

/** Booléen d'environnement : « false » et « 0 » valent faux (z.coerce.boolean les lirait comme vrais). */
const envBool = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((v) => v === true || v === 'true' || v === '1');

/**
 * Configuration validée au démarrage : l'API refuse de démarrer si une variable manque
 * ou si un réglage de développement est utilisé en production.
 */
const secret = z.string().min(32, 'au moins 32 caractères');

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.string().url(),
    JWT_ACCESS_SECRET: secret,
    OTP_PEPPER: secret,
    MFA_ENCRYPTION_KEY: z
      .string()
      .refine((v) => Buffer.from(v, 'base64').length === 32, '32 octets encodés en base64'),
    CORS_ORIGINS: z
      .string()
      .default('')
      .transform((v) =>
        v
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    SMS_PROVIDER: z.enum(['console']).default('console'),
    PUBLIC_API_URL: z.string().url().default('http://localhost:3000'),
    // Stockage objet (§11.2). "local" : développement et tests seulement.
    STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
    STORAGE_LOCAL_DIR: z.string().default('var/uploads'),
    S3_BUCKET: z.string().optional(),
    S3_REGION: z.string().default('auto'),
    S3_ENDPOINT: z.string().url().optional(),
    S3_FORCE_PATH_STYLE: envBool.default(false),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    MEDIA_PUBLIC_BASE_URL: z.string().url().optional(),
    // Analyse antivirus des fichiers téléversés (§14.1). "none" : développement et tests seulement.
    MEDIA_SCANNER: z.enum(['none', 'clamav']).default('none'),
    CLAMAV_HOST: z.string().default('localhost'),
    CLAMAV_PORT: z.coerce.number().int().positive().default(3310),
    ACCESS_TOKEN_TTL_SECONDS: z.coerce
      .number()
      .int()
      .positive()
      .default(15 * 60),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
    TRUST_PROXY: envBool.default(false),
    // Tâches périodiques (expirations A-09, retards) : une seule instance les exécute en production.
    JOBS_ENABLED: envBool.default(false),
    JOBS_INTERVAL_SEC: z.coerce.number().int().min(10).max(3600).default(60),
    // Prestataire de paiement (§6.2, A-13). "sandbox" : simulation, développement et recette seulement.
    PAYMENT_PROVIDER: z.enum(['sandbox']).default('sandbox'),
    // Push et e-mail (§8.2) : "console" simule l'envoi (développement, tests) ; "none" coupe le canal.
    // expo : service push d'Expo, relais vers FCM (Android) et APNs (iOS) ; les clés FCM/APNs sont
    // déposées dans le compte Expo du commanditaire (docs/integrations.md).
    PUSH_PROVIDER: z.enum(['none', 'console', 'expo']).default('console'),
    EXPO_ACCESS_TOKEN: z.string().optional(),
    EMAIL_PROVIDER: z.enum(['none', 'console']).default('console'),
    PAYMENT_SANDBOX_SECRET: z.string().min(16).default('sandbox-webhook-secret-dev'),
  })
  .superRefine((env, ctx) => {
    const live = env.NODE_ENV === 'production' || env.NODE_ENV === 'staging';
    if (live && env.SMS_PROVIDER === 'console') {
      ctx.addIssue({
        code: 'custom',
        path: ['SMS_PROVIDER'],
        message:
          'le fournisseur "console" est interdit hors development/test : configurer un prestataire SMS réel',
      });
    }
    if (live && env.STORAGE_DRIVER === 'local') {
      ctx.addIssue({
        code: 'custom',
        path: ['STORAGE_DRIVER'],
        message: 'stockage local interdit hors development/test : configurer S3',
      });
    }
    if (live && env.MEDIA_SCANNER === 'none') {
      ctx.addIssue({
        code: 'custom',
        path: ['MEDIA_SCANNER'],
        message: 'analyse antivirus obligatoire hors development/test',
      });
    }
    if (env.STORAGE_DRIVER === 's3') {
      for (const k of [
        'S3_BUCKET',
        'S3_ACCESS_KEY_ID',
        'S3_SECRET_ACCESS_KEY',
        'MEDIA_PUBLIC_BASE_URL',
      ] as const) {
        if (!env[k])
          ctx.addIssue({ code: 'custom', path: [k], message: 'obligatoire avec STORAGE_DRIVER=s3' });
      }
    }
    for (const k of ['PUSH_PROVIDER', 'EMAIL_PROVIDER'] as const)
      if (live && env[k] === 'console')
        ctx.addIssue({
          code: 'custom',
          path: [k],
          message: 'envoi simulé interdit hors development/test : prestataire réel ou "none"',
        });
    if (live && env.PAYMENT_PROVIDER === 'sandbox') {
      ctx.addIssue({
        code: 'custom',
        path: ['PAYMENT_PROVIDER'],
        message:
          'prestataire simulé interdit hors development/test : contrat avec un prestataire agréé requis (A-13)',
      });
    }
    if (live && env.CORS_ORIGINS.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['CORS_ORIGINS'], message: 'obligatoire hors development/test' });
    }
  });

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Configuration invalide :\n${lines.join('\n')}`);
  }
  return parsed.data;
}

export const ENV = Symbol('ENV');
