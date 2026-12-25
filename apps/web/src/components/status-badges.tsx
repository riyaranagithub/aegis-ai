import {
  ApprovalStatus,
  ReversibilityClass,
  RiskLevel,
  StepStatus,
  WorkflowStatus,
} from '@aegis/shared';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  RotateCcw,
  ShieldAlert,
  SkipForward,
  XCircle,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';

export function RiskBadge({ level, score }: { level: RiskLevel; score?: number }) {
  const map: Record<
    RiskLevel,
    { variant: 'emerald' | 'amber' | 'orange' | 'rose'; label: string }
  > = {
    [RiskLevel.LOW]: { variant: 'emerald', label: 'LOW' },
    [RiskLevel.MEDIUM]: { variant: 'amber', label: 'MEDIUM' },
    [RiskLevel.HIGH]: { variant: 'orange', label: 'HIGH' },
    [RiskLevel.CRITICAL]: { variant: 'rose', label: 'CRITICAL' },
  };
  const cfg = map[level];
  return (
    <Badge variant={cfg.variant}>
      {level === RiskLevel.CRITICAL && <ShieldAlert className="h-3 w-3" />}
      {cfg.label}
      {score !== undefined ? ` · ${score}` : ''}
    </Badge>
  );
}

export function WorkflowStatusBadge({ status }: { status: WorkflowStatus }) {
  switch (status) {
    case WorkflowStatus.COMPLETED:
      return (
        <Badge variant="emerald">
          <CheckCircle2 className="h-3 w-3" /> Completed
        </Badge>
      );
    case WorkflowStatus.EXECUTING:
    case WorkflowStatus.PLANNING:
      return (
        <Badge variant="cyan">
          <Loader2 className="h-3 w-3 animate-spin" /> Running
        </Badge>
      );
    case WorkflowStatus.AWAITING_APPROVAL:
      return (
        <Badge variant="amber">
          <Clock className="h-3 w-3" /> Pending Approval
        </Badge>
      );
    case WorkflowStatus.FAILED:
    case WorkflowStatus.COMPENSATION_FAILED:
      return (
        <Badge variant="rose">
          <XCircle className="h-3 w-3" /> Failed
        </Badge>
      );
    case WorkflowStatus.ROLLED_BACK:
    case WorkflowStatus.PARTIALLY_ROLLED_BACK:
    case WorkflowStatus.COMPENSATING:
      return (
        <Badge variant="violet">
          <RotateCcw className="h-3 w-3" /> Rolled Back
        </Badge>
      );
    case WorkflowStatus.REJECTED:
    case WorkflowStatus.POLICY_BLOCKED:
      return (
        <Badge variant="rose">
          <AlertTriangle className="h-3 w-3" />{' '}
          {status === WorkflowStatus.REJECTED ? 'Rejected' : 'Blocked'}
        </Badge>
      );
    default:
      return <Badge variant="neutral">{status.replace(/_/g, ' ')}</Badge>;
  }
}

export function StepStatusBadge({ status }: { status: StepStatus }) {
  switch (status) {
    case StepStatus.COMPLETED:
      return (
        <Badge variant="emerald">
          <CheckCircle2 className="h-3 w-3" /> Completed
        </Badge>
      );
    case StepStatus.RUNNING:
    case StepStatus.RECONCILING:
    case StepStatus.RETRYING:
      return (
        <Badge variant="cyan">
          <Loader2 className="h-3 w-3 animate-spin" /> {status.replace(/_/g, ' ')}
        </Badge>
      );
    case StepStatus.AWAITING_APPROVAL:
      return (
        <Badge variant="amber">
          <Clock className="h-3 w-3" /> Awaiting Approval
        </Badge>
      );
    case StepStatus.FAILED:
    case StepStatus.COMPENSATION_FAILED:
      return (
        <Badge variant="rose">
          <XCircle className="h-3 w-3" /> Failed
        </Badge>
      );
    case StepStatus.COMPENSATED:
      return (
        <Badge variant="violet">
          <RotateCcw className="h-3 w-3" /> Compensated
        </Badge>
      );
    case StepStatus.SKIPPED:
    case StepStatus.SKIPPED_NON_REVERSIBLE:
      return (
        <Badge variant="neutral">
          <SkipForward className="h-3 w-3" />{' '}
          {status === StepStatus.SKIPPED_NON_REVERSIBLE ? 'Non-Reversible' : 'Skipped'}
        </Badge>
      );
    default:
      return <Badge variant="neutral">Waiting</Badge>;
  }
}

export function ReversibilityBadge({ value }: { value: ReversibilityClass }) {
  if (value === ReversibilityClass.COMPENSATABLE) {
    return <Badge variant="cyan">Reversible</Badge>;
  }
  if (value === ReversibilityClass.SEMI_REVERSIBLE) {
    return <Badge variant="amber">Semi-Reversible</Badge>;
  }
  return <Badge variant="rose">Non-Reversible</Badge>;
}

export function ApprovalStatusBadge({ status }: { status: ApprovalStatus }) {
  switch (status) {
    case ApprovalStatus.APPROVED:
      return <Badge variant="emerald">Approved</Badge>;
    case ApprovalStatus.REJECTED:
      return <Badge variant="rose">Rejected</Badge>;
    case ApprovalStatus.PENDING:
      return <Badge variant="amber">Pending</Badge>;
    default:
      return <Badge variant="neutral">{status.replace(/_/g, ' ')}</Badge>;
  }
}
