import { GeminiRateLimitError } from './errors';

/**
 * Lightweight sliding-window RPM rate limiter to protect Gemini API quota.
 */
export class SlidingWindowRateLimiter {
  private readonly timestamps: number[] = [];

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs = 60_000,
  ) {}

  public consume(): void {
    const now = Date.now();
    const cutoff = now - this.windowMs;

    while (this.timestamps.length > 0 && (this.timestamps[0] ?? 0) <= cutoff) {
      this.timestamps.shift();
    }

    if (this.timestamps.length >= this.maxRequests) {
      const oldest = this.timestamps[0] ?? now;
      const retryAfterMs = Math.max(1000, this.windowMs - (now - oldest));
      throw new GeminiRateLimitError(
        `Local Gemini rate limit reached (${this.maxRequests} requests/min). Retry in ${Math.ceil(retryAfterMs / 1000)}s.`,
        retryAfterMs,
      );
    }

    this.timestamps.push(now);
  }
}
