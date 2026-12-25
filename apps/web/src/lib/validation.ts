export type ValidationRule<T extends string = string> = (value: T) => string | null;

export const validators = {
  required:
    (label = 'This field'): ValidationRule =>
    (value) =>
      value.trim().length === 0 ? `${label} is required.` : null,

  minLength:
    (min: number, label = 'This field'): ValidationRule =>
    (value) =>
      value.trim().length > 0 && value.trim().length < min
        ? `${label} must be at least ${min} characters.`
        : null,

  maxLength:
    (max: number, label = 'This field'): ValidationRule =>
    (value) =>
      value.length > max ? `${label} must not exceed ${max} characters.` : null,

  email:
    (label = 'Email'): ValidationRule =>
    (value) => {
      const trimmed = value.trim();
      if (!trimmed) return null;
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)
        ? null
        : `Enter a valid ${label.toLowerCase()} address.`;
    },

  exactMatch:
    (expected: string, message?: string): ValidationRule =>
    (value) =>
      value.trim() !== expected ? (message ?? `Type "${expected}" to confirm.`) : null,
};

export function runRules(value: string, rules: ValidationRule[]): string | null {
  for (const rule of rules) {
    const error = rule(value);
    if (error) return error;
  }
  return null;
}
