import type { PolicyDecision, RiskLevel } from '@aegis/shared';
import type { PolicyEvaluationRecord } from '../../db/types';
import { policyService } from '../governance/policy.service';
import type { ToolDefinition } from '../tools/tool.types';

/**
 * Adapts workflow-engine step evaluation to the centralized @aegis/governance
 * PolicyEngine. Every risk classification is logged into the append-only audit log.
 */
export function evaluateStepRisk(
  tool: ToolDefinition,
  inputPayload: Record<string, unknown>,
  advisoryRisk?: RiskLevel,
): PolicyEvaluationRecord {
  const result = policyService.evaluateAndAudit({
    operation: tool.name,
    actorRole: 'OPERATOR',
    args: inputPayload,
    llmSuggestedRisk: advisoryRisk ?? null,
    resourceId: tool.name,
  });

  return {
    policyVersion: result.policyVersion,
    llmSuggestedRisk: result.llmSuggestedRisk as RiskLevel | null,
    deterministicScore: result.deterministicScore,
    finalRiskLevel: result.riskLevel as RiskLevel,
    decision: result.decision as PolicyDecision,
    triggeredRules: result.triggeredRules.map((r) => ({
      ruleId: r.ruleId,
      severity: r.severity as RiskLevel,
      reason: r.reason,
    })),
  };
}
