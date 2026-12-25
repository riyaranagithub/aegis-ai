import { Type, type Schema } from '@google/genai';
import { z } from 'zod';

export const RiskLevelSchema = z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
export type PlanRiskLevel = z.infer<typeof RiskLevelSchema>;

export const ToolCatalogEntrySchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().min(1).max(500),
  category: z.enum(['PAYMENT', 'COMMUNICATION', 'RECORD', 'NOTIFICATION', 'GOVERNANCE']),
  reversibility: z.enum(['COMPENSATABLE', 'SEMI_REVERSIBLE', 'NON_REVERSIBLE']),
  baseRiskScore: z.number().int().min(0).max(100),
  expectedArgsHint: z.string().max(400).optional(),
});
export type ToolCatalogEntry = z.infer<typeof ToolCatalogEntrySchema>;

export const PlanRequestSchema = z.object({
  userPrompt: z.string().trim().min(5, 'Prompt must be at least 5 characters.').max(2000),
  availableTools: z.array(ToolCatalogEntrySchema).min(1, 'At least one tool must be provided.'),
  contextHints: z.record(z.string(), z.unknown()).optional(),
});
export type PlanRequest = z.infer<typeof PlanRequestSchema>;

export const ExtractedEntitiesSchema = z.object({
  orderId: z.string().nullable().optional(),
  invoiceId: z.string().nullable().optional(),
  paymentId: z.string().nullable().optional(),
  amount: z.number().positive().nullable().optional(),
  currency: z.string().max(8).nullable().optional(),
  email: z.string().nullable().optional(),
  reason: z.string().max(240).nullable().optional(),
  targetChannel: z.string().max(80).nullable().optional(),
  recipientCount: z.number().int().positive().nullable().optional(),
  sendConfirmationEmail: z.boolean().optional(),
});
export type ExtractedEntities = z.infer<typeof ExtractedEntitiesSchema>;

const RawWireStepSchema = z.object({
  stepKey: z
    .string()
    .regex(/^step_[a-z0-9_]+$/i, 'stepKey must start with "step_" followed by alphanumerics.'),
  sequenceNo: z.number().int().min(1).max(15),
  toolName: z.string().min(1).max(120),
  description: z.string().min(3).max(400),
  argumentsJson: z.string().min(2).max(4000),
  dependsOnKeys: z.array(z.string()).default([]),
  riskLevel: RiskLevelSchema,
  riskReason: z.string().min(3).max(300),
  requiresApproval: z.boolean(),
});

export const RawWireExecutionPlanSchema = z.object({
  userIntent: z.string().min(3).max(300),
  intentCategory: z.string().min(2).max(80).default('GENERAL_OPERATION'),
  title: z.string().min(3).max(160),
  summary: z.string().min(5).max(800),
  extractedEntities: ExtractedEntitiesSchema.default({}),
  missingInformation: z.array(z.string()).default([]),
  requiredTools: z.array(z.string()).max(15),
  steps: z.array(RawWireStepSchema).max(15),
  overallRiskLevel: RiskLevelSchema,
  requiresHumanApproval: z.boolean(),
  clarificationNeeded: z.boolean(),
  clarificationQuestion: z.string().max(400).nullable().optional(),
});

export const ValidatedPlanStepSchema = z.object({
  stepKey: z.string().min(1),
  sequenceNo: z.number().int().min(1).max(15),
  toolName: z.string().min(1),
  description: z.string().min(3),
  arguments: z.record(z.string(), z.unknown()),
  dependsOnKeys: z.array(z.string()),
  riskLevel: RiskLevelSchema,
  riskReason: z.string().min(3),
  requiresApproval: z.boolean(),
});
export type ValidatedPlanStep = z.infer<typeof ValidatedPlanStepSchema>;

