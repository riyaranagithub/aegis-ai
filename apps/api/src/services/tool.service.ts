import { toolRegistry } from '../modules/tools/tool.registry';
import type { AuthPrincipal } from '../types/express';
import { auditService } from './audit.service';

export class ToolService {
  public list() {
    return toolRegistry.listPublic();
  }

  public updateEnabled(name: string, enabled: boolean, actor: AuthPrincipal) {
    const updated = toolRegistry.setEnabled(name, enabled);

    auditService.append({
      workflowId: null,
      actorType: 'USER',
      actorId: actor.userId,
      action: enabled ? 'tool.enabled' : 'tool.disabled',
      resourceType: 'tool',
      resourceId: name,
      details: { enabled },
    });

    return updated;
  }
}

export const toolService = new ToolService();
