import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

dotenv.config({ path: path.resolve(process.cwd(), '../.env') });
dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const nodeEnv = process.env.NODE_ENV || 'development';
const rawJwtSecret = process.env.JWT_SECRET || '';

if (
  nodeEnv === 'production' &&
  (!rawJwtSecret || rawJwtSecret === 'change-me-to-a-long-random-secret' || rawJwtSecret === 'krikbuzz-dev-secret-change-in-prod')
) {
  throw new Error('FATAL: JWT_SECRET must be set to a strong secret in production.');
}

export const config = {
  port: Number(process.env.PORT || 3000),
  nodeEnv,
  jwtSecret: rawJwtSecret || 'krikbuzz-dev-secret-only',
  dbPath: process.env.DB_PATH || path.resolve(__dirname, '../data/krikbuzz.db'),
  redisUrl: process.env.REDIS_URL || '',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.5-flash',
  groqApiKey: process.env.GROQ_API_KEY || '',
  groqModel: process.env.GROQ_MODEL || 'openai/gpt-oss-20b',
  openRouterApiKey: process.env.OPENROUTER_API_KEY || '',
  openRouterModel: process.env.OPENROUTER_MODEL || 'google/gemini-3.5-flash',
  simulatorIntervalMs: Number(process.env.SIMULATOR_INTERVAL_MS || 2500),
  enableSimulator: process.env.ENABLE_SIMULATOR !== 'false',
  seedDemoUsers:
    process.env.SEED_DEMO_USERS !== undefined
      ? process.env.SEED_DEMO_USERS === 'true'
      : nodeEnv !== 'production',
  corsOrigins: (process.env.CORS_ORIGIN || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  vapidPublicKey: process.env.VAPID_PUBLIC_KEY || '',
  vapidPrivateKey: process.env.VAPID_PRIVATE_KEY || '',
  vapidSubject: process.env.VAPID_SUBJECT || 'mailto:alerts@krikbuzz.live',
  publicUrl: process.env.PUBLIC_URL || 'https://krikbuzz-live-dipesh.fly.dev',
  clientDistPath: path.resolve(__dirname, '../../client/dist'),
};
