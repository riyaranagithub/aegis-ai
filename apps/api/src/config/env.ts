import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  APP_VERSION: z.string().default('0.1.0'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),

  // Database & infrastructure seams
  DATABASE_MODE: z.enum(['memory', 'postgres']).default('memory'),
  DATABASE_URL: z.string().optional(),
  REDIS_URL: z.string().optional(),

  // AI provider seam (secrets never logged or exposed)
  AI_MODE: z.enum(['mock', 'gemini']).default('mock'),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default('gemini-2.5-flash'),
  GEMINI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(20_000),
  GEMINI_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
  GEMINI_RATE_LIMIT_RPM: z.coerce.number().int().min(1).max(300).default(15),

  // Razorpay Test Mode seam (LIVE keys are explicitly forbidden!)
  RAZORPAY_MODE: z.enum(['mock', 'test']).default('mock'),
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_BASE_URL: z.string().url().default('https://api.razorpay.com/v1'),
  RAZORPAY_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(15_000),

  // Resend email seam (secrets never logged or exposed)
  RESEND_MODE: z.enum(['mock', 'live']).default('mock'),
  RESEND_API_KEY: z.string().optional(),
  RESEND_FROM_EMAIL: z.string().default('AEGIS AI <onboarding@resend.dev>'),
  RESEND_BASE_URL: z.string().url().default('https://api.resend.com'),
  RESEND_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60_000).default(15_000),

  // Authentication & API key security
  JWT_ACCESS_SECRET: z.string().min(16).default('dev-only-jwt-access-secret-change-in-production'),
  JWT_EXPIRES_IN: z.string().default('1h'),
  SERVICE_API_KEY: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().min(12).optional(),
  ),

  // Governance & rate limiting
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(120),
  BLOCK_SELF_APPROVAL: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  DEMO_MODE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
});

const parsed = EnvSchema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
    .join('; ');
  throw new Error(`[aegis-api] Invalid environment configuration — ${issues}`);
}

const raw = parsed.data;

if (
  raw.NODE_ENV === 'production' &&
  raw.JWT_ACCESS_SECRET === 'dev-only-jwt-access-secret-change-in-production'
) {
  throw new Error('[aegis-api] JWT_ACCESS_SECRET must be explicitly set in production.');
}

if (raw.RAZORPAY_KEY_ID && /^rzp_live_/i.test(raw.RAZORPAY_KEY_ID.trim())) {
  throw new Error(
    '[aegis-api] SECURITY BLOCK: Live Razorpay credentials (rzp_live_*) are strictly forbidden. Use Razorpay Test Mode (rzp_test_*) or RAZORPAY_MODE=mock.',
  );
}

if (raw.RAZORPAY_MODE === 'test') {
  if (!raw.RAZORPAY_KEY_ID?.trim() || !raw.RAZORPAY_KEY_SECRET?.trim()) {
    throw new Error(
      '[aegis-api] RAZORPAY_MODE=test requires both RAZORPAY_KEY_ID (rzp_test_*) and RAZORPAY_KEY_SECRET.',
    );
  }
  if (!/^rzp_test_/i.test(raw.RAZORPAY_KEY_ID.trim())) {
    throw new Error(
      '[aegis-api] RAZORPAY_KEY_ID must start with "rzp_test_" in Test Mode.',
    );
  }
}

if (raw.RESEND_MODE === 'live' && !raw.RESEND_API_KEY?.trim()) {
  throw new Error('[aegis-api] RESEND_MODE=live requires RESEND_API_KEY to be set.');
}

export const env = {
  nodeEnv: raw.NODE_ENV,
  isProduction: raw.NODE_ENV === 'production',
  port: raw.PORT,
  appVersion: raw.APP_VERSION,
  logLevel: raw.LOG_LEVEL,
  corsOrigins: raw.CORS_ORIGIN.split(',')
    .map((o) => o.trim())
    .filter(Boolean),
  databaseMode: raw.DATABASE_MODE,
  databaseUrlConfigured: Boolean(raw.DATABASE_URL),
  redisConfigured: Boolean(raw.REDIS_URL),
  aiMode: raw.AI_MODE,
  geminiApiKeyConfigured: Boolean(raw.GEMINI_API_KEY),
  geminiModel: raw.GEMINI_MODEL,
  geminiTimeoutMs: raw.GEMINI_TIMEOUT_MS,
  geminiMaxRetries: raw.GEMINI_MAX_RETRIES,
  geminiRateLimitRpm: raw.GEMINI_RATE_LIMIT_RPM,
  razorpayMode: raw.RAZORPAY_MODE,
  razorpayTestCredentialsConfigured: Boolean(
    raw.RAZORPAY_KEY_ID?.trim() && raw.RAZORPAY_KEY_SECRET?.trim(),
  ),
  razorpayBaseUrl: raw.RAZORPAY_BASE_URL.replace(/\/+$/, ''),
  razorpayTimeoutMs: raw.RAZORPAY_TIMEOUT_MS,
  resendMode: raw.RESEND_MODE,
  resendApiKeyConfigured: Boolean(raw.RESEND_API_KEY?.trim()),
  resendFromEmail: raw.RESEND_FROM_EMAIL,
  resendBaseUrl: raw.RESEND_BASE_URL.replace(/\/+$/, ''),
  resendTimeoutMs: raw.RESEND_TIMEOUT_MS,
  jwtAccessSecret: raw.JWT_ACCESS_SECRET,
  jwtExpiresIn: raw.JWT_EXPIRES_IN,
  serviceApiKey: raw.SERVICE_API_KEY,
  rateLimitWindowMs: raw.RATE_LIMIT_WINDOW_MS,
  rateLimitMaxRequests: raw.RATE_LIMIT_MAX_REQUESTS,
  blockSelfApproval: raw.BLOCK_SELF_APPROVAL,
  demoMode: raw.DEMO_MODE,
} as const;

/**
 * Controlled accessor for server-only provider secrets so they are never spread
 * into generic config objects or serialized by accident.
 */
export function getGeminiApiKey(): string | undefined {
  return raw.GEMINI_API_KEY;
}

/**
 * Controlled accessor for server-only Razorpay Test Mode credentials.
 * Refuses live keys unconditionally.
 */
export function getRazorpayCredentials(): { keyId: string; keySecret: string } | null {
  const keyId = raw.RAZORPAY_KEY_ID?.trim();
  const keySecret = raw.RAZORPAY_KEY_SECRET?.trim();
  if (!keyId || !keySecret) return null;
  if (/^rzp_live_/i.test(keyId) || !/^rzp_test_/i.test(keyId)) {
    throw new Error('Only Razorpay Test Mode keys (rzp_test_*) are permitted.');
  }
  return { keyId, keySecret };
}

/**
 * Controlled accessor for server-only Resend API key.
 */
export function getResendApiKey(): string | undefined {
  const key = raw.RESEND_API_KEY?.trim();
  return key && key.length > 0 ? key : undefined;
}
