import {
  AegisPlanGenerator,
  buildDeterministicPlan,
  GeminiService,
  GeminiServiceError,
  type ExecutionPlan,
  type ToolCatalogEntry,
} from '@aegis/ai';
import { RiskLevel } from '@aegis/shared';
import { env, getGeminiApiKey } from '../../config/env';
import { AppError, ValidationError } from '../../errors/app-error';
import { logger } from '../../utils/logger';
import { toolRegistry } from '../tools/tool.registry';
import type { AgentPlanDraft } from './agent.types';

const TOOL_ARG_HINTS: Record<string, string> = {
  'order.lookup': '{ "orderId"?: string, "invoiceId"?: string, "paymentId"?: string }',
  'payment.verify': '{ "paymentId": string | "{{step_1.paymentId}}" }',
  'refund.check_eligibility':
    '{ "orderId": string, "paymentId": string, "amount": number, "currency": "INR" }',
  'refund.prepare':
    '{ "orderId": string, "paymentId": string, "amount": number, "currency": "INR", "reason": string }',
  'approval.request': '{ "targetStepKey": string, "action": string, "summary": string }',
  'payment.refund':
    '{ "paymentId": string | "{{step_1.paymentId}}", "amountInr": number, "currency"?: string, "reason": string }',
  'payment.charge': '{ "amountInr": number, "target": string, "reason"?: string }',
  'order.update_status': '{ "orderId": string, "status": string, "refundRef"?: string }',
  'email.prepare':
    '{ "to": email | "{{step_1.customerEmail}}", "template": string, "orderId"?: string }',
  'email.send':
    '{ "to": email | "{{step_1.customerEmail}}", "template": string, "orderId"?: string }',
  'ticket.create': '{ "queue": string, "priority": "LOW"|"MEDIUM"|"HIGH", "title": string }',
  'slack.notify': '{ "channel": "#channel", "message": string }',
  'workflow.record_result': '{ "orderId"?: string, "refundRef"?: string, "emailRef"?: string }',
};

const RISK_MAP: Record<string, RiskLevel> = {
  LOW: RiskLevel.LOW,
  MEDIUM: RiskLevel.MEDIUM,
  HIGH: RiskLevel.HIGH,
  CRITICAL: RiskLevel.CRITICAL,
};

export const geminiService = new GeminiService({
  apiKey: getGeminiApiKey(),
  model: env.geminiModel,
  timeoutMs: env.geminiTimeoutMs,
  maxRetries: env.geminiMaxRetries,
  rateLimitRpm: env.geminiRateLimitRpm,
});

const planGenerator = new AegisPlanGenerator(geminiService);

/**
 * AI Agent planning service — strictly separated from execution.
 * - Never executes tools or mutates external systems.
 * - Never invents customer emails, payment IDs, or execution results.
 * - Requests clarification when required entities are missing.
 */
export class AgentPlannerService {
  public getProviderStatus() {
    return {
      mode: env.aiMode,
      ...geminiService.getSafeStatus(),
    };
  }

  /**
   * Planning-only API returning the full structured ExecutionPlan (including
   * clarificationNeeded when critical fields are missing).
   */
  public async planOnly(userPrompt: string): Promise<{
    plan: ExecutionPlan;
    provider: 'gemini' | 'mock';
    model: string;
  }> {
    const enabledTools = toolRegistry.listPublic().filter((t) => t.enabled);
    const allowedToolNames = new Set(enabledTools.map((t) => t.name));

    if (env.aiMode === 'gemini') {
      const availableTools: ToolCatalogEntry[] = enabledTools.map((t) => ({
        name: t.name,
        description: t.description,
        category: t.category,
        reversibility: t.reversibility,
        baseRiskScore: t.baseRiskScore,
        expectedArgsHint: TOOL_ARG_HINTS[t.name],
      }));

      try {
        const result = await planGenerator.generatePlan({
          userPrompt,
          availableTools,
        });

        logger.info('Gemini structured plan validated', {
          model: result.model,
          latencyMs: result.latencyMs,
          stepCount: result.plan.steps.length,
          intentCategory: result.plan.intentCategory,
          clarificationNeeded: result.plan.clarificationNeeded,
          overallRiskLevel: result.plan.overallRiskLevel,
        });

        return {
          plan: result.plan,
          provider: 'gemini',
          model: result.model,
        };
      } catch (err) {
        if (err instanceof GeminiServiceError) {
          logger.warn('Gemini planning failed', {
            code: err.code,
            statusCode: err.statusCode,
            message: err.message,
          });
          throw new AppError(err.message, err.statusCode, err.code, err.details);
        }
        throw err;
      }
    }

    const plan = buildDeterministicPlan(userPrompt, allowedToolNames);
    return {
      plan,
      provider: 'mock',
      model: 'aegis-deterministic-planner-v2',
    };
  }

  /**
   * Adapts a validated ExecutionPlan into the workflow engine draft.
   * Rejects incomplete/ambiguous requests with HTTP 400 clarification response.
   */
  public async createPlan(userPrompt: string): Promise<AgentPlanDraft> {
    const { plan, provider, model } = await this.planOnly(userPrompt);

    if (plan.clarificationNeeded) {
      throw new ValidationError(
        plan.clarificationQuestion ??
          'Additional details are required before generating a safe execution plan.',
        {
          clarificationNeeded: true,
          missingInformation: plan.missingInformation,
          extractedEntities: plan.extractedEntities,
          userIntent: plan.userIntent,
        },
      );
    }

    return {
      title: plan.title,
      modelName: model,
      mode: provider,
      steps: plan.steps.map((s) => ({
        stepKey: s.stepKey,
        dependsOnKeys: s.dependsOnKeys,
        toolName: s.toolName,
        description: s.description,
        inputPayload: s.arguments,
        advisoryRisk: RISK_MAP[s.riskLevel] ?? RiskLevel.HIGH,
      })),
    };
  }
}

export const agentPlanner = new AgentPlannerService();
