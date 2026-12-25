import { randomUUID } from 'node:crypto';
import { ToolDomainError } from './mock-store';
import type { SafeToolRegistry } from './registry';
import type {
  ApprovalVerifier,
  ToolErrorCode,
  ToolExecutionContext,
  ToolExecutionMetadata,
  ToolExecutionResult,
  ToolRiskLevel,
} from './types';

export interface ToolExecutorOptions {
  registry: SafeToolRegistry;
  approvalVerifier?: ApprovalVerifier;
  onExecuted?: (result: ToolExecutionResult) => void | Promise<void>;
}

/**
 * 7-gate backend tool execution pipeline:
 * 1. Static allowlist lookup & enabled check
 * 2. RBAC permission check
 * 3. Strict Zod argument validation
 * 4. Tool-specific risk evaluation
 * 5. Mandatory approval verification for sensitive tools (fails closed!)
 * 6. Idempotency replay protection
 * 7. Sandboxed mock execution + structured metadata & error capture
 */
export class ToolExecutor {
  private readonly idempotencyCache = new Map<string, ToolExecutionResult>();
  private readonly registry: SafeToolRegistry;
  private readonly approvalVerifier?: ApprovalVerifier;
  private readonly onExecuted?: (result: ToolExecutionResult) => void | Promise<void>;

  constructor(options: ToolExecutorOptions) {
    this.registry = options.registry;
    this.approvalVerifier = options.approvalVerifier;
    this.onExecuted = options.onExecuted;
  }

  public async execute(
    toolName: string,
    rawArgs: unknown,
    ctx: ToolExecutionContext,
  ): Promise<ToolExecutionResult> {
    const startedAtMs = Date.now();
    const startedAt = new Date(startedAtMs).toISOString();
    const executionId = `tex_${randomUUID().replace(/-/g, '').slice(0, 12)}`;

    const buildBlocked = async (params: {
      code: ToolErrorCode;
      message: string;
      details?: unknown;
      category?: ToolExecutionMetadata['category'];
      version?: string;
      riskLevel?: ToolRiskLevel;
      riskScore?: number;
      requiresApproval?: boolean;
      approvalVerified?: boolean;
    }): Promise<ToolExecutionResult> => {
      const completedAt = new Date().toISOString();
      const result: ToolExecutionResult = {
        ok: false,
        status:
          params.code === 'INTERNAL_ERROR' ||
          params.code === 'BUSINESS_ERROR' ||
          params.code === 'NOT_FOUND'
            ? 'FAILED'
            : 'BLOCKED',
        data: null,
        error: {
          code: params.code,
          message: params.message,
          ...(params.details !== undefined ? { details: params.details } : {}),
        },
        metadata: {
          executionId,
          toolName,
          toolVersion: params.version ?? 'unknown',
          category: params.category ?? 'ORDER',
          actorId: ctx.actorId,
          actorRole: ctx.actorRole,
          workflowId: ctx.workflowId,
          stepId: ctx.stepId,
          approvalId: ctx.approvalId,
          idempotencyKey: ctx.idempotencyKey,
          providerMode: 'MOCK',
          simulated: true,
          riskLevel: params.riskLevel ?? 'HIGH',
          riskScore: params.riskScore ?? 0,
          requiresApproval: params.requiresApproval ?? false,
          approvalVerified: params.approvalVerified ?? false,
          replayedFromIdempotency: false,
          durationMs: Date.now() - startedAtMs,
          startedAt,
          completedAt,
        },
      };
      if (this.onExecuted) await this.onExecuted(result);
      return result;
    };

    // Gate 1: Static allowlist & enabled check (prevents arbitrary code execution)
    const entry = this.registry.get(toolName);
    if (!entry) {
      return buildBlocked({
        code: 'TOOL_NOT_FOUND',
        message: `Tool "${toolName}" is not in the static allowlist.`,
      });
    }
    const { tool, enabled } = entry;
    if (!enabled) {
      return buildBlocked({
        code: 'TOOL_DISABLED',
        message: `Tool "${toolName}" is disabled by policy.`,
        category: tool.category,
        version: tool.version,
      });
    }

    // Gate 2: RBAC permission check
    if (!tool.allowedRoles.includes(ctx.actorRole)) {
      return buildBlocked({
        code: 'PERMISSION_DENIED',
        message: `Role "${ctx.actorRole}" is not permitted to invoke "${toolName}".`,
        category: tool.category,
        version: tool.version,
        riskScore: tool.baseRiskScore,
        requiresApproval: tool.requiresApprovalByDefault,
      });
    }

    // Gate 3: Strict Zod schema argument validation
    const parsed = tool.inputSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return buildBlocked({
        code: 'VALIDATION_ERROR',
        message: `Invalid arguments for tool "${toolName}".`,
        details: parsed.error.issues,
        category: tool.category,
        version: tool.version,
        riskScore: tool.baseRiskScore,
        requiresApproval: tool.requiresApprovalByDefault,
      });
    }

