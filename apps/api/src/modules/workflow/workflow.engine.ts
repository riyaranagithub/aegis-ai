import { randomUUID } from 'node:crypto';
import {
  LogLevel,
  LogSource,
  PolicyDecision,
  ProviderMode,
  RiskLevel,
  StepStatus,
  WorkflowStatus,
} from '@aegis/shared';
import type { StepRecord, WorkflowRecord } from '../../db/types';
import { hashCanonicalJson } from '../../utils/crypto';
import type { AgentPlanDraft } from '../agent/agent.types';
import { toolRegistry } from '../tools/tool.registry';
import { validatePlanDag } from './dag-validator';
import { evaluateStepRisk } from './risk-engine';
import { assertWorkflowTransition } from './state-machine';

export interface BuiltWorkflowResult {
  workflow: WorkflowRecord;
  gatedSteps: StepRecord[];
}

export class WorkflowEngine {
  public buildFromPlan(params: {
    userPrompt: string;
    plan: AgentPlanDraft;
    createdById: string;
    createdByName: string;
  }): BuiltWorkflowResult {
    const validatedSteps = validatePlanDag(params.plan.steps);
    const now = new Date().toISOString();
    const workflowId = `wf_${randomUUID().replace(/-/g, '').slice(0, 10)}`;
    const traceId = `trc_${randomUUID().replace(/-/g, '').slice(0, 12)}`;

    const planHash = hashCanonicalJson({
      title: params.plan.title,
      steps: validatedSteps.map((s) => ({
        stepKey: s.stepKey,
        dependsOnKeys: s.dependsOnKeys,
        toolName: s.toolName,
        inputPayload: s.inputPayload,
      })),
    });

    const stepRecords: StepRecord[] = validatedSteps.map((step, index) => {
      const tool = toolRegistry.requireEnabled(step.toolName);
      const evaluation = evaluateStepRisk(tool, step.inputPayload, step.advisoryRisk);
      const requiresApproval =
        evaluation.decision === PolicyDecision.REQUIRE_APPROVAL ||
        evaluation.decision === PolicyDecision.REQUIRE_DUAL_APPROVAL;

      const stepId = `stp_${randomUUID().replace(/-/g, '').slice(0, 10)}`;

      return {
        id: stepId,
        workflowId,
        stepKey: step.stepKey,
        sequenceNo: index + 1,
        dependsOnKeys: step.dependsOnKeys,
        toolName: tool.name,
        description: step.description,
        inputPayload: step.inputPayload,
        status:
          index === 0
            ? requiresApproval
              ? StepStatus.AWAITING_APPROVAL
              : StepStatus.READY
            : requiresApproval
              ? StepStatus.AWAITING_APPROVAL
              : StepStatus.BLOCKED_BY_DEPENDENCY,
        reversibility: tool.reversibility,
        riskLevel: evaluation.finalRiskLevel,
        riskScore: evaluation.deterministicScore,
        requiresApproval,
        policyEvaluation: evaluation,
        idempotencyKey: `idem_${workflowId}_${step.stepKey}_v1`,
        attemptCount: 0,
        maxAttempts: 3,
        checkpoints: [
          {
            seq: 1,
            phase: 'PRE_EXECUTION',
            stateHash: hashCanonicalJson({
              stepKey: step.stepKey,
              inputPayload: step.inputPayload,
            }),
            snapshot: {
              gate: requiresApproval ? 'AWAITING_HUMAN_APPROVAL' : 'READY',
              riskScore: evaluation.deterministicScore,
            },
            createdAt: now,
          },
        ],
        version: 1,
      };
    });

    const maxRiskScore = Math.max(...stepRecords.map((s) => s.riskScore), 0);
    const riskLevel =
      maxRiskScore >= 85
        ? RiskLevel.CRITICAL
        : maxRiskScore >= 60
          ? RiskLevel.HIGH
          : maxRiskScore >= 35
            ? RiskLevel.MEDIUM
            : RiskLevel.LOW;

    const gatedSteps = stepRecords.filter((s) => s.requiresApproval);
    const initialStatus =
      gatedSteps.length > 0 ? WorkflowStatus.AWAITING_APPROVAL : WorkflowStatus.PLAN_READY;

    const workflow: WorkflowRecord = {
      id: workflowId,
      traceId,
      title: params.plan.title,
      userPrompt: params.userPrompt,
      status: initialStatus,
      riskLevel,
      maxRiskScore,
      providerMode: ProviderMode.MOCK,
      planHash,
      requiresManualReview: false,
      createdById: params.createdById,
      createdByName: params.createdByName,
      version: 1,
      steps: stepRecords,
      logs: [
        {
          id: `log_${randomUUID().slice(0, 8)}`,
          workflowId,
          stepId: null,
          traceId,
          level: LogLevel.INFO,
          source: LogSource.PLANNER,
          message: `Plan validated (${stepRecords.length} steps, mode=${params.plan.mode}, maxRisk=${maxRiskScore}).`,
          createdAt: now,
        },
        ...(gatedSteps.length > 0
          ? [
              {
                id: `log_${randomUUID().slice(0, 8)}`,
                workflowId,
                stepId: gatedSteps[0]!.id,
                traceId,
                level: LogLevel.WARN,
                source: LogSource.GOVERNANCE,
                message: `${gatedSteps.length} step(s) paused at AWAITING_APPROVAL pending human sign-off.`,
                createdAt: now,
              },
            ]
          : []),
      ],
      createdAt: now,
      updatedAt: now,
    };

    return { workflow, gatedSteps };
  }

  public transitionStatus(workflow: WorkflowRecord, nextStatus: WorkflowStatus): WorkflowRecord {
    assertWorkflowTransition(workflow.status, nextStatus);
    workflow.status = nextStatus;
    workflow.version += 1;
    workflow.updatedAt = new Date().toISOString();
    return workflow;
  }
}

export const workflowEngine = new WorkflowEngine();
