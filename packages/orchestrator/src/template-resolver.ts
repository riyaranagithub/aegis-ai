import { OrchestratorError } from './errors';

const FULL_REF_PATTERN = /^\{\{(step_[a-z0-9_]+)\.([a-zA-Z0-9_]+)\}\}$/;

/**
 * Resolves explicit {{step_N.field}} references strictly from earlier
 * COMPLETED steps' persisted outputPayload. Throws if missing — never invents data.
 */
export function resolveStepArguments(
  rawArgs: Record<string, unknown>,
  outputsByStepKey: Map<string, Record<string, unknown>>,
): Record<string, unknown> {
  const resolved: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(rawArgs)) {
    if (typeof value === 'string') {
      const match = value.trim().match(FULL_REF_PATTERN);
      if (match && match[1] && match[2]) {
        const sourceStepKey = match[1];
        const fieldName = match[2];
        const sourceOutput = outputsByStepKey.get(sourceStepKey);
        if (!sourceOutput || !(fieldName in sourceOutput)) {
          throw new OrchestratorError(
            'UNRESOLVED_TEMPLATE_REFERENCE',
            `Cannot resolve "${value}" for argument "${key}": "${sourceStepKey}.${fieldName}" is not available.`,
            409,
            { argument: key, sourceStepKey, fieldName },
          );
        }
        resolved[key] = sourceOutput[fieldName];
        continue;
      }
    }
    resolved[key] = value;
  }

  return resolved;
}
