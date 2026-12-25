import type { ReversibilityClass } from '@aegis/shared';
import type { ZodTypeAny } from 'zod';

export type ToolCategory = 'PAYMENT' | 'COMMUNICATION' | 'RECORD' | 'NOTIFICATION' | 'GOVERNANCE';

export interface ToolDefinition {
  name: string;
  version: string;
  category: ToolCategory;
  description: string;
  reversibility: ReversibilityClass;
  baseRiskScore: number;
  compensationTool?: string;
  enabled: boolean;
  inputSchema: ZodTypeAny;
  summarizeForHuman: (input: Record<string, unknown>) => string;
}

export interface ToolPublicInfo {
  name: string;
  version: string;
  category: ToolCategory;
  description: string;
  reversibility: ReversibilityClass;
  baseRiskScore: number;
  compensationTool?: string;
  enabled: boolean;
}
