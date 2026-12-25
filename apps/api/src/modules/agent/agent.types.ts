import type { RiskLevel } from '@aegis/shared';

export interface ProposedStep {
  stepKey: string;
  dependsOnKeys: string[];
  toolName: string;
  description: string;
  inputPayload: Record<string, unknown>;
  advisoryRisk?: RiskLevel;
}

export interface AgentPlanDraft {
  title: string;
  modelName: string;
  mode: 'mock' | 'gemini';
  steps: ProposedStep[];
}
