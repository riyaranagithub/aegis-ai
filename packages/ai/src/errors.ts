export class GeminiServiceError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly retryable: boolean;
  public readonly details?: unknown;

  constructor(
    message: string,
    options: {
      code: string;
      statusCode?: number;
      retryable?: boolean;
      details?: unknown;
    },
  ) {
    super(message);
    this.name = this.constructor.name;
    this.code = options.code;
    this.statusCode = options.statusCode ?? 502;
    this.retryable = options.retryable ?? false;
    this.details = options.details;
    Error.captureStackTrace(this, this.constructor);
  }
}

export class GeminiConfigError extends GeminiServiceError {
  constructor(message: string) {
    super(message, { code: 'GEMINI_CONFIG_ERROR', statusCode: 500, retryable: false });
  }
}

export class GeminiInputValidationError extends GeminiServiceError {
  constructor(message: string, details?: unknown) {
    super(message, {
      code: 'GEMINI_INPUT_VALIDATION_ERROR',
      statusCode: 400,
      retryable: false,
      details,
    });
  }
}

export class GeminiRateLimitError extends GeminiServiceError {
  public readonly retryAfterMs?: number;

  constructor(
    message = 'Gemini rate limit exceeded. Please retry shortly.',
    retryAfterMs?: number,
  ) {
    super(message, { code: 'GEMINI_RATE_LIMIT_EXCEEDED', statusCode: 429, retryable: true });
    this.retryAfterMs = retryAfterMs;
  }
}

export class GeminiTimeoutError extends GeminiServiceError {
  constructor(timeoutMs: number) {
    super(`Gemini request timed out after ${timeoutMs}ms.`, {
      code: 'GEMINI_TIMEOUT',
      statusCode: 504,
      retryable: true,
    });
  }
}

export class GeminiOutputValidationError extends GeminiServiceError {
  constructor(message: string, details?: unknown) {
    super(message, {
      code: 'GEMINI_OUTPUT_VALIDATION_ERROR',
      statusCode: 502,
      retryable: false,
      details,
    });
  }
}

export class GeminiUpstreamError extends GeminiServiceError {
  constructor(message: string, statusCode = 502, retryable = false) {
    super(message, { code: 'GEMINI_UPSTREAM_ERROR', statusCode, retryable });
  }
}

/**
 * Removes potential API key substrings from upstream error messages before logging/throwing.
 */
export function sanitizeErrorMessage(rawMessage: string, secretKey?: string): string {
  let clean = rawMessage.replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_API_KEY]');
  if (secretKey && secretKey.length > 6) {
    clean = clean.split(secretKey).join('[REDACTED_API_KEY]');
  }
  return clean;
}
