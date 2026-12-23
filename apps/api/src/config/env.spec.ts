import { loadEnv } from './env';

const base = {
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  JWT_ACCESS_SECRET: 'x'.repeat(40),
  OTP_PEPPER: 'y'.repeat(40),
  MFA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
};

describe('configuration', () => {
  it('développement : stockage local et analyse désactivée acceptés', () => {
    const env = loadEnv({ ...base, NODE_ENV: 'development' });
    expect(env).toMatchObject({ STORAGE_DRIVER: 'local', MEDIA_SCANNER: 'none' });
  });

  it.each(['staging', 'production'])(
    '%s : SMS simulé, stockage local, absence d’antivirus et paiement simulé refusés',
    (NODE_ENV) => {
      expect(() => loadEnv({ ...base, NODE_ENV, CORS_ORIGINS: 'https://fasorent.bf' })).toThrow(
        /SMS_PROVIDER[\s\S]*STORAGE_DRIVER[\s\S]*MEDIA_SCANNER[\s\S]*PAYMENT_PROVIDER/,
      );
    },
  );

  it('S3 : bucket, clés et URL publique obligatoires', () => {
    expect(() => loadEnv({ ...base, STORAGE_DRIVER: 's3' })).toThrow(
      /S3_BUCKET[\s\S]*S3_ACCESS_KEY_ID[\s\S]*S3_SECRET_ACCESS_KEY[\s\S]*MEDIA_PUBLIC_BASE_URL/,
    );
  });

  it('booléens : « false » et « 0 » valent faux', () => {
    expect(loadEnv({ ...base, TRUST_PROXY: 'false', S3_FORCE_PATH_STYLE: '0' })).toMatchObject({
      TRUST_PROXY: false,
      S3_FORCE_PATH_STYLE: false,
    });
    expect(loadEnv({ ...base, TRUST_PROXY: 'true', S3_FORCE_PATH_STYLE: '1' })).toMatchObject({
      TRUST_PROXY: true,
      S3_FORCE_PATH_STYLE: true,
    });
    expect(() => loadEnv({ ...base, TRUST_PROXY: 'oui' })).toThrow(/TRUST_PROXY/);
  });
});
