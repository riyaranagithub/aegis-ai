import type { Request, Response } from 'express';
import { z } from 'zod';
import { AppError, UnauthorizedError } from '../errors/app-error';
import { emailGovernanceService } from '../modules/email/email-governance.service';
import { ResendIntegrationError } from '../modules/email/resend.types';
import { sendSuccess } from '../utils/http';

const prepareEmailSchema = z.object({
  to: z.string().trim().min(5).max(254),
  template: z
    .enum(['refund_confirmation', 'workflow_update', 'correction_notice', 'custom'])
    .optional(),
  subject: z.string().trim().max(200).optional(),
  message: z.string().trim().max(10_000).optional(),
  variables: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
  from: z.string().trim().max(200).optional(),
  workflowId: z.string().uuid().optional(),
  stepId: z.string().uuid().optional(),
  idempotencyKey: z.string().trim().min(4).max(160).optional(),
});

const sendEmailSchema = z.object({
  approvalId: z.string().trim().min(4).max(120),
  to: z.string().trim().min(5).max(254),
  subject: z.string().trim().min(1).max(200),
  textBody: z.string().trim().min(1).max(10_000),
  htmlBody: z.string().max(40_000).optional(),
  from: z.string().trim().max(200).optional(),
  idempotencyKey: z.string().trim().min(4).max(160),
  workflowId: z.string().uuid().optional(),
  stepId: z.string().uuid().optional(),
});

function rethrowEmailError(err: unknown): never {
  if (err instanceof ResendIntegrationError) {
    throw new AppError(err.message, err.statusCode, err.code, { uncertain: err.uncertain });
  }
  throw err;
}

export const emailController = {
  getStatus(_req: Request, res: Response) {
    sendSuccess(res, emailGovernanceService.getStatus());
  },

  async prepare(req: Request, res: Response) {
    if (!req.user) throw new UnauthorizedError();
    const input = prepareEmailSchema.parse(req.body);
    try {
      const result = await emailGovernanceService.prepareEmail({
        ...input,
        actor: { userId: req.user.userId, email: req.user.email, role: req.user.role },
      });
      sendSuccess(res, result, 201);
    } catch (err) {
      rethrowEmailError(err);
    }
  },

  async send(req: Request, res: Response) {
    if (!req.user) throw new UnauthorizedError();
    const input = sendEmailSchema.parse(req.body);
    try {
      const result = await emailGovernanceService.sendApprovedEmail({
        ...input,
        actor: { userId: req.user.userId, email: req.user.email, role: req.user.role },
      });
      sendSuccess(res, result);
    } catch (err) {
      rethrowEmailError(err);
    }
  },

  async deliveryStatus(req: Request, res: Response) {
    if (!req.user) throw new UnauthorizedError();
    try {
      const result = await emailGovernanceService.getDeliveryStatus({
        emailId: String(req.params.emailId),
        actor: { userId: req.user.userId, email: req.user.email, role: req.user.role },
      });
      sendSuccess(res, result);
    } catch (err) {
      rethrowEmailError(err);
    }
  },
};
