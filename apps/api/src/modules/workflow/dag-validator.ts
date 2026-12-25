import { ValidationError } from '../../errors/app-error';
import type { ProposedStep } from '../agent/agent.types';
import { toolRegistry } from '../tools/tool.registry';

const MAX_PLAN_STEPS = 15;

export function validatePlanDag(steps: ProposedStep[]): ProposedStep[] {
  if (steps.length === 0) {
    throw new ValidationError('Generated plan contains no executable steps.');
  }
  if (steps.length > MAX_PLAN_STEPS) {
    throw new ValidationError(`Plan exceeds maximum allowed step count (${MAX_PLAN_STEPS}).`);
  }

  const byKey = new Map<string, ProposedStep>();
  for (const step of steps) {
    if (byKey.has(step.stepKey)) {
      throw new ValidationError(`Duplicate step key detected: "${step.stepKey}".`);
    }
    const tool = toolRegistry.requireEnabled(step.toolName);
    const parsedInput = tool.inputSchema.safeParse(step.inputPayload);
    if (!parsedInput.success) {
      throw new ValidationError(
        `Invalid input payload for tool "${step.toolName}".`,
        parsedInput.error.issues,
      );
    }
    byKey.set(step.stepKey, {
      ...step,
      inputPayload: parsedInput.data as Record<string, unknown>,
    });
  }

  // Verify dependency keys exist and detect cycles via DFS
  const visiting = new Set<string>();
  const visited = new Set<string>();

  const dfs = (key: string) => {
    if (visiting.has(key)) {
      throw new ValidationError(`Cycle detected in workflow plan involving "${key}".`);
    }
    if (visited.has(key)) return;
    const node = byKey.get(key);
    if (!node) {
      throw new ValidationError(`Unknown dependency step key "${key}".`);
    }
    visiting.add(key);
    for (const dep of node.dependsOnKeys) {
      if (!byKey.has(dep)) {
        throw new ValidationError(`Step "${key}" depends on unknown step "${dep}".`);
      }
      dfs(dep);
    }
    visiting.delete(key);
    visited.add(key);
  };

  for (const key of byKey.keys()) {
    dfs(key);
  }

  return Array.from(byKey.values());
}
