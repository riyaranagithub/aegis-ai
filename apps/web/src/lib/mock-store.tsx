'use client';

import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import {
  ApprovalStatus,
  LogLevel,
  LogSource,
  ProviderMode,
  ReversibilityClass,
  RiskLevel,
  StepStatus,
  WorkflowStatus,
} from '@aegis/shared';
import {
  INITIAL_APPROVALS,
  INITIAL_AUDIT,
  INITIAL_TOOLS,
  INITIAL_WORKFLOWS,
  type ConnectedTool,
  type MockApproval,
  type MockAuditEntry,
  type MockStep,
  type MockWorkflow,
} from './mock-data';

interface CreateWorkflowInput {
  title: string;
  userPrompt: string;
  steps: Array<{
    toolName: string;
    description: string;
    riskLevel: RiskLevel;
    riskScore: number;
    reversibility: ReversibilityClass;
    requiresApproval: boolean;
    inputPayload: Record<string, unknown>;
  }>;
}

interface SecurityPrefs {
  requireApprovalForPayments: boolean;
  dualApprovalAboveThreshold: boolean;
  blockSelfApproval: boolean;
  redactPiiInLogs: boolean;
  autoRollbackOnPermanentError: boolean;
}

interface NotificationPrefs {
  approvalRequests: boolean;
  failureAndRollback: boolean;
  nonReversibleAlerts: boolean;
  weeklyAuditDigest: boolean;
}

interface AegisMockContextValue {
  workflows: MockWorkflow[];
  approvals: MockApproval[];
  auditTrail: MockAuditEntry[];
  tools: ConnectedTool[];
  securityPrefs: SecurityPrefs;
  notificationPrefs: NotificationPrefs;
  decideApproval: (id: string, decision: 'APPROVE' | 'REJECT', note?: string) => void;
  createWorkflowFromPlan: (input: CreateWorkflowInput) => MockWorkflow;
  retryFailedStep: (workflowId: string, stepId: string) => void;
  triggerRollback: (workflowId: string) => void;
  toggleTool: (toolId: string) => void;
  setSecurityPrefs: React.Dispatch<React.SetStateAction<SecurityPrefs>>;
  setNotificationPrefs: React.Dispatch<React.SetStateAction<NotificationPrefs>>;
  resetDemoData: () => void;
}

const AegisMockContext = createContext<AegisMockContextValue | null>(null);

const pseudoHash = () =>
  `sha256:${Math.random().toString(16).slice(2, 8)}...${Math.random().toString(16).slice(2, 6)}`;

