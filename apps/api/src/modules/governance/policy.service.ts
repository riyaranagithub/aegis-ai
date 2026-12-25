import {
  PolicyEngine,
  type GovernancePolicyConfig,
  type PolicyEvaluationInput,
  type PolicyEvaluationResult,
} from '@aegis/governance';
import { env } from '../../config/env';
import { auditService } from '../../services/audit.service';
import type { AuthPrincipal } from '../../types/express';

export const policyEngine = new PolicyEngine({
  blockSelfApproval: env.blockSelfApproval,
});

export class PolicyService {
  public getConfig(): GovernancePolicyConfig {
    return policyEngine.getConfig();
  }

  public listRules() {
    return policyEngine.listRules();
  }

  public updateConfig(patch: Partial<GovernancePolicyConfig>, actor: AuthPrincipal) {
    const previous = policyEngine.getConfig();
    const updated = policyEngine.updateConfig(patch);

    auditService.append({
      workflowId: null,
      actorType: 'USER',
      actorId: actor.userId,
      action: 'policy.config_updated',
      resourceType: 'governance_policy',
      resourceId: updated.policyVersion,
      details: { previous, updated, patch },
    });

    return updated;
  }

  /**
   * Evaluates risk & policy deterministically on the backend and ALWAYS records
   * the risk classification decision in the append-only SHA-256 audit log.
   */
  public evaluateAndAudit(
    input: PolicyEvaluationInput & { workflowId?: string | null; resourceId?: string },
  ): PolicyEvaluationResult {
    const result = policyEngine.evaluate(input);

    auditService.append({
      workflowId: input.workflowId ?? null,
      actorType: 'SYSTEM',
      actorId: 'policy-engine',
      action: result.allowed
        ? result.llmOverrideBlocked
          ? 'policy.risk_override_blocked'
          : 'policy.risk_classified'
        : 'policy.operation_denied',
      resourceType: 'policy_evaluation',
      resourceId: input.resourceId ?? input.operation,
      details: {
        policyVersion: result.policyVersion,
        operation: result.operation,
        actorRole: input.actorRole,
        matchedRuleId: result.matchedRuleId,
        decision: result.decision,
        riskLevel: result.riskLevel,
        deterministicScore: result.deterministicScore,
        llmSuggestedRisk: result.llmSuggestedRisk,
        llmOverrideBlocked: result.llmOverrideBlocked,
        approvalRequired: result.approvalRequired,
        requiredApprovals: result.requiredApprovals,
        permissionValid: result.permissionValid,
      },
    });

    return result;
  }
}

export const policyService = new PolicyService();
