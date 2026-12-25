import { DEFAULT_OPERATION_RULES, DEFAULT_POLICY_CONFIG } from './default-policy';
import type {
  GovernancePolicyConfig,
  OperationPolicyRule,
  PolicyDecision,
  PolicyEvaluationInput,
  PolicyEvaluationResult,
  PolicyRiskLevel,
  TriggeredPolicyRule,
} from './types';

const RISK_RANK: Record<PolicyRiskLevel, number> = {
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
  CRITICAL: 4,
};

const ADVISORY_SCORE_FLOOR: Record<PolicyRiskLevel, number> = {
  LOW: 10,
  MEDIUM: 40,
  HIGH: 68,
  CRITICAL: 90,
};

export function scoreToRiskLevel(score: number): PolicyRiskLevel {
  if (score >= 85) return 'CRITICAL';
  if (score >= 60) return 'HIGH';
  if (score >= 35) return 'MEDIUM';
  return 'LOW';
}

const SENSITIVE_CUSTOMER_FIELDS = ['email', 'phone', 'name'];

function extractAmount(args?: Record<string, unknown>): number {
  if (!args) return 0;
  if (typeof args.amount === 'number' && Number.isFinite(args.amount)) return args.amount;
  if (typeof args.amountInr === 'number' && Number.isFinite(args.amountInr)) return args.amountInr;
  return 0;
}

/**
 * Deterministic backend Risk Classification & Policy Engine.
 *
 * Security Guarantees:
 * - Deny-by-default for any unknown/unsupported operation.
 * - Role permissions validated before allowing execution or approval gating.
 * - Monotonic risk merging: an LLM suggestion can ONLY raise risk, NEVER lower
 *   a deterministic floor or bypass mandatory human approval.
 */
export class PolicyEngine {
  private config: GovernancePolicyConfig;
  private readonly rulesByOperation = new Map<string, OperationPolicyRule>();
  private readonly rulesList: OperationPolicyRule[];

  constructor(
    config: Partial<GovernancePolicyConfig> = {},
    rules: OperationPolicyRule[] = DEFAULT_OPERATION_RULES,
  ) {
    this.config = { ...DEFAULT_POLICY_CONFIG, ...config };
    this.rulesList = rules;
    for (const rule of rules) {
      this.rulesByOperation.set(rule.operation, rule);
      if (rule.aliases) {
        for (const alias of rule.aliases) {
          this.rulesByOperation.set(alias, rule);
        }
      }
    }
  }

  public getConfig(): GovernancePolicyConfig {
    return { ...this.config };
  }

  public updateConfig(patch: Partial<GovernancePolicyConfig>): GovernancePolicyConfig {
    this.config = {
      ...this.config,
      ...patch,
    };
    return this.getConfig();
  }

  public listRules(): OperationPolicyRule[] {
    return this.rulesList.map((r) => ({
      ...r,
      allowedRoles: [...r.allowedRoles],
      ...(r.aliases ? { aliases: [...r.aliases] } : {}),
    }));
  }

