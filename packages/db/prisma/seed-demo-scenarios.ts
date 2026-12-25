import { createHash } from 'node:crypto';
import { appendAuditLog, prisma } from '../src';

// Safety lock: refuse to seed demo scenarios if live Razorpay credentials are ever present.
if (process.env.RAZORPAY_KEY_ID && /^rzp_live_/i.test(process.env.RAZORPAY_KEY_ID.trim())) {
  throw new Error(
    '[aegis-demo-seed] BLOCKED: Live Razorpay key detected (rzp_live_*). Demo seeding is strictly mock/test only.',
  );
}

const sha = (value: string) =>
  `sha256:${createHash('sha256').update(value).digest('hex')}`;

async function main() {
  const operator = await prisma.user.findUnique({ where: { email: 'operator@aegis-demo.local' } });
  const approver = await prisma.user.findUnique({ where: { email: 'approver@aegis-demo.local' } });

  if (!operator || !approver) {
    throw new Error(
      'Demo users not found in PostgreSQL. Run `npm run db:seed --workspace=@aegis/db` first.',
    );
  }

  console.log('[demo-seed] Seeding 3 reproducible hackathon demo scenarios (SAFE MOCK MODE)...');

  // ---------------------------------------------------------------------------
  // SCENARIO 1: SAFE CUSTOMER REFUND (₹2,000 for Order #1024)
  // ---------------------------------------------------------------------------
  const s1Trace = 'tr_demo_s1_refund';
  let s1 = await prisma.workflow.findUnique({ where: { traceId: s1Trace } });
  if (!s1) {
    const planHash = sha('demo:s1:refund:1024:2000');
    s1 = await prisma.workflow.create({
      data: {
        traceId: s1Trace,
        title: 'Demo Scenario 1: Safe Customer Refund (₹2,000 · Order #1024)',
        userPrompt: 'Refund ₹2,000 for order #1024 and send a confirmation email.',
        status: 'WAITING_FOR_APPROVAL',
        riskLevel: 'HIGH',
        maxRiskScore: 85,
        planHash,
        planSummary:
          'Lookup order #1024 → Verify payment → Check refund eligibility → Prepare refund → Pause for human approval → Execute mock refund.',
        modelName: 'aegis-deterministic-planner-v2',
        createdById: operator.id,
        startedAt: new Date(Date.now() - 2 * 60_000),
        steps: {
          create: [
            {
              stepKey: 'step_1',
              sequenceNo: 1,
              toolName: 'getOrderDetails',
              actionName: 'Retrieve Order Details',
              description: 'Read-only lookup for Order #1024.',
              status: 'COMPLETED',
              riskLevel: 'LOW',
              riskScore: 5,
              policyDecision: 'AUTO_ALLOW',
              requiresApproval: false,
              reversibility: 'COMPENSATABLE',
              idempotencyKey: 'demo:s1:step_1',
              inputPayload: { orderId: 'ORD-1024' },
              outputPayload: {
                orderId: 'ORD-1024',
                paymentId: 'pay_demo_1024',
                amountInr: 2000,
                status: 'PAID',
                simulated: true,
              },
              completedAt: new Date(Date.now() - 100_000),
            },
            {
              stepKey: 'step_2',
              sequenceNo: 2,
              dependsOnKeys: ['step_1'],
              toolName: 'checkRefundEligibility',
              actionName: 'Verify Refund Eligibility',
              description: 'Confirm payment captured and within refund window.',
              status: 'COMPLETED',
              riskLevel: 'LOW',
              riskScore: 10,
              policyDecision: 'AUTO_ALLOW',
              requiresApproval: false,
              reversibility: 'COMPENSATABLE',
              idempotencyKey: 'demo:s1:step_2',
              inputPayload: { orderId: 'ORD-1024', amount: 2000 },
              outputPayload: {
                eligible: true,
                remainingRefundableInr: 2000,
                providerMode: 'MOCK',
                simulated: true,
              },
              completedAt: new Date(Date.now() - 80_000),
            },
            {
              stepKey: 'step_3',
              sequenceNo: 3,
              dependsOnKeys: ['step_2'],
              toolName: 'prepareRefund',
              actionName: 'Prepare Refund Request',
              description: 'Build immutable refund draft & SHA-256 hash (zero external write).',
              status: 'COMPLETED',
              riskLevel: 'LOW',
              riskScore: 15,
              policyDecision: 'AUTO_ALLOW',
              requiresApproval: false,
              reversibility: 'COMPENSATABLE',
              idempotencyKey: 'demo:s1:step_3',
              inputPayload: { paymentId: 'pay_demo_1024', amountInr: 2000 },
              outputPayload: {
                draftPrepared: true,
                paymentId: 'pay_demo_1024',
                amountPaise: 200000,
                providerMode: 'MOCK',
                simulated: true,
              },
              completedAt: new Date(Date.now() - 60_000),
            },
            {
              stepKey: 'step_4',
              sequenceNo: 4,
              dependsOnKeys: ['step_3'],
              toolName: 'executeRefund',
              actionName: 'Execute Mock Refund (₹2,000)',
              description: 'Paused waiting for authorized Approver sign-off (SoD enforced).',
              status: 'AWAITING_APPROVAL',
              riskLevel: 'HIGH',
              riskScore: 85,
              policyDecision: 'REQUIRE_APPROVAL',
              requiresApproval: true,
              reversibility: 'SEMI_REVERSIBLE',
              idempotencyKey: 'demo:s1:step_4',
              inputPayload: {
                orderId: 'ORD-1024',
                paymentId: 'pay_demo_1024',
                amountInr: 2000,
                reason: 'Customer requested cancellation (MOCK DEMO)',
                providerMode: 'MOCK',
              },
            },
          ],
        },
      },
      include: { steps: { orderBy: { sequenceNo: 'asc' } } },
    });

    await prisma.approval.create({
      data: {
        workflowId: s1.id,
        stepId: s1.steps[3].id,
        actionName: 'Execute Mock Refund (₹2,000)',
        toolName: 'executeRefund',
        planHash,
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

    await appendAuditLog({
      workflowId: s1.id,
      actorId: operator.id,
      actorType: 'USER',
      actorLabel: operator.email,
      action: 'workflow.user_request',
      resourceType: 'workflow',
      resourceId: s1.id,
      traceId: s1Trace,
      details: { scenario: 'SCENARIO_1_SAFE_REFUND', amountInr: 2000, simulated: true },
    });
    await appendAuditLog({
      workflowId: s1.id,
      actorType: 'SYSTEM',
      actorLabel: 'approval-engine',
      action: 'approval.requested',
      resourceType: 'workflow_step',
      resourceId: s1.steps[3].id,
      traceId: s1Trace,
      details: { toolName: 'executeRefund', riskLevel: 'HIGH', providerMode: 'MOCK' },
    });
  }

  // ---------------------------------------------------------------------------
  // SCENARIO 2: WORKFLOW FAILURE & RECOVERY
  // ---------------------------------------------------------------------------
  const s2Trace = 'tr_demo_s2_recovery';
  let s2 = await prisma.workflow.findUnique({ where: { traceId: s2Trace } });
  if (!s2) {
    s2 = await prisma.workflow.create({
      data: {
        traceId: s2Trace,
        title: 'Demo Scenario 2: Workflow Failure & Checkpoint Recovery',
        userPrompt: 'Look up order #1024 and update order status to PROCESSING across systems.',
        status: 'FAILED',
        riskLevel: 'MEDIUM',
        maxRiskScore: 45,
        planHash: sha('demo:s2:recovery:1024'),
        planSummary:
          'Step 1 succeeds and saves checkpoint → Step 2 simulates transient timeout → Recovery Manager resumes from checkpoint without duplicating Step 1.',
        failureReason: 'step_2 (updateOrderStatus): Simulated transient downstream timeout (503).',
        requiresManualReview: false,
        createdById: operator.id,
        startedAt: new Date(Date.now() - 4 * 60_000),
        steps: {
          create: [
            {
              stepKey: 'step_1',
              sequenceNo: 1,
              toolName: 'getOrderDetails',
              actionName: 'Fetch Order Snapshot',
              description: 'Completed once and durably checkpointed.',
              status: 'COMPLETED',
              riskLevel: 'LOW',
              riskScore: 5,
              policyDecision: 'AUTO_ALLOW',
              requiresApproval: false,
              reversibility: 'COMPENSATABLE',
              idempotencyKey: 'demo:s2:step_1',
              attemptCount: 1,
              inputPayload: { orderId: 'ORD-1024' },
              outputPayload: { orderId: 'ORD-1024', status: 'PAID', simulated: true },
              completedAt: new Date(Date.now() - 210_000),
            },
            {
              stepKey: 'step_2',
              sequenceNo: 2,
              dependsOnKeys: ['step_1'],
              toolName: 'updateOrderStatus',
              actionName: 'Update Order Status',
              description: 'Failed mid-flight due to simulated 503 timeout; safe to resume.',
              status: 'FAILED',
              riskLevel: 'MEDIUM',
              riskScore: 45,
              policyDecision: 'AUTO_ALLOW',
              requiresApproval: false,
              reversibility: 'COMPENSATABLE',
              idempotencyKey: 'demo:s2:step_2',
              attemptCount: 1,
              errorClass: 'TRANSIENT',
              errorCode: 'TRANSIENT_ERROR',
              errorMessage: 'Simulated 503 timeout updating downstream order status.',
              inputPayload: { orderId: 'ORD-1024', status: 'PROCESSING' },
              failedAt: new Date(Date.now() - 180_000),
            },
          ],
        },
      },
      include: { steps: { orderBy: { sequenceNo: 'asc' } } },
    });

    await prisma.checkpoint.create({
      data: {
        workflowId: s2.id,
        stepId: s2.steps[0].id,
        checkpointSeq: 1,
        phase: 'POST_EXECUTION',
        stepStatusAtSnapshot: 'COMPLETED',
        attemptNo: 1,
        idempotencyKey: 'demo:s2:step_1',
        inputSnapshot: { orderId: 'ORD-1024' },
        outputSnapshot: {
          orderId: 'ORD-1024',
          status: 'PAID',
          completedStepKeys: ['step_1'],
          pendingStepKeys: ['step_2'],
          simulated: true,
        },
        stateHash: sha('demo:s2:cp1'),
      },
    });

    await appendAuditLog({
      workflowId: s2.id,
      actorType: 'SYSTEM',
      actorLabel: 'checkpoint-manager',
      action: 'checkpoint.saved',
      resourceType: 'workflow_step',
      resourceId: s2.steps[0].id,
      traceId: s2Trace,
      details: { completedCount: 1, pendingCount: 1, scenario: 'SCENARIO_2_RECOVERY' },
    });
    await appendAuditLog({
      workflowId: s2.id,
      actorType: 'SYSTEM',
      actorLabel: 'workflow-engine',
      action: 'step.failed',
      resourceType: 'workflow_step',
      resourceId: s2.steps[1].id,
      traceId: s2Trace,
      details: { errorClass: 'TRANSIENT', message: 'Simulated 503 timeout' },
    });
  } else {
    const existingCp = await prisma.checkpoint.findFirst({ where: { workflowId: s2.id } });
    if (!existingCp) {
      const step1 = await prisma.workflowStep.findFirst({
        where: { workflowId: s2.id, stepKey: 'step_1' },
      });
      if (step1) {
        await prisma.checkpoint.create({
          data: {
            workflowId: s2.id,
            stepId: step1.id,
            checkpointSeq: 1,
            phase: 'POST_EXECUTION',
            stepStatusAtSnapshot: 'COMPLETED',
            attemptNo: 1,
            idempotencyKey: 'demo:s2:step_1',
            inputSnapshot: { orderId: 'ORD-1024' },
            outputSnapshot: {
              orderId: 'ORD-1024',
              status: 'PAID',
              completedStepKeys: ['step_1'],
              pendingStepKeys: ['step_2'],
              simulated: true,
            },
            stateHash: sha('demo:s2:cp1'),
          },
        });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // SCENARIO 3: UNDO & COMPENSATION (Customer Address Update)
  // ---------------------------------------------------------------------------
  const s3Trace = 'tr_demo_s3_undo';
  let s3 = await prisma.workflow.findUnique({ where: { traceId: s3Trace } });
  if (!s3) {
    s3 = await prisma.workflow.create({
      data: {
        traceId: s3Trace,
        title: 'Demo Scenario 3: Undo & Compensation (Customer Address Update)',
        userPrompt: 'Update customer #1024 shipping address to 99 Indiranagar 100ft Rd, Bengaluru.',
        status: 'COMPLETED',
        riskLevel: 'MEDIUM',
        maxRiskScore: 50,
        planHash: sha('demo:s3:undo:1024'),
        planSummary:
          'Captures previous address before update → Applies new address → Supports 1-click compensation restoring original value with full audit trail.',
        createdById: operator.id,
        startedAt: new Date(Date.now() - 6 * 60_000),
        completedAt: new Date(Date.now() - 5 * 60_000),
        steps: {
          create: [
            {
              stepKey: 'step_1',
              sequenceNo: 1,
              toolName: 'updateCustomerDetails',
              actionName: 'Update Customer Address',
              description: 'Reversible customer address update with previousState captured.',
              status: 'COMPLETED',
              riskLevel: 'MEDIUM',
              riskScore: 50,
              policyDecision: 'AUTO_ALLOW',
              requiresApproval: false,
              reversibility: 'COMPENSATABLE',
              idempotencyKey: 'demo:s3:step_1',
              attemptCount: 1,
              inputPayload: {
                customerId: 'cust_demo_1024',
                address: '99 Indiranagar 100ft Rd, Bengaluru 560038',
              },
              outputPayload: {
                customerId: 'cust_demo_1024',
                address: '99 Indiranagar 100ft Rd, Bengaluru 560038',
                previousState: {
                  customerId: 'cust_demo_1024',
                  address: '42 MG Road, Bengaluru 560001',
                },
                simulated: true,
              },
              completedAt: new Date(Date.now() - 5 * 60_000),
            },
          ],
        },
      },
      include: { steps: { orderBy: { sequenceNo: 'asc' } } },
    });

    await appendAuditLog({
      workflowId: s3.id,
      actorId: operator.id,
      actorType: 'USER',
      actorLabel: operator.email,
      action: 'tool.execution_result',
      resourceType: 'workflow_step',
      resourceId: s3.steps[0].id,
      traceId: s3Trace,
      details: {
        scenario: 'SCENARIO_3_UNDO',
        previousAddress: '42 MG Road, Bengaluru 560001',
        newAddress: '99 Indiranagar 100ft Rd, Bengaluru 560038',
        simulated: true,
      },
    });
  }

  console.log('[demo-seed] Ready:');
  console.log(`  Scenario 1 (Safe Refund):        /workflows/${s1.id}`);
  console.log(`  Scenario 2 (Failure & Recovery): /workflows/${s2.id}`);
  console.log(`  Scenario 3 (Undo & Compensation): /workflows/${s3.id}`);
}

main()
  .catch((err) => {
    console.error('[demo-seed] Failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
