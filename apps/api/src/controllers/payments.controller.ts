import type { Request, Response } from 'express';
import { z } from 'zod';
import { AppError, UnauthorizedError } from '../errors/app-error';
import { paymentGovernanceService } from '../modules/payments/payment-governance.service';
import { RazorpayIntegrationError } from '../modules/payments/razorpay.types';
import { sendSuccess } from '../utils/http';

const eligibilitySchema = z.object({
  paymentId: z.string().trim().min(3).max(80),
  amountInr: z.number().positive().max(1_000_000),
  workflowId: z.string().uuid().optional(),
});

const prepareSchema = z.object({
  paymentId: z.string().trim().min(3).max(80),
  amountInr: z.number().positive().max(1_000_000),
  reason: z.string().trim().min(3).max(200),
  workflowId: z.string().uuid().optional(),
  stepId: z.string().uuid().optional(),
  idempotencyKey: z.string().trim().min(4).max(160).optional(),
});

const executeSchema = z.object({
  approvalId: z.string().trim().min(4).max(120),
  paymentId: z.string().trim().min(3).max(80),
  amountInr: z.number().positive().max(1_000_000),
  reason: z.string().trim().min(3).max(200),
  idempotencyKey: z.string().trim().min(4).max(160),
  receipt: z.string().trim().min(4).max(40).optional(),
  workflowId: z.string().uuid().optional(),
  stepId: z.string().uuid().optional(),
});

const reconcileSchema = z.object({
  paymentId: z.string().trim().min(3).max(80),
  idempotencyKey: z.string().trim().min(4).max(160),
  receipt: z.string().trim().min(4).max(40).optional(),
  workflowId: z.string().uuid().optional(),
});

function rethrowPaymentError(err: unknown): never {
  if (err instanceof RazorpayIntegrationError) {
    throw new AppError(err.message, err.statusCode, err.code, { uncertain: err.uncertain });
  }
  throw err;
}

export const paymentsController = {
  getStatus(_req: Request, res: Response) {
    sendSuccess(res, paymentGovernanceService.getStatus());
  },

  async lookup(req: Request, res: Response) {
    if (!req.user) throw new UnauthorizedError();
    try {
      const result = await paymentGovernanceService.lookupPayment({
        paymentId: String(req.params.paymentId),
        actor: { userId: req.user.userId, email: req.user.email, role: req.user.role },
      });
      sendSuccess(res, result);
    } catch (err) {
      rethrowPaymentError(err);
    }
  },

  async checkEligibility(req: Request, res: Response) {
    if (!req.user) throw new UnauthorizedError();
    const input = eligibilitySchema.parse(req.body);
    try {
      const result = await paymentGovernanceService.checkRefundEligibility({
        ...input,
        actor: { userId: req.user.userId, email: req.user.email, role: req.user.role },
      });
      sendSuccess(res, result);
    } catch (err) {
      rethrowPaymentError(err);
    }
  },

  async prepareRefund(req: Request, res: Response) {
    if (!req.user) throw new UnauthorizedError();
    const input = prepareSchema.parse(req.body);
    try {
      const result = await paymentGovernanceService.prepareRefund({
        ...input,
        actor: { userId: req.user.userId, email: req.user.email, role: req.user.role },
      });
      sendSuccess(res, result, 201);
    } catch (err) {
      rethrowPaymentError(err);
    }
  },

  async executeRefund(req: Request, res: Response) {
    if (!req.user) throw new UnauthorizedError();
    const input = executeSchema.parse(req.body);
    try {
      const result = await paymentGovernanceService.executeApprovedRefund({
        ...input,
        actor: { userId: req.user.userId, email: req.user.email, role: req.user.role },
      });
      sendSuccess(res, result);
    } catch (err) {
      rethrowPaymentError(err);
    }
  },

  async reconcileRefund(req: Request, res: Response) {
    if (!req.user) throw new UnauthorizedError();
    const input = reconcileSchema.parse(req.body);
    try {
      const result = await paymentGovernanceService.reconcileRefund({
        ...input,
        actor: { userId: req.user.userId, email: req.user.email, role: req.user.role },
      });
      sendSuccess(res, result);
    } catch (err) {
      rethrowPaymentError(err);
    }
  },
};
