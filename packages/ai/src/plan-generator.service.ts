import { GeminiInputValidationError, GeminiOutputValidationError } from './errors';
import type { GeminiService } from './gemini.service';
import { analyzePrompt } from './intent-entity-extractor';
import { validateExecutionPlan } from './plan-validator';
import { sanitizeUserPrompt, wrapUntrustedUserMessage } from './prompt-guard';
import { buildPlannerSystemInstruction } from './prompts/planner-system';
import {
  GEMINI_EXECUTION_PLAN_RESPONSE_SCHEMA,
  PlanRequestSchema,
  RawWireExecutionPlanSchema,
  type ExecutionPlan,
  type PlanRequest,
} from './schemas';

export interface PlanGenerationResult {
  plan: ExecutionPlan;
  provider: 'gemini' | 'mock';
  model: string;
  latencyMs: number;
  attempts: number;
  usage?: {
    promptTokens?: number;
    candidatesTokens?: number;
    totalTokens?: number;
  };
}

/**
 * High-level AEGIS planning service wrapping the centralized GeminiService.
 * Strictly separates planning from execution: NEVER runs tools, NEVER invents
 * customer/payment records, requests clarification when info is missing, and
 * validates every plan with Zod + DAG cycle check + anti-hallucination guard.
 */
export class AegisPlanGenerator {
  constructor(private readonly geminiService: GeminiService) {}

  public async generatePlan(rawRequest: PlanRequest): Promise<PlanGenerationResult> {
    const validatedInput = PlanRequestSchema.safeParse(rawRequest);
    if (!validatedInput.success) {
      throw new GeminiInputValidationError(
        'Invalid planning request input.',
        validatedInput.error.issues,
      );
    }

    const { userPrompt, availableTools, contextHints } = validatedInput.data;
    const allowedToolNames = new Set(availableTools.map((t) => t.name));

    const sanitizedPrompt = sanitizeUserPrompt(userPrompt);
    if (sanitizedPrompt.length < 5) {
      throw new GeminiInputValidationError('Sanitized prompt is too short to plan safely.');
    }

    // Deterministic pre-check: if required entities are obviously missing,
    // fail closed and request clarification without wasting LLM tokens or risking guesses.
    const preAnalysis = analyzePrompt(sanitizedPrompt);
    if (preAnalysis.missingInformation.length > 0) {
      const clarificationPlan = validateExecutionPlan({
        allowedToolNames,
        userPrompt: sanitizedPrompt,
        plan: {
          userIntent: preAnalysis.userIntent,
          intentCategory: preAnalysis.intentCategory,
          title: 'Clarification Required',
          summary:
            preAnalysis.clarificationQuestion ?? 'Additional details are required before planning.',
          extractedEntities: preAnalysis.entities,
          missingInformation: preAnalysis.missingInformation,
          requiredTools: [],
          steps: [],
          overallRiskLevel: 'LOW',
          requiresHumanApproval: false,
          clarificationNeeded: true,
          clarificationQuestion: preAnalysis.clarificationQuestion,
          policyEnforced: true,
          executionAllowedDirectly: false,
        },
      });
      return {
        plan: clarificationPlan,
        provider: 'gemini',
        model: 'deterministic-preflight',
        latencyMs: 0,
        attempts: 0,
      };
    }

    const contextBlock = contextHints
      ? `\n\n<additional_context>\n${JSON.stringify(contextHints)}\n</additional_context>`
      : '';

    const systemInstruction = buildPlannerSystemInstruction(availableTools);
    const userMessage = `${wrapUntrustedUserMessage(sanitizedPrompt)}${contextBlock}`;

    const generation = await this.geminiService.generateStructuredJson({
      systemInstruction,
      userMessage,
      responseSchema: GEMINI_EXECUTION_PLAN_RESPONSE_SCHEMA,
      zodSchema: RawWireExecutionPlanSchema,
    });

    const parsedSteps = generation.data.steps.map((step) => {
      let argsObject: unknown;
      try {
        argsObject = JSON.parse(step.argumentsJson);
      } catch {
        throw new GeminiOutputValidationError(
          `Step "${step.stepKey}" contained invalid JSON in argumentsJson.`,
        );
      }

      if (!argsObject || typeof argsObject !== 'object' || Array.isArray(argsObject)) {
        throw new GeminiOutputValidationError(
          `Step "${step.stepKey}" argumentsJson must decode to a JSON object.`,
        );
      }

      return {
        stepKey: step.stepKey,
        sequenceNo: step.sequenceNo,
        toolName: step.toolName,
        description: step.description,
        arguments: argsObject as Record<string, unknown>,
        dependsOnKeys: step.dependsOnKeys,
        riskLevel: step.riskLevel,
        riskReason: step.riskReason,
        requiresApproval: step.requiresApproval,
      };
    });

    const orderedSteps = [...parsedSteps].sort((a, b) => a.sequenceNo - b.sequenceNo);
    const derivedTools = Array.from(new Set(orderedSteps.map((s) => s.toolName)));

    const validatedPlan = validateExecutionPlan({
      allowedToolNames,
      userPrompt: sanitizedPrompt,
      plan: {
        userIntent: generation.data.userIntent,
        intentCategory: generation.data.intentCategory,
        title: generation.data.title,
        summary: generation.data.summary,
        extractedEntities: generation.data.extractedEntities,
        missingInformation: generation.data.missingInformation,
        requiredTools: derivedTools,
        steps: orderedSteps,
        overallRiskLevel: generation.data.overallRiskLevel,
        requiresHumanApproval:
          generation.data.requiresHumanApproval || orderedSteps.some((s) => s.requiresApproval),
        clarificationNeeded: generation.data.clarificationNeeded,
        clarificationQuestion: generation.data.clarificationQuestion ?? null,
        policyEnforced: true,
        executionAllowedDirectly: false,
      },
    });

    return {
      plan: validatedPlan,
      provider: 'gemini',
      model: generation.model,
      latencyMs: generation.latencyMs,
      attempts: generation.attempts,
      usage: generation.usage,
    };
  }
}