export function AegisMockProvider({ children }: { children: React.ReactNode }) {
  const [workflows, setWorkflows] = useState<MockWorkflow[]>(INITIAL_WORKFLOWS);
  const [approvals, setApprovals] = useState<MockApproval[]>(INITIAL_APPROVALS);
  const [auditTrail, setAuditTrail] = useState<MockAuditEntry[]>(INITIAL_AUDIT);
  const [tools, setTools] = useState<ConnectedTool[]>(INITIAL_TOOLS);

  const [securityPrefs, setSecurityPrefs] = useState<SecurityPrefs>({
    requireApprovalForPayments: true,
    dualApprovalAboveThreshold: true,
    blockSelfApproval: true,
    redactPiiInLogs: true,
    autoRollbackOnPermanentError: true,
  });

  const [notificationPrefs, setNotificationPrefs] = useState<NotificationPrefs>({
    approvalRequests: true,
    failureAndRollback: true,
    nonReversibleAlerts: true,
    weeklyAuditDigest: false,
  });

  const appendAudit = useCallback(
    (entry: Omit<MockAuditEntry, 'id' | 'prevHash' | 'eventHash' | 'timestamp'>) => {
      setAuditTrail((prev) => {
        const latestHash = prev[0]?.eventHash ?? '000000...genesis';
        return [
          {
            ...entry,
            id: `aud-${Date.now().toString().slice(-5)}`,
            prevHash: latestHash,
            eventHash: pseudoHash(),
            timestamp: new Date().toISOString(),
          },
          ...prev,
        ];
      });
    },
    [],
  );

  const decideApproval = useCallback(
    (id: string, decision: 'APPROVE' | 'REJECT', note?: string) => {
      const target = approvals.find((a) => a.id === id);
      if (!target || target.status !== ApprovalStatus.PENDING) return;

      const now = new Date().toISOString();
      const nextStatus = decision === 'APPROVE' ? ApprovalStatus.APPROVED : ApprovalStatus.REJECTED;

      setApprovals((prev) =>
        prev.map((a) =>
          a.id === id
            ? {
                ...a,
                status: nextStatus,
                decidedBy: 'Siddharth Rao (Demo Admin)',
                decidedAt: now,
                decisionNote:
                  note?.trim() ||
                  (decision === 'APPROVE'
                    ? 'Approved in AEGIS Approval Centre (simulated).'
                    : 'Rejected by approver (simulated).'),
              }
            : a,
        ),
      );

      setWorkflows((prev) =>
        prev.map((wf) => {
          if (wf.id !== target.workflowId) return wf;
          const updatedSteps = wf.steps.map((step) => {
            if (step.id !== target.stepId) {
              if (
                decision === 'APPROVE' &&
                step.dependsOnKeys.includes(target.stepKey) &&
                step.status === StepStatus.BLOCKED_BY_DEPENDENCY
              ) {
                return step;
              }
              return step;
            }
            return decision === 'APPROVE'
              ? {
                  ...step,
                  status: StepStatus.AWAITING_APPROVAL,
                  attemptCount: step.attemptCount,
                  checkpoints: [
                    ...step.checkpoints,
                    {
                      seq: step.checkpoints.length + 1,
                      phase: 'PRE_EXECUTION' as const,
                      stateHash: pseudoHash(),
                      timestamp: now,
                      snapshot: {
                        simulatedOnly: true,
                        approvalRecorded: true,
                        note: 'Backend not connected — external action intentionally not executed.',
                      },
                    },
                  ],
                }
              : { ...step, status: StepStatus.SKIPPED };
          });

          return {
            ...wf,
            status:
              decision === 'APPROVE' ? WorkflowStatus.AWAITING_APPROVAL : WorkflowStatus.REJECTED,
            completedAt: decision === 'REJECT' ? now : undefined,
            updatedAt: now,
            steps: updatedSteps,
            logs: [
              ...wf.logs,
              {
                id: `lg-${Date.now()}`,
                stepKey: target.stepKey,
                level: LogLevel.WARN,
                source: LogSource.WORKER,
                message:
                  decision === 'APPROVE'
                    ? `Mock approval recorded for ${target.toolName}. Waiting for live backend API — no external payment or email was executed.`
                    : `Approval rejected (mock). Workflow halted before external side effect.`,
                timestamp: now,
              },
            ],
          };
        }),
      );

      appendAudit({
        workflowId: target.workflowId,
        workflowTitle: target.workflowTitle,
        actorType: 'USER',
        actor: 'Siddharth Rao (Demo)',
        action: decision === 'APPROVE' ? 'approval.approved' : 'approval.rejected',
        resource: `approval:${id}`,
      });
    },
    [approvals, appendAudit],
  );

  const createWorkflowFromPlan = useCallback(
    (input: CreateWorkflowInput): MockWorkflow => {
      const now = new Date().toISOString();
      const idNum = Math.floor(1043 + Math.random() * 800);
      const wfId = `wf-${idNum}`;
      const maxRiskScore = Math.max(...input.steps.map((s) => s.riskScore), 10);
      const riskLevel =
        maxRiskScore >= 85
          ? RiskLevel.CRITICAL
          : maxRiskScore >= 60
            ? RiskLevel.HIGH
            : maxRiskScore >= 35
              ? RiskLevel.MEDIUM
              : RiskLevel.LOW;
      const hasGate = input.steps.some((s) => s.requiresApproval);

      const steps: MockStep[] = input.steps.map((s, idx) => ({
        id: `stp-${idNum}-${idx + 1}`,
        stepKey: `step_${idx + 1}`,
        sequenceNo: idx + 1,
        dependsOnKeys: idx === 0 ? [] : [`step_${idx}`],
        toolName: s.toolName,
        description: s.description,
        status:
          idx === 0
            ? s.requiresApproval
              ? StepStatus.AWAITING_APPROVAL
              : StepStatus.COMPLETED
            : s.requiresApproval
              ? StepStatus.AWAITING_APPROVAL
              : StepStatus.BLOCKED_BY_DEPENDENCY,
        reversibility: s.reversibility,
        riskLevel: s.riskLevel,
        riskScore: s.riskScore,
        requiresApproval: s.requiresApproval,
        attemptCount: idx === 0 && !s.requiresApproval ? 1 : 0,
        maxAttempts: 3,
        idempotencyKey: `idem_wf${idNum}_s${idx + 1}_v1`,
        inputPayload: s.inputPayload,
        checkpoints:
          idx === 0 && !s.requiresApproval
            ? [
                {
                  seq: 1,
                  phase: 'POST_EXECUTION',
                  stateHash: pseudoHash(),
                  timestamp: now,
                  snapshot: { simulated: true, status: 'OK' },
                },
              ]
            : [],
      }));

      const newWf: MockWorkflow = {
        id: wfId,
        traceId: `trc_${Math.random().toString(16).slice(2, 12)}`,
        title: input.title,
        userPrompt: input.userPrompt,
        requestedBy: 'Siddharth Rao (Demo)',
        status: hasGate ? WorkflowStatus.AWAITING_APPROVAL : WorkflowStatus.COMPLETED,
        riskLevel,
        maxRiskScore,
        providerMode: ProviderMode.MOCK,
        requiresManualReview: false,
        planHash: pseudoHash(),
        startedAt: now,
        completedAt: hasGate ? undefined : now,
        createdAt: now,
        updatedAt: now,
        steps,
        logs: [
          {
            id: `lg-${Date.now()}-1`,
            level: LogLevel.INFO,
            source: LogSource.PLANNER,
            message: `Simulated plan created with ${steps.length} step(s). Local mock state only.`,
            timestamp: now,
          },
        ],
      };

      setWorkflows((prev) => [newWf, ...prev]);

      const gatedStep = steps.find((s) => s.requiresApproval);
      if (gatedStep) {
        const newApproval: MockApproval = {
          id: `apr-${Math.floor(205 + Math.random() * 700)}`,
          workflowId: wfId,
          workflowTitle: input.title,
          stepId: gatedStep.id,
          stepKey: gatedStep.stepKey,
          toolName: gatedStep.toolName,
          requestedBy: 'Siddharth Rao (Demo)',
          humanSummary: gatedStep.description,
          riskLevel: gatedStep.riskLevel,
          riskScore: gatedStep.riskScore,
          reversibility: gatedStep.reversibility,
          requiredApprovals: gatedStep.riskLevel === RiskLevel.CRITICAL ? 2 : 1,
          triggeredRules: [
            {
              ruleId: 'POLICY_SIM_GATE',
              reason: `Deterministic risk floor (${gatedStep.riskScore}/100) requires approval.`,
            },
          ],
          payloadPreview: gatedStep.inputPayload,
          status: ApprovalStatus.PENDING,
          expiresAt: new Date(Date.now() + 4 * 3600 * 1000).toISOString(),
          createdAt: now,
        };
        setApprovals((prev) => [newApproval, ...prev]);
      }

      appendAudit({
        workflowId: wfId,
        workflowTitle: input.title,
        actorType: 'AGENT',
        actor: 'gemini-planner (sim)',
        action: 'workflow.created_from_chat',
        resource: `workflow:${wfId}`,
      });

      return newWf;
    },
    [appendAudit],
  );

  const retryFailedStep = useCallback(
    (workflowId: string, stepId: string) => {
      const now = new Date().toISOString();
      const wfTarget = workflows.find((w) => w.id === workflowId);
      if (!wfTarget) return;

      setWorkflows((prev) =>
        prev.map((wf) => {
          if (wf.id !== workflowId) return wf;
          const nextSteps = wf.steps.map((step) =>
            step.id === stepId
              ? {
                  ...step,
                  status: StepStatus.COMPLETED,
                  attemptCount: step.attemptCount + 1,
                  error: undefined,
                  checkpoints: [
                    ...step.checkpoints,
                    {
                      seq: step.checkpoints.length + 1,
                      phase: 'RECONCILED' as const,
                      stateHash: pseudoHash(),
                      timestamp: now,
                      snapshot: { simulatedRetry: true, outcome: 'RECOVERED' },
                    },
                  ],
                }
              : step,
          );
          return {
            ...wf,
            status: WorkflowStatus.COMPLETED,
            requiresManualReview: false,
            completedAt: now,
            updatedAt: now,
            steps: nextSteps,
            logs: [
              ...wf.logs,
              {
                id: `lg-${Date.now()}`,
                level: LogLevel.INFO,
                source: LogSource.RECONCILER,
                message: 'Manual retry executed (simulated). Step reconciled and completed.',
                timestamp: now,
              },
            ],
          };
        }),
      );

      appendAudit({
        workflowId,
        workflowTitle: wfTarget.title,
        actorType: 'USER',
        actor: 'Siddharth Rao (Demo)',
        action: 'step.retried_recovered',
        resource: `step:${stepId}`,
      });
    },
    [workflows, appendAudit],
  );

  const triggerRollback = useCallback(
    (workflowId: string) => {
      const now = new Date().toISOString();
      const wfTarget = workflows.find((w) => w.id === workflowId);
      if (!wfTarget) return;

      setWorkflows((prev) =>
        prev.map((wf) => {
          if (wf.id !== workflowId) return wf;
          const nextSteps = wf.steps.map((step) => {
            if (step.status !== StepStatus.COMPLETED) return step;
            if (step.reversibility === ReversibilityClass.NON_REVERSIBLE) {
              return {
                ...step,
                status: StepStatus.SKIPPED_NON_REVERSIBLE,
                compensation: {
                  toolName: null,
                  strategy: 'MANUAL_TASK' as const,
                  status: 'SKIPPED_NON_REVERSIBLE' as const,
                  note: 'Non-reversible action flagged for manual review (simulated).',
                },
              };
            }
            return {
              ...step,
              status: StepStatus.COMPENSATED,
              compensation: {
                toolName: step.toolName.includes('payment') ? 'payment.refund' : 'record.revert',
                strategy: 'AUTO_REVERSE' as const,
                status: 'COMPLETED' as const,
                note: 'Reverse compensating action executed (simulated).',
              },
              checkpoints: [
                ...step.checkpoints,
                {
                  seq: step.checkpoints.length + 1,
                  phase: 'POST_COMPENSATION' as const,
                  stateHash: pseudoHash(),
                  timestamp: now,
                  snapshot: { simulatedRollback: true },
                },
              ],
            };
          });
          return {
            ...wf,
            status: WorkflowStatus.ROLLED_BACK,
            requiresManualReview: false,
            completedAt: now,
            updatedAt: now,
            steps: nextSteps,
            logs: [
              ...wf.logs,
              {
                id: `lg-${Date.now()}`,
                level: LogLevel.WARN,
                source: LogSource.WORKER,
                message: 'Saga rollback completed (simulated). Reversible steps compensated.',
                timestamp: now,
              },
            ],
          };
        }),
      );

      appendAudit({
        workflowId,
        workflowTitle: wfTarget.title,
        actorType: 'USER',
        actor: 'Siddharth Rao (Demo)',
        action: 'workflow.rolled_back',
        resource: `workflow:${workflowId}`,
      });
    },
    [workflows, appendAudit],
  );

  const toggleTool = useCallback((toolId: string) => {
    setTools((prev) => prev.map((t) => (t.id === toolId ? { ...t, enabled: !t.enabled } : t)));
  }, []);

  const resetDemoData = useCallback(() => {
    setWorkflows(INITIAL_WORKFLOWS);
    setApprovals(INITIAL_APPROVALS);
    setAuditTrail(INITIAL_AUDIT);
    setTools(INITIAL_TOOLS);
  }, []);

  const value = useMemo<AegisMockContextValue>(
    () => ({
      workflows,
      approvals,
      auditTrail,
      tools,
      securityPrefs,
      notificationPrefs,
      decideApproval,
      createWorkflowFromPlan,
      retryFailedStep,
      triggerRollback,
      toggleTool,
      setSecurityPrefs,
      setNotificationPrefs,
      resetDemoData,
    }),
    [
      workflows,
      approvals,
      auditTrail,
      tools,
      securityPrefs,
      notificationPrefs,
      decideApproval,
      createWorkflowFromPlan,
      retryFailedStep,
      triggerRollback,
      toggleTool,
      resetDemoData,
    ],
  );

  return <AegisMockContext.Provider value={value}>{children}</AegisMockContext.Provider>;
}

export function useAegisMock() {
  const ctx = useContext(AegisMockContext);
  if (!ctx) throw new Error('useAegisMock must be used within AegisMockProvider');
  return ctx;
}
