import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '../..');

export interface AppConfig {
  nodeEnv: string;
  port: number;
  instanceId: string;
  databaseUrl: string;
  sqlitePath: string;
  redisUrl: string;
  jwtSecret: string;
  jwtExpiresIn: string;
  demoAdminEmail: string;
  demoAdminPassword: string;
  demoFanEmail: string;
  demoFanPassword: string;
  simulatorEnabled: boolean;
  simulatorIntervalMs: number;
  demoOversLimit: number;
  llmProvider: 'auto' | 'gemini' | 'groq' | 'openrouter' | 'openai' | 'deterministic';
  geminiApiKey: string;
  geminiModel: string;
  groqApiKey: string;
  groqModel: string;
  openrouterApiKey: string;
  openrouterModel: string;
  openaiApiKey: string;
  openaiModel: string;
  llmTimeoutMs: number;
  vapidPublicKey: string;
  vapidPrivateKey: string;
  vapidSubject: string;
  clientDistDir: string;
}

export function loadConfig(): AppConfig {
  return {
    nodeEnv: process.env.NODE_ENV || 'development',
    port: Number(process.env.PORT || 3000),
    instanceId: process.env.INSTANCE_ID || `krikbuzz-${process.pid}`,
    databaseUrl: (process.env.DATABASE_URL || '').trim(),
    sqlitePath: (process.env.SQLITE_PATH || path.join(ROOT_DIR, 'data', 'krikbuzz.db')).trim(),
    redisUrl: (process.env.REDIS_URL || '').trim(),
    jwtSecret: process.env.JWT_SECRET || 'dev-krikbuzz-live-jwt-secret-change-in-prod',
    jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
    demoAdminEmail: process.env.DEMO_ADMIN_EMAIL || 'admin@krikbuzz.live',
    demoAdminPassword: process.env.DEMO_ADMIN_PASSWORD || 'AdminPass!2026',
    demoFanEmail: process.env.DEMO_FAN_EMAIL || 'fan@krikbuzz.live',
    demoFanPassword: process.env.DEMO_FAN_PASSWORD || 'FanPass!2026',
    simulatorEnabled: (process.env.SIMULATOR_ENABLED || 'true').toLowerCase() !== 'false',
    simulatorIntervalMs: Math.max(500, Number(process.env.SIMULATOR_INTERVAL_MS || 2400)),
    demoOversLimit: Math.max(2, Number(process.env.DEMO_OVERS_LIMIT || 6)),
    llmProvider: (process.env.LLM_PROVIDER || 'auto') as AppConfig['llmProvider'],
    geminiApiKey: (process.env.GEMINI_API_KEY || '').trim(),
    geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
    groqApiKey: (process.env.GROQ_API_KEY || '').trim(),
    groqModel: process.env.GROQ_MODEL || 'llama-3.1-8b-instant',
    openrouterApiKey: (process.env.OPENROUTER_API_KEY || '').trim(),
    openrouterModel: process.env.OPENROUTER_MODEL || 'google/gemini-2.0-flash-001',
    openaiApiKey: (process.env.OPENAI_API_KEY || '').trim(),
    openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    llmTimeoutMs: Math.max(500, Number(process.env.LLM_TIMEOUT_MS || 3500)),
    vapidPublicKey: (process.env.VAPID_PUBLIC_KEY || '').trim(),
    vapidPrivateKey: (process.env.VAPID_PRIVATE_KEY || '').trim(),
    vapidSubject: process.env.VAPID_SUBJECT || 'mailto:admin@krikbuzz.live',
    clientDistDir: path.join(ROOT_DIR, 'client', 'dist'),
  };
}
