'use client';

import React, { useEffect, useMemo } from 'react';
import { FlaskConical, Loader2, ShieldAlert } from 'lucide-react';
import { ReversibilityBadge, RiskBadge } from '@/components/status-badges';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Textarea } from '@/components/ui/textarea';
import { useFormValidation } from '@/hooks/use-form-validation';
import type { MockApproval } from '@/lib/mock-data';
import { validators } from '@/lib/validation';

interface ApprovalDialogProps {
  approval: MockApproval | null;
  decision: 'APPROVE' | 'REJECT' | null;
  loading?: boolean;
  onClose: () => void;
  onSubmit: (approval: MockApproval, decision: 'APPROVE' | 'REJECT', note: string) => Promise<void>;
}

export function ApprovalDialog({
  approval,
  decision,
  loading = false,
  onClose,
  onSubmit,
}: ApprovalDialogProps) {
  const isReject = decision === 'REJECT';

  const schema = useMemo(
    () => ({
      note: isReject
        ? [
            validators.required('Rejection reason'),
            validators.minLength(8, 'Rejection reason'),
            validators.maxLength(300, 'Rejection reason'),
          ]
        : [validators.maxLength(300, 'Audit note')],
    }),
    [isReject],
  );

  const form = useFormValidation({ note: '' }, schema);

  useEffect(() => {
    form.resetForm({ note: '' });
  }, [approval?.id, decision]);

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!approval || !decision) return;
    if (!form.validateAll()) return;
    await onSubmit(approval, decision, form.values.note.trim());
  };

  return (
    <Dialog
      open={approval !== null && decision !== null}
      onOpenChange={(open) => !open && onClose()}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldAlert
              className={isReject ? 'h-4 w-4 text-rose-400' : 'h-4 w-4 text-amber-300'}
            />
            {isReject ? 'Reject Sensitive Action' : 'Record Simulated Approval'}
          </DialogTitle>
          <DialogDescription>
            {approval?.workflowTitle} ·{' '}
            <span className="font-mono text-cyan-300">{approval?.toolName}</span>
          </DialogDescription>
        </DialogHeader>

        {approval && (
          <form onSubmit={(e) => void handleConfirm(e)} className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <RiskBadge level={approval.riskLevel} score={approval.riskScore} />
              <ReversibilityBadge value={approval.reversibility} />
            </div>

            <div className="flex items-start gap-2 rounded-lg border border-cyan-500/20 bg-cyan-500/5 px-3 py-2 text-[11px] leading-relaxed text-cyan-200">
              <FlaskConical className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-400" />
              <span>
                No real payment, refund, or email will be executed. This action only records a{' '}
                <strong>simulated decision</strong> in the local mock store pending backend
                integration.
              </span>
            </div>

            <FormField
              id="approval-decision-note"
              label={isReject ? 'Rejection Reason' : 'Audit Note'}
              required={isReject}
              error={form.errors.note}
              hint={
                isReject
                  ? 'Explains why execution was blocked (minimum 8 characters).'
                  : 'Optional context saved to the simulated audit trail.'
              }
            >
              <Textarea
                id="approval-decision-note"
                value={form.values.note}
                onChange={(e) => form.setFieldValue('note', e.target.value)}
                onBlur={() => form.touchField('note')}
                placeholder={
                  isReject
                    ? 'e.g., Missing Finance sign-off for amount above policy cap.'
                    : 'e.g., Reviewed order metadata and refund policy.'
                }
              />
            </FormField>

            <DialogFooter>
              <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={loading}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant={isReject ? 'destructive' : 'secondary'}
                size="sm"
                disabled={loading}
              >
                {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {isReject ? 'Confirm Rejection (Mock)' : 'Record Approval (Mock)'}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
