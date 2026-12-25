import { createPredefinedTools } from './predefined-tools';
import type { PublicToolMetadata, SafeToolDefinition } from './types';

interface RegisteredEntry {
  tool: SafeToolDefinition<unknown, Record<string, unknown>>;
  enabled: boolean;
}

/**
 * Static allowlist tool registry.
 * Arbitrary code execution, eval, and dynamic module loading are forbidden.
 */
export class SafeToolRegistry {
  private readonly entries = new Map<string, RegisteredEntry>();

  constructor(
    tools: SafeToolDefinition<unknown, Record<string, unknown>>[] = createPredefinedTools(),
  ) {
    for (const tool of tools) {
      this.entries.set(tool.name, { tool, enabled: true });
    }
  }

  public get(name: string): RegisteredEntry | undefined {
    return this.entries.get(name);
  }

  public has(name: string): boolean {
    return this.entries.has(name);
  }

  public list(): PublicToolMetadata[] {
    return Array.from(this.entries.values()).map(({ tool, enabled }) => ({
      name: tool.name,
      version: tool.version,
      category: tool.category,
      description: tool.description,
      reversibility: tool.reversibility,
      baseRiskScore: tool.baseRiskScore,
      requiresApprovalByDefault: tool.requiresApprovalByDefault,
      allowedRoles: [...tool.allowedRoles],
      enabled,
    }));
  }

  public setEnabled(name: string, enabled: boolean): PublicToolMetadata | null {
    const entry = this.entries.get(name);
    if (!entry) return null;
    entry.enabled = enabled;
    return {
      name: entry.tool.name,
      version: entry.tool.version,
      category: entry.tool.category,
      description: entry.tool.description,
      reversibility: entry.tool.reversibility,
      baseRiskScore: entry.tool.baseRiskScore,
      requiresApprovalByDefault: entry.tool.requiresApprovalByDefault,
      allowedRoles: [...entry.tool.allowedRoles],
      enabled: entry.enabled,
    };
  }
}
