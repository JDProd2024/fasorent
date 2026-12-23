import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Environnement des tests e2e : base dédiée, secrets factices, SMS en mémoire.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgresql://fasorent:fasorent@localhost:5432/fasorent_test?schema=public';
process.env.JWT_ACCESS_SECRET ??= 'test-access-secret-0123456789-abcdefghijklmnop';
process.env.OTP_PEPPER ??= 'test-otp-pepper-0123456789-abcdefghijklmnopqrstu';
process.env.MFA_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString('base64');
process.env.SMS_PROVIDER = 'console';
process.env.CORS_ORIGINS ??= 'http://localhost:3001';
process.env.STORAGE_DRIVER = 'local';
process.env.STORAGE_LOCAL_DIR ??= join(tmpdir(), 'fasorent-test-uploads');
process.env.MEDIA_SCANNER = 'none';
