const SENSITIVE_KEY_PATTERN =
  /password|secret|token|authorization|api[-_]?key|cookie|credential|card|cvv/i;
const EMAIL_PATTERN = /\b([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*(@[A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;

export function maskEmail(value: string): string {
  return value.replace(EMAIL_PATTERN, '$1***$2');
}

export function redactSecrets(input: unknown, depth = 0): unknown {
  if (depth > 6 || input === null || input === undefined) {
    return input;
  }

  if (typeof input === 'string') {
    return maskEmail(input);
  }

  if (Array.isArray(input)) {
    return input.map((item) => redactSecrets(item, depth + 1));
  }

  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = redactSecrets(val, depth + 1);
      }
    }
    return out;
  }

  return input;
}
