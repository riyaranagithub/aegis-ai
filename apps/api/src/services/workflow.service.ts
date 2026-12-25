import type { RiskLevel, WorkflowStatus } from '@aegis/shared';
import { db } from '../db';
import type { WorkflowRecord } from '../db/types';
import { NotFoundError } from '../errors/app-error';
import { agentPlanner } from '../modules/agent/planner.service';
import { approvalEngine } from '../modules/approval/approval.engine';
import { workflowEngine } from '../modules/workflow/workflow.engine';
import type { AuthPrincipal } from '../types/express';
import { auditService } from './audit.service';

export class WorkflowService {
  public async createFromPrompt(prompt: string, actor: AuthPrincipal) {
    const plan = await agentPlanner.createPlan(prompt);
    const { workflow, gatedSteps } = workflowEngine.buildFromPlan({
      userPrompt: prompt,
      plan,
      createdById: actor.userId,
      createdByName: actor.name,
    });

    db.memory.workflows.set(workflow.id, workflow);

    auditService.append({
      workflowId: workflow.id,
      actorType: 'AGENT',
      actorId: plan.modelName,
      action: 'workflow.plan_generated',
      resourceType: 'workflow',
      resourceId: workflow.id,
      details: {
        stepCount: workflow.steps.length,
        maxRiskScore: workflow.maxRiskScore,
        riskLevel: workflow.riskLevel,
      },
    });

    const createdApprovals = gatedSteps.map((step) => {
      const approval = approvalEngine.createForStep(workflow, step);
      db.memory.approvals.set(approval.id, approval);

      auditService.append({
        workflowId: workflow.id,
        actorType: 'SYSTEM',
        actorId: 'governance-engine',
        action: 'approval.requested',
        resourceType: 'approval',
        resourceId: approval.id,
        details: {
          stepKey: step.stepKey,
          toolName: step.toolName,
          riskScore: step.riskScore,
          requiredApprovals: approval.requiredApprovals,
        },
      });

      return approval;
    });

    return {
      workflow,
      approvalsCreated: createdApprovals,
    };
  }

  public list(filters: {
    status?: WorkflowStatus;
    riskLevel?: RiskLevel;
    search?: string;
  }): WorkflowRecord[] {
    const q = filters.search?.toLowerCase();
    return Array.from(db.memory.workflows.values())
      .filter((wf) => {
        if (filters.status && wf.status !== filters.status) return false;
        if (filters.riskLevel && wf.riskLevel !== filters.riskLevel) return false;
        if (
          q &&
          !wf.title.toLowerCase().includes(q) &&
          !wf.traceId.toLowerCase().includes(q) &&
          !wf.createdByName.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public getById(id: string): WorkflowRecord {
    const workflow = db.memory.workflows.get(id);
    if (!workflow) {
      throw new NotFoundError(`Workflow "${id}" was not found.`);
    }
    return workflow;
  }

  public getLogs(id: string) {
    return this.getById(id).logs;
  }
}

export const workflowService = new WorkflowService();
