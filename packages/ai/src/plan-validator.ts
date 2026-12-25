import { GeminiOutputValidationError } from './errors';
import { ExecutionPlanSchema, type ExecutionPlan, type ValidatedPlanStep } from './schemas';

const TEMPLATE_REF_PATTERN = /^\{\{step_[a-z0-9_]+\.[a-zA-Z0-9_]+\}\}$/;
const EMAIL_LITERAL_PATTERN = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const PAYMENT_ID_LITERAL_PATTERN = /^pay_[A-Za-z0-9_]+$/;

/**
 * Ensures the model never invents customer email addresses or payment IDs
 * that did not appear in the user prompt (template references like
 * "{{step_1.customerEmail}}" are explicitly permitted).
 */
function assertNoInventedLiterals(
  args: Record<string, unknown>,
  userPromptLower: string,
  stepKey: string,
): void {
  for (const [key, value] of Object.entries(args)) {
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (TEMPLATE_REF_PATTERN.test(trimmed)) continue;

    if (EMAIL_LITERAL_PATTERN.test(trimmed) && !userPromptLower.includes(trimmed.toLowerCase())) {
      throw new GeminiOutputValidationError(
        `Step "${stepKey}" invented email literal "${key}" not present in user prompt. Use "{{step_X.customerEmail}}" instead.`,
      );
    }

    if (
      PAYMENT_ID_LITERAL_PATTERN.test(trimmed) &&
      !userPromptLower.includes(trimmed.toLowerCase())
    ) {
      throw new GeminiOutputValidationError(
        `Step "${stepKey}" invented payment ID "${key}" not present in user prompt. Use "{{step_X.paymentId}}" instead.`,
      );
    }
  }
}

export function validateExecutionPlan(params: {
  plan: ExecutionPlan;
  allowedToolNames: Set<string>;
  userPrompt: string;
}): ExecutionPlan {
  const { plan, allowedToolNames, userPrompt } = params;
  const promptLower = userPrompt.toLowerCase();

  if (plan.clarificationNeeded) {
    if (plan.steps.length > 0) {
      throw new GeminiOutputValidationError(
        'Plans requiring clarification must not include executable steps.',
      );
    }
    const check = ExecutionPlanSchema.safeParse(plan);
    if (!check.success) {
      throw new GeminiOutputValidationError(
        'Clarification plan failed Zod validation.',
        check.error.issues,
      );
    }
    return check.data;
  }

  if (plan.steps.length === 0) {
    throw new GeminiOutputValidationError(
      'Plan must contain at least one step or request clarification.',
    );
  }

  const byKey = new Map<string, ValidatedPlanStep>();
  for (const step of plan.steps) {
    if (!allowedToolNames.has(step.toolName)) {
      throw new GeminiOutputValidationError(
        `Model proposed disallowed or unknown tool "${step.toolName}".`,
      );
    }
    if (byKey.has(step.stepKey)) {
      throw new GeminiOutputValidationError(`Duplicate stepKey "${step.stepKey}" in plan.`);
    }
    assertNoInventedLiterals(step.arguments, promptLower, step.stepKey);
    byKey.set(step.stepKey, step);
  }

  // Dependency reference validation + DFS cycle detection
  const visiting = new Set<string>();
  const visited = new Set<string>();

  const dfs = (key: string) => {
    if (visiting.has(key)) {
      throw new GeminiOutputValidationError(`Cyclic dependency detected involving "${key}".`);
    }
    if (visited.has(key)) return;
    const node = byKey.get(key);
    if (!node) {
      throw new GeminiOutputValidationError(`Unknown step reference "${key}".`);
    }
    visiting.add(key);
    for (const dep of node.dependsOnKeys) {
      if (dep === key) {
        throw new GeminiOutputValidationError(`Step "${key}" cannot depend on itself.`);
      }
      if (!byKey.has(dep)) {
        throw new GeminiOutputValidationError(`Step "${key}" depends on unknown step "${dep}".`);
      }
      dfs(dep);
    }
    visiting.delete(key);
    visited.add(key);
  };

  for (const key of byKey.keys()) {
    dfs(key);
  }

  const finalCheck = ExecutionPlanSchema.safeParse(plan);
  if (!finalCheck.success) {
    throw new GeminiOutputValidationError(
      'Validated execution plan failed final Zod verification.',
      finalCheck.error.issues,
    );
  }

  return finalCheck.data;
}
