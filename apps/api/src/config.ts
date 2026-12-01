import '../../../packages/env.js';
import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  PORT: z.coerce.number().int().positive().default(3109),
  PUBLIC_BASE_URL: z.string().default('http://localhost:3109'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  RATE_LIMIT: z.coerce.number().int().positive().default(600),
  API_KEYS: z.string().default(''),
  CACHE_TTL_LIVE: z.coerce.number().int().default(30),
  CACHE_TTL_FINAL: z.coerce.number().int().default(3600),
  CACHE_TTL_HIST: z.coerce.number().int().default(86400),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const missing = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
  throw new Error(`Configuración inválida — ${missing}. Copia .env.example a .env.`);
}

export const config = parsed.data;

export const apiKeys = new Map<string, 'free' | 'internal'>(
  config.API_KEYS.split(',')
    .map((pair) => pair.trim())
    .filter(Boolean)
    .map((pair) => {
      const [key, plan] = pair.split(':');
      return [key ?? '', (plan === 'internal' ? 'internal' : 'free')] as const;
    }),
);