  public evaluate(input: PolicyEvaluationInput): PolicyEvaluationResult {
    const evaluatedAt = new Date().toISOString();
    const triggeredRules: TriggeredPolicyRule[] = [];
    const args = input.args ?? {};

    // Step 1: Lookup explicit rule (DENY BY DEFAULT for unknown operations)
    const rule = this.rulesByOperation.get(input.operation);
    if (!rule) {
      triggeredRules.push({
        ruleId: 'DENY_BY_DEFAULT_UNKNOWN_OPERATION',
        severity: 'HIGH',
        effect: 'DENY',
        reason: `Operation "${input.operation}" is unknown or unsupported and is denied by default.`,
      });

      return {
        policyVersion: this.config.policyVersion,
        operation: input.operation,
        matchedRuleId: 'DENY_BY_DEFAULT_UNKNOWN_OPERATION',
        allowed: false,
        decision: 'DENY',
        riskLevel: 'HIGH',
        deterministicScore: 80,
        llmSuggestedRisk: input.llmSuggestedRisk ?? null,
        llmOverrideBlocked: Boolean(
          input.llmSuggestedRisk && RISK_RANK[input.llmSuggestedRisk] < RISK_RANK.HIGH,
        ),
        approvalRequired: true,
        requiredApprovals: 1,
        permissionValid: false,
        triggeredRules,
        evaluatedAt,
      };
    }

    // Step 2: Validate user permissions (RBAC)
    const permissionValid = rule.allowedRoles.includes(input.actorRole);
    if (!permissionValid) {
      triggeredRules.push({
        ruleId: 'RBAC_PERMISSION_DENIED',
        severity: 'HIGH',
        effect: 'DENY',
        reason: `Role "${input.actorRole}" is not authorized to perform "${input.operation}".`,
      });
      return {
        policyVersion: this.config.policyVersion,
        operation: input.operation,
        matchedRuleId: rule.ruleId,
        allowed: false,
        decision: 'DENY',
        riskLevel: rule.baseRiskLevel,
        deterministicScore: Math.max(rule.baseRiskScore, 65),
        llmSuggestedRisk: input.llmSuggestedRisk ?? null,
        llmOverrideBlocked: Boolean(
          input.llmSuggestedRisk &&
          RISK_RANK[input.llmSuggestedRisk] < RISK_RANK[rule.baseRiskLevel],
        ),
        approvalRequired: rule.requiresApproval,
        requiredApprovals: rule.requiredApprovals ?? (rule.requiresApproval ? 1 : 0),
        permissionValid: false,
        triggeredRules,
        evaluatedAt,
      };
    }

    // Step 3: Base deterministic score & approval policy
    let score = rule.baseRiskScore;
    let approvalRequired = rule.requiresApproval;
    let requiredApprovals = rule.requiredApprovals ?? (rule.requiresApproval ? 1 : 0);

    triggeredRules.push({
      ruleId: rule.ruleId,
      severity: rule.baseRiskLevel,
      effect: approvalRequired ? 'REQUIRE_APPROVAL' : 'AUTO_ALLOW',
      reason: rule.description,
    });

    // Step 4: Dynamic payload & configuration policy checks
    const amount = extractAmount(args);

    if (rule.category === 'FINANCIAL_MUTATION') {
      if (amount > this.config.criticalAmountThresholdInr) {
        score = Math.max(score, 92);
        approvalRequired = true;
        requiredApprovals = 2;
        triggeredRules.push({
          ruleId: 'AMOUNT_THRESHOLD_CRITICAL',
          severity: 'CRITICAL',
          effect: 'REQUIRE_DUAL_APPROVAL',
          reason: `Amount ₹${amount} exceeds critical dual-approval threshold (₹${this.config.criticalAmountThresholdInr}).`,
        });
      } else if (amount >= this.config.refundApprovalThresholdInr) {
        score = Math.max(score, 76);
        approvalRequired = true;
        requiredApprovals = Math.max(requiredApprovals, 1);
        triggeredRules.push({
          ruleId: 'FINANCIAL_APPROVAL_MANDATORY',
          severity: 'HIGH',
          effect: 'REQUIRE_APPROVAL',
          reason: `Financial operation (₹${amount}) requires mandatory human approval.`,
        });
      }
    }

    if (rule.category === 'EXTERNAL_COMMS' && this.config.requireApprovalForExternalComms) {
      score = Math.max(score, 65);
      approvalRequired = true;
      requiredApprovals = Math.max(requiredApprovals, 1);
      triggeredRules.push({
        ruleId: 'EXTERNAL_COMMS_HIGH_RISK',
        severity: 'HIGH',
        effect: 'REQUIRE_APPROVAL',
        reason: 'External customer communications are non-reversible and require approval.',
      });
    }

    if (rule.category === 'NON_SENSITIVE_UPDATE') {
      const nextStatus = typeof args.status === 'string' ? args.status.toUpperCase() : '';
      if (nextStatus === 'CANCELLED') {
        score = Math.max(score, 72);
        approvalRequired = true;
        requiredApprovals = Math.max(requiredApprovals, 1);
        triggeredRules.push({
          ruleId: 'ORDER_CANCEL_ESCALATION',
          severity: 'HIGH',
          effect: 'REQUIRE_APPROVAL',
          reason: 'Cancelling an order escalates from MEDIUM to HIGH risk and requires approval.',
        });
      } else if (this.config.requireApprovalForMedium) {
        approvalRequired = true;
        requiredApprovals = Math.max(requiredApprovals, 1);
        triggeredRules.push({
          ruleId: 'MEDIUM_APPROVAL_POLICY',
          severity: 'MEDIUM',
          effect: 'REQUIRE_APPROVAL',
          reason: 'Configured policy requires approval for MEDIUM-risk mutations.',
        });
      }
    }

    if (rule.category === 'SENSITIVE_CUSTOMER_UPDATE') {
      const touchesSensitive = SENSITIVE_CUSTOMER_FIELDS.some(
        (field) => args[field] !== undefined && args[field] !== null,
      );
      if (touchesSensitive && this.config.requireApprovalForSensitiveCustomerUpdates) {
        score = Math.max(score, 68);
        approvalRequired = true;
        requiredApprovals = Math.max(requiredApprovals, 1);
        triggeredRules.push({
          ruleId: 'SENSITIVE_PII_UPDATE_GATE',
          severity: 'HIGH',
          effect: 'REQUIRE_APPROVAL',
          reason: 'Updating sensitive customer PII fields (email/phone/name) requires approval.',
        });
      } else {
        // Non-sensitive field only (e.g. city) -> downgrade to MEDIUM unless global policy gates it
        score = 40;
        approvalRequired = this.config.requireApprovalForMedium;
        requiredApprovals = approvalRequired ? 1 : 0;
        triggeredRules.push({
          ruleId: 'NON_SENSITIVE_CUSTOMER_FIELD',
          severity: 'MEDIUM',
          effect: approvalRequired ? 'REQUIRE_APPROVAL' : 'AUTO_ALLOW',
          reason: 'Only non-sensitive customer metadata (e.g., city) is being modified.',
        });
      }
    }

    if (rule.category === 'CUSTOMER_READ' && args.includeUnmaskedPii === true) {
      if (!this.config.unmaskedPiiAllowedRoles.includes(input.actorRole)) {
        triggeredRules.push({
          ruleId: 'UNMASKED_PII_ROLE_DENIED',
          severity: 'HIGH',
          effect: 'DENY',
          reason: `Role "${input.actorRole}" is not allowed to read unmasked customer PII.`,
        });
        return {
          policyVersion: this.config.policyVersion,
          operation: input.operation,
          matchedRuleId: rule.ruleId,
          allowed: false,
          decision: 'DENY',
          riskLevel: 'HIGH',
          deterministicScore: 70,
          llmSuggestedRisk: input.llmSuggestedRisk ?? null,
          llmOverrideBlocked: Boolean(
            input.llmSuggestedRisk && RISK_RANK[input.llmSuggestedRisk] < RISK_RANK.HIGH,
          ),
          approvalRequired: true,
          requiredApprovals: 1,
          permissionValid: false,
          triggeredRules,
          evaluatedAt,
        };
      }
      score = Math.max(score, 42);
      triggeredRules.push({
        ruleId: 'UNMASKED_PII_ELEVATED',
        severity: 'MEDIUM',
        effect: 'AUTO_ALLOW',
        reason: 'Unmasked PII access elevated to MEDIUM risk and logged for audit.',
      });
    }

    // Step 5: Monotonic merge with advisory LLM suggestion (governance gates exempt from self-escalation)
    const deterministicBaselineRisk = scoreToRiskLevel(score);
    let llmOverrideBlocked = false;

    if (input.llmSuggestedRisk && rule.category !== 'GOVERNANCE') {
      if (RISK_RANK[input.llmSuggestedRisk] < RISK_RANK[deterministicBaselineRisk]) {
        llmOverrideBlocked = true;
        triggeredRules.push({
          ruleId: 'LLM_RISK_DOWNGRADE_BLOCKED',
          severity: deterministicBaselineRisk,
          effect: approvalRequired ? 'REQUIRE_APPROVAL' : 'AUTO_ALLOW',
          reason: `LLM suggested "${input.llmSuggestedRisk}", which was blocked by deterministic floor "${deterministicBaselineRisk}".`,
        });
      } else if (RISK_RANK[input.llmSuggestedRisk] > RISK_RANK[deterministicBaselineRisk]) {
        score = Math.max(score, ADVISORY_SCORE_FLOOR[input.llmSuggestedRisk]);
        triggeredRules.push({
          ruleId: 'LLM_RISK_ESCALATION_ACCEPTED',
          severity: input.llmSuggestedRisk,
          effect:
            input.llmSuggestedRisk === 'CRITICAL'
              ? 'REQUIRE_DUAL_APPROVAL'
              : input.llmSuggestedRisk === 'HIGH'
                ? 'REQUIRE_APPROVAL'
                : 'AUTO_ALLOW',
          reason: `LLM raised risk advisory from "${deterministicBaselineRisk}" to "${input.llmSuggestedRisk}".`,
        });
      }
    }

    const finalRiskLevel = scoreToRiskLevel(Math.min(100, score));
    if (finalRiskLevel === 'HIGH' || finalRiskLevel === 'CRITICAL') {
      approvalRequired = true;
      requiredApprovals = finalRiskLevel === 'CRITICAL' ? 2 : Math.max(requiredApprovals, 1);
    }

    let decision: PolicyDecision = 'AUTO_ALLOW';
    if (finalRiskLevel === 'CRITICAL' || requiredApprovals >= 2) {
      decision = 'REQUIRE_DUAL_APPROVAL';
    } else if (approvalRequired) {
      decision = 'REQUIRE_APPROVAL';
    }

    return {
      policyVersion: this.config.policyVersion,
      operation: input.operation,
      matchedRuleId: rule.ruleId,
      allowed: true,
      decision,
      riskLevel: finalRiskLevel,
      deterministicScore: Math.min(100, score),
      llmSuggestedRisk: input.llmSuggestedRisk ?? null,
      llmOverrideBlocked,
      approvalRequired,
      requiredApprovals: approvalRequired ? requiredApprovals : 0,
      permissionValid: true,
      triggeredRules,
      evaluatedAt,
    };
  }
}
