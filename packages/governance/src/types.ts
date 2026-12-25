export type PolicyRiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type PolicyDecision = 'AUTO_ALLOW' | 'REQUIRE_APPROVAL' | 'REQUIRE_DUAL_APPROVAL' | 'DENY';

export type PolicyRole = 'ADMIN' | 'APPROVER' | 'OPERATOR' | 'AUDITOR' | 'VIEWER';

export interface GovernancePolicyConfig {
  policyVersion: string;
  /** Refund/payment amount above which CRITICAL + dual approval is enforced (INR). */
  criticalAmountThresholdInr: number;
  /** Refund/payment amount above which approval is forced (INR; 0 = always require approval). */
  refundApprovalThresholdInr: number;
  /** If true, MEDIUM operations also require human approval. */
  requireApprovalForMedium: boolean;
  /** If true, all external communications (email) require approval. */
  requireApprovalForExternalComms: boolean;
  /** If true, updating sensitive customer fields requires approval. */
  requireApprovalForSensitiveCustomerUpdates: boolean;
  /** Roles allowed to view unmasked customer PII fields. */
  unmaskedPiiAllowedRoles: PolicyRole[];
  /** Prevent a user from approving their own workflow. */
  blockSelfApproval: boolean;
  /** Hard deny-by-default for any unknown or unconfigured operation. */
  denyUnknownOperations: boolean;
}

export interface OperationPolicyRule {
  ruleId: string;
  operation: string;
  aliases?: string[];
  description: string;
  category:
    | 'ORDER_READ'
    | 'PAYMENT_READ'
    | 'CUSTOMER_READ'
    | 'DRY_RUN'
    | 'NON_SENSITIVE_UPDATE'
    | 'REVERSIBLE_SETTING'
    | 'FINANCIAL_MUTATION'
    | 'RECORD_DELETE'
    | 'EXTERNAL_COMMS'
    | 'SENSITIVE_CUSTOMER_UPDATE'
    | 'GOVERNANCE';
  baseRiskLevel: PolicyRiskLevel;
  baseRiskScore: number;
  allowedRoles: PolicyRole[];
  requiresApproval: boolean;
  requiredApprovals?: number;
  reversible: boolean;
}

export interface PolicyEvaluationInput {
  operation: string;
  actorRole: PolicyRole;
  actorId?: string;
  args?: Record<string, unknown>;
  /** Strictly advisory — policy engine NEVER allows this to lower risk or skip approval. */
  llmSuggestedRisk?: PolicyRiskLevel | null;
}

export interface TriggeredPolicyRule {
  ruleId: string;
  severity: PolicyRiskLevel;
  effect: PolicyDecision;
  reason: string;
}

export interface PolicyEvaluationResult {
  policyVersion: string;
  operation: string;
  matchedRuleId: string;
  allowed: boolean;
  decision: PolicyDecision;
  riskLevel: PolicyRiskLevel;
  deterministicScore: number;
  llmSuggestedRisk: PolicyRiskLevel | null;
  llmOverrideBlocked: boolean;
  approvalRequired: boolean;
  requiredApprovals: number;
  permissionValid: boolean;
  triggeredRules: TriggeredPolicyRule[];
  evaluatedAt: string;
}
