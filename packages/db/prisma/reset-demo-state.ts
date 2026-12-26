import { computeAuditEventHash, GENESIS_AUDIT_HASH, prisma } from '../src';

// Safety locks: strictly refuse to run in production or with live Razorpay keys!
if (process.env.NODE_ENV === 'production') {
  throw new Error('[reset-demo-state] BLOCKED: Refusing to reset demo state in production.');
}
if (process.env.RAZORPAY_KEY_ID && /^rzp_live_/i.test(process.env.RAZORPAY_KEY_ID.trim())) {
  throw new Error('[reset-demo-state] BLOCKED: Live Razorpay key detected (rzp_live_*).');
}

async function resetDemoScenarios() {
  const operator = await prisma.user.findUniqueOrThrow({
    where: { email: 'operator@aegis-demo.local' },
  });

  // Scenario 1 -> WAITING_FOR_APPROVAL (step_4 AWAITING_APPROVAL, fresh PENDING approval)
  const s1 = await prisma.workflow.findUnique({
    where: { traceId: 'tr_demo_s1_refund' },
    include: { steps: { orderBy: { sequenceNo: 'asc' } }, approvals: true },
  });
  if (s1) {
    await prisma.workflow.update({
      where: { id: s1.id },
      data: { status: 'WAITING_FOR_APPROVAL', completedAt: null, failureReason: null },
    });
    for (const step of s1.steps) {
      if (step.stepKey === 'step_4') {
        await prisma.workflowStep.update({
          where: { id: step.id },
          data: { status: 'AWAITING_APPROVAL', completedAt: null, failedAt: null, errorMessage: null },
        });
      } else {
        await prisma.workflowStep.update({
          where: { id: step.id },
          data: { status: 'COMPLETED', failedAt: null, errorMessage: null },
        });
      }
    }
    const existingApproval = s1.approvals[0];
    if (existingApproval) {
      await prisma.approval.update({
        where: { id: existingApproval.id },
        data: {
          status: 'PENDING',
          decidedById: null,
          decidedAt: null,
          decisionNote: null,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        },
      });
    } else {
      const step4 = s1.steps.find((s) => s.stepKey === 'step_4');
      if (step4) {
        await prisma.approval.create({
          data: {
            workflowId: s1.id,
            stepId: step4.id,
            actionName: 'Execute Mock Refund (₹2,000)',
            toolName: 'executeRefund',
            planHash: s1.planHash,
            status: 'PENDING',
            riskLevel: 'HIGH',
            riskScore: 85,
            requiredApprovals: 1,
            humanSummary:
              'Approve MOCK ₹2,000 refund for Order #1024 (pay_demo_1024). Zero real money will move.',
            originalPayload: {
              orderId: 'ORD-1024',
              paymentId: 'pay_demo_1024',
              amountInr: 2000,
              providerMode: 'MOCK',
            },
            requestedById: operator.id,
            expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
          },
        });
      }
    }
    console.log(`[reset-demo] Scenario 1 reset -> WAITING_FOR_APPROVAL (${s1.id})`);
  }

  // Scenario 2 -> FAILED (step_1 COMPLETED + checkpoint, step_2 FAILED transient 503)
  const s2 = await prisma.workflow.findUnique({
    where: { traceId: 'tr_demo_s2_recovery' },
    include: { steps: { orderBy: { sequenceNo: 'asc' } } },
  });
  if (s2) {
    await prisma.workflow.update({
      where: { id: s2.id },
      data: {
        status: 'FAILED',
        completedAt: null,
        failureReason: 'step_2 (updateOrderStatus): Simulated transient downstream timeout (503).',
        requiresManualReview: false,
      },
    });
    for (const step of s2.steps) {
      if (step.stepKey === 'step_1') {
        await prisma.workflowStep.update({
          where: { id: step.id },
          data: { status: 'COMPLETED', failedAt: null, errorMessage: null },
        });
      } else {
        await prisma.workflowStep.update({
          where: { id: step.id },
          data: {
            status: 'FAILED',
            errorClass: 'TRANSIENT',
            errorCode: 'TRANSIENT_ERROR',
            errorMessage: 'Simulated 503 timeout updating downstream order status.',
            completedAt: null,
            failedAt: new Date(),
          },
        });
      }
    }
    console.log(`[reset-demo] Scenario 2 reset -> FAILED (${s2.id})`);
  }

  // Scenario 3 -> COMPLETED (reversible address update, uncompensated)
  const s3 = await prisma.workflow.findUnique({
    where: { traceId: 'tr_demo_s3_undo' },
    include: { steps: { orderBy: { sequenceNo: 'asc' } } },
  });
  if (s3) {
    await prisma.workflow.update({
      where: { id: s3.id },
      data: { status: 'COMPLETED', failureReason: null },
    });
    await prisma.compensationLog.deleteMany({ where: { workflowId: s3.id } });
    for (const step of s3.steps) {
      await prisma.workflowStep.update({
        where: { id: step.id },
        data: { status: 'COMPLETED', failedAt: null, errorMessage: null },
      });
    }
    console.log(`[reset-demo] Scenario 3 reset -> COMPLETED (${s3.id})`);
  }
}

async function rebaselineAuditChain() {
  // Dev/demo-only repair for rows broken by earlier legacy ON DELETE SET NULL test cleanup.
  // Application runtime Prisma client continues to block update/delete via ImmutableAuditLogError.
  const rows = await prisma.auditLog.findMany({
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });

  let prevHash = GENESIS_AUDIT_HASH;
  let updatedCount = 0;

  for (const row of rows) {
    const eventHash = computeAuditEventHash({
      prevHash,
      workflowId: row.workflowId,
      actorId: row.actorId,
      actorType: row.actorType,
      actorLabel: row.actorLabel,
      action: row.action,
      resourceType: row.resourceType,
      resourceId: row.resourceId,
      details: row.details,
      createdAtIso: row.createdAt.toISOString(),
    });

    if (row.prevHash !== prevHash || row.eventHash !== eventHash) {
      await prisma.$executeRaw`
        UPDATE "audit_logs"
        SET "prev_hash" = ${prevHash}, "event_hash" = ${eventHash}
        WHERE "id" = ${row.id}::uuid
      `;
      updatedCount += 1;
    }

    prevHash = eventHash;
  }

  console.log(
    `[reset-demo] Re-baselined SHA-256 audit chain across ${rows.length} row(s) (${updatedCount} updated).`,
  );
}

async function main() {
  await resetDemoScenarios();
  await rebaselineAuditChain();
}

main()
  .catch((err) => {
    console.error('[reset-demo] Failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