export const ExecutionPlanSchema = z.object({
  userIntent: z.string().min(3),
  intentCategory: z.string().min(2),
  title: z.string().min(3),
  summary: z.string().min(5),
  extractedEntities: ExtractedEntitiesSchema,
  missingInformation: z.array(z.string()),
  requiredTools: z.array(z.string()),
  steps: z.array(ValidatedPlanStepSchema),
  overallRiskLevel: RiskLevelSchema,
  requiresHumanApproval: z.boolean(),
  clarificationNeeded: z.boolean(),
  clarificationQuestion: z.string().nullable().optional(),
  policyEnforced: z.literal(true),
  executionAllowedDirectly: z.literal(false),
});
export type ExecutionPlan = z.infer<typeof ExecutionPlanSchema>;

/**
 * Gemini native responseSchema mirroring RawWireExecutionPlanSchema.
 * Dynamic tool arguments are serialized as `argumentsJson` (JSON object string)
 * and parsed + Zod-validated server-side before reaching the workflow engine.
 */
export const GEMINI_EXECUTION_PLAN_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    userIntent: {
      type: Type.STRING,
      description: 'Concise statement of what the user wants to accomplish.',
    },
    intentCategory: {
      type: Type.STRING,
      description:
        'Normalized intent key such as ORDER_REFUND_AND_NOTIFY, ORDER_REFUND, PAYMENT_CHARGE, SUPPORT_TICKET, or GENERAL_OPERATION.',
    },
    title: {
      type: Type.STRING,
      description: 'Short human-readable workflow title.',
    },
    summary: {
      type: Type.STRING,
      description: 'Brief explanation of the proposed plan, dependencies, and governance gates.',
    },
    extractedEntities: {
      type: Type.OBJECT,
      properties: {
        orderId: { type: Type.STRING, nullable: true },
        invoiceId: { type: Type.STRING, nullable: true },
        paymentId: { type: Type.STRING, nullable: true },
        amount: { type: Type.NUMBER, nullable: true },
        currency: { type: Type.STRING, nullable: true },
        email: { type: Type.STRING, nullable: true },
        reason: { type: Type.STRING, nullable: true },
        targetChannel: { type: Type.STRING, nullable: true },
        recipientCount: { type: Type.INTEGER, nullable: true },
        sendConfirmationEmail: { type: Type.BOOLEAN, nullable: true },
      },
    },
    missingInformation: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description:
        'List of required parameters missing from the user request (e.g., ["orderId", "amount"]). Empty if complete.',
    },
    requiredTools: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Unique list of tool names required from the provided catalog.',
    },
    steps: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          stepKey: {
            type: Type.STRING,
            description: 'Unique identifier like step_1, step_2, step_3.',
          },
          sequenceNo: {
            type: Type.INTEGER,
            description: '1-based execution order.',
          },
          toolName: {
            type: Type.STRING,
            description: 'Exact tool name from the provided allowlisted catalog.',
          },
          description: {
            type: Type.STRING,
            description: 'Human-readable summary of what this step does.',
          },
          argumentsJson: {
            type: Type.STRING,
            description:
              'Valid JSON object string. Never invent emails or payment IDs; use {{step_1.field}} placeholders for values retrieved by earlier steps.',
          },
          dependsOnKeys: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Earlier stepKey values that must succeed before this step runs.',
          },
          riskLevel: {
            type: Type.STRING,
            enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'],
          },
          riskReason: {
            type: Type.STRING,
          },
          requiresApproval: {
            type: Type.BOOLEAN,
          },
        },
        required: [
          'stepKey',
          'sequenceNo',
          'toolName',
          'description',
          'argumentsJson',
          'dependsOnKeys',
          'riskLevel',
          'riskReason',
          'requiresApproval',
        ],
      },
    },
    overallRiskLevel: {
      type: Type.STRING,
      enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'],
    },
    requiresHumanApproval: {
      type: Type.BOOLEAN,
    },
    clarificationNeeded: {
      type: Type.BOOLEAN,
    },
    clarificationQuestion: {
      type: Type.STRING,
      nullable: true,
    },
  },
  required: [
    'userIntent',
    'intentCategory',
    'title',
    'summary',
    'extractedEntities',
    'missingInformation',
    'requiredTools',
    'steps',
    'overallRiskLevel',
    'requiresHumanApproval',
    'clarificationNeeded',
  ],
};
