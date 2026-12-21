import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

dotenv.config({ path: path.resolve(process.cwd(), '../.env') });
dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const config = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  jwtSecret: process.env.JWT_SECRET || 'krikbuzz-dev-secret-change-in-prod',
  dbPath: process.env.DB_PATH || path.resolve(__dirname, '../data/krikbuzz.db'),
  redisUrl: process.env.REDIS_URL || '',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  groqApiKey: process.env.GROQ_API_KEY || '',
  openRouterApiKey: process.env.OPENROUTER_API_KEY || '',
  simulatorIntervalMs: Number(process.env.SIMULATOR_INTERVAL_MS || 2500),
  clientDistPath: path.resolve(__dirname, '../../client/dist'),
};
