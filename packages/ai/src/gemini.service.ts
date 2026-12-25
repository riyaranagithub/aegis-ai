import { GoogleGenAI, type Schema } from '@google/genai';
import type { z } from 'zod';
import {
  GeminiConfigError,
  GeminiOutputValidationError,
  GeminiRateLimitError,
  GeminiServiceError,
  GeminiTimeoutError,
  GeminiUpstreamError,
  sanitizeErrorMessage,
} from './errors';
import { SlidingWindowRateLimiter } from './rate-limiter';

export interface GeminiServiceConfig {
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  maxRetries?: number;
  rateLimitRpm?: number;
  temperature?: number;
  maxOutputTokens?: number;
}

export interface StructuredGenerationRequest<T> {
  systemInstruction: string;
  userMessage: string;
  responseSchema: Schema;
  zodSchema: z.ZodType<T>;
  temperature?: number;
}

export interface StructuredGenerationResult<T> {
  data: T;
  model: string;
  latencyMs: number;
  attempts: number;
  usage?: {
    promptTokens?: number;
    candidatesTokens?: number;
    totalTokens?: number;
  };
}

const DEFAULT_MODEL = 'gemini-2.5-flash';
const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RATE_LIMIT_RPM = 15;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractStatusCode(err: unknown): number | undefined {
  if (typeof err === 'object' && err !== null) {
    const candidate = err as { status?: unknown; statusCode?: unknown; code?: unknown };
    if (typeof candidate.status === 'number') return candidate.status;
    if (typeof candidate.statusCode === 'number') return candidate.statusCode;
    if (typeof candidate.code === 'number') return candidate.code;
  }
  return undefined;
}

function isAbortError(err: unknown): boolean {
  if (err instanceof Error) {
    return err.name === 'AbortError' || /aborted|timeout/i.test(err.message);
  }
  return false;
}

export class GeminiService {
  private readonly apiKey?: string;
  private readonly model: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly temperature: number;
  private readonly maxOutputTokens: number;
  private readonly rateLimiter: SlidingWindowRateLimiter;
  private client: GoogleGenAI | null = null;

  constructor(config: GeminiServiceConfig = {}) {
    this.apiKey = config.apiKey ?? process.env.GEMINI_API_KEY;
    this.model = config.model ?? process.env.GEMINI_MODEL ?? DEFAULT_MODEL;
    this.timeoutMs =
      config.timeoutMs ?? Number(process.env.GEMINI_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS);
    this.maxRetries =
      config.maxRetries ?? Number(process.env.GEMINI_MAX_RETRIES ?? DEFAULT_MAX_RETRIES);
    const rpm =
      config.rateLimitRpm ?? Number(process.env.GEMINI_RATE_LIMIT_RPM ?? DEFAULT_RATE_LIMIT_RPM);
    this.temperature = config.temperature ?? 0.1;
    this.maxOutputTokens = config.maxOutputTokens ?? 2048;
    this.rateLimiter = new SlidingWindowRateLimiter(Number.isFinite(rpm) && rpm > 0 ? rpm : 15);
  }

  public isConfigured(): boolean {
    return Boolean(this.apiKey && this.apiKey.trim().length > 10);
  }

  public getSafeStatus() {
    return {
      configured: this.isConfigured(),
      model: this.model,
      timeoutMs: this.timeoutMs,
      maxRetries: this.maxRetries,
    };
  }

  private getClient(): GoogleGenAI {
    if (!this.isConfigured() || !this.apiKey) {
      throw new GeminiConfigError(
        'GEMINI_API_KEY is not configured. Set GEMINI_API_KEY in server environment variables.',
      );
    }
    if (!this.client) {
      this.client = new GoogleGenAI({ apiKey: this.apiKey });
    }
    return this.client;
  }

  /**
   * Executes a structured JSON generation call against Gemini with:
   * - Local sliding-window rate limiting
   * - Hard request timeout (AbortController + httpOptions.timeout)
   * - Bounded exponential backoff retry on 429 / 503 transient errors
   * - Strict JSON parsing and Zod schema validation
   */
  public async generateStructuredJson<T>(
    request: StructuredGenerationRequest<T>,
  ): Promise<StructuredGenerationResult<T>> {
    const client = this.getClient();
    const startTime = Date.now();
    let lastError: unknown;

    for (let attempt = 1; attempt <= this.maxRetries + 1; attempt++) {
      this.rateLimiter.consume();

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const response = await client.models.generateContent({
          model: this.model,
          contents: request.userMessage,
          config: {
            systemInstruction: request.systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: request.responseSchema,
            temperature: request.temperature ?? this.temperature,
            maxOutputTokens: this.maxOutputTokens,
            abortSignal: controller.signal,
            httpOptions: {
              timeout: this.timeoutMs,
            },
          },
        });

        clearTimeout(timer);

        const rawText = response.text?.trim();
        if (!rawText) {
          throw new GeminiOutputValidationError('Gemini returned an empty response body.');
        }

        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(rawText);
        } catch (parseErr) {
          throw new GeminiOutputValidationError(
            `Gemini response was not valid JSON: ${(parseErr as Error).message}`,
          );
        }

        const zodResult = request.zodSchema.safeParse(parsedJson);
        if (!zodResult.success) {
          throw new GeminiOutputValidationError(
            'Gemini structured output failed Zod validation.',
            zodResult.error.issues,
          );
        }

        return {
          data: zodResult.data,
          model: this.model,
          latencyMs: Date.now() - startTime,
          attempts: attempt,
          usage: response.usageMetadata
            ? {
                promptTokens: response.usageMetadata.promptTokenCount,
                candidatesTokens: response.usageMetadata.candidatesTokenCount,
                totalTokens: response.usageMetadata.totalTokenCount,
              }
            : undefined,
        };
      } catch (err) {
        clearTimeout(timer);
        lastError = err;

        // Do not retry schema/output validation errors or config errors.
        if (err instanceof GeminiServiceError && !err.retryable) {
          throw err;
        }

        if (isAbortError(err)) {
          const timeoutErr = new GeminiTimeoutError(this.timeoutMs);
          if (attempt > this.maxRetries) throw timeoutErr;
          lastError = timeoutErr;
        } else {
          const status = extractStatusCode(err);
          const message = sanitizeErrorMessage(
            err instanceof Error ? err.message : 'Unknown Gemini API error',
            this.apiKey,
          );
          const isRateLimit =
            status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(message);
          const isTransient = status === 503 || status === 500 || status === 504;

          if (isRateLimit) {
            lastError = new GeminiRateLimitError(message);
          } else if (isTransient) {
            lastError = new GeminiUpstreamError(message, status ?? 503, true);
          } else {
            throw new GeminiUpstreamError(message, status ?? 502, false);
          }

          if (attempt > this.maxRetries) {
            throw lastError;
          }
        }

        // Exponential backoff with jitter before retrying
        const backoffMs = Math.min(
          4000,
          400 * 2 ** (attempt - 1) + Math.floor(Math.random() * 250),
        );
        await sleep(backoffMs);
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new GeminiUpstreamError('Gemini request exhausted all retries.', 502, false);
  }
}