    // Gate 4: Tool-specific risk evaluation
    const risk = tool.evaluateRisk(parsed.data);
    const mustApprove = tool.requiresApprovalByDefault || risk.requiresApproval;

    // Gate 5: Mandatory server-side approval verification (fails closed!)
    let approvalVerified = false;
    if (mustApprove) {
      if (!this.approvalVerifier) {
        return buildBlocked({
          code: 'APPROVAL_REQUIRED',
          message: `Sensitive tool "${toolName}" cannot execute without a configured approval verifier.`,
          category: tool.category,
          version: tool.version,
          riskLevel: risk.riskLevel,
          riskScore: risk.riskScore,
          requiresApproval: true,
          approvalVerified: false,
        });
      }

      const verification = await this.approvalVerifier({
        approvalId: ctx.approvalId,
        toolName,
        workflowId: ctx.workflowId,
        stepId: ctx.stepId,
        actorId: ctx.actorId,
        riskLevel: risk.riskLevel,
      });

      if (!verification.valid) {
        return buildBlocked({
          code: 'APPROVAL_REQUIRED',
          message:
            verification.reason ??
            `Valid human approval is required before executing "${toolName}".`,
          category: tool.category,
          version: tool.version,
          riskLevel: risk.riskLevel,
          riskScore: risk.riskScore,
          requiresApproval: true,
          approvalVerified: false,
        });
      }
      approvalVerified = true;
    }

    // Gate 6: Idempotency replay protection
    if (ctx.idempotencyKey) {
      const cacheKey = `${toolName}:${ctx.idempotencyKey}`;
      const cached = this.idempotencyCache.get(cacheKey);
      if (cached) {
        return {
          ...cached,
          metadata: {
            ...cached.metadata,
            replayedFromIdempotency: true,
          },
        };
      }
    }

    // Gate 7: Execute controlled mock handler + record metadata
    try {
      const output = await tool.execute(parsed.data, ctx);
      const completedAt = new Date().toISOString();
      const result: ToolExecutionResult = {
        ok: true,
        status: 'SUCCEEDED',
        data: output,
        error: null,
        metadata: {
          executionId,
          toolName,
          toolVersion: tool.version,
          category: tool.category,
          actorId: ctx.actorId,
          actorRole: ctx.actorRole,
          workflowId: ctx.workflowId,
          stepId: ctx.stepId,
          approvalId: ctx.approvalId,
          idempotencyKey: ctx.idempotencyKey,
          providerMode: 'MOCK',
          simulated: true,
          riskLevel: risk.riskLevel,
          riskScore: risk.riskScore,
          requiresApproval: mustApprove,
          approvalVerified,
          replayedFromIdempotency: false,
          durationMs: Date.now() - startedAtMs,
          startedAt,
          completedAt,
        },
      };

      if (ctx.idempotencyKey) {
        this.idempotencyCache.set(`${toolName}:${ctx.idempotencyKey}`, result);
      }
      if (this.onExecuted) await this.onExecuted(result);
      return result;
    } catch (err) {
      if (err instanceof ToolDomainError) {
        return buildBlocked({
          code: err.code,
          message: err.message,
          category: tool.category,
          version: tool.version,
          riskLevel: risk.riskLevel,
          riskScore: risk.riskScore,
          requiresApproval: mustApprove,
          approvalVerified,
        });
      }
      return buildBlocked({
        code: 'INTERNAL_ERROR',
        message: err instanceof Error ? err.message : 'Unexpected tool execution failure.',
        category: tool.category,
        version: tool.version,
        riskLevel: risk.riskLevel,
        riskScore: risk.riskScore,
        requiresApproval: mustApprove,
        approvalVerified,
      });
    }
  }
}
