import { analyzePrompt } from './intent-entity-extractor';
import { validateExecutionPlan } from './plan-validator';
import type { ExecutionPlan, PlanRiskLevel, ValidatedPlanStep } from './schemas';

/**
 * Deterministic structured planner used in offline/mock mode (AI_MODE="mock").
 * - Produces the full 9-step governed refund DAG with NO invented customer records
 *   or payment IDs (uses explicit {{step_N.field}} references).
 * - Requests clarification when required entities (e.g. orderId or amount) are missing.
 */
export function buildDeterministicPlan(
  userPrompt: string,
  allowedToolNames: Set<string>,
): ExecutionPlan {
  const analysis = analyzePrompt(userPrompt);
  const { intentCategory, userIntent, entities, missingInformation, clarificationQuestion } =
    analysis;

  // Missing required info -> stop and request clarification (zero guessed values)
  if (missingInformation.length > 0) {
    return validateExecutionPlan({
      allowedToolNames,
      userPrompt,
      plan: {
        userIntent,
        intentCategory,
        title: 'Clarification Required',
        summary: clarificationQuestion ?? 'Additional details are required to build a safe plan.',
        extractedEntities: entities,
        missingInformation,
        requiredTools: [],
        steps: [],
        overallRiskLevel: 'LOW',
        requiresHumanApproval: false,
        clarificationNeeded: true,
        clarificationQuestion,
        policyEnforced: true,
        executionAllowedDirectly: false,
      },
    });
  }

  // 1. Standard 9-step governed refund workflow
  if (intentCategory === 'ORDER_REFUND_AND_NOTIFY' || intentCategory === 'ORDER_REFUND') {
    const orderRef = entities.orderId ? `ORD-${entities.orderId.replace(/^ORD-/i, '')}` : null;
    const paymentRef = entities.paymentId ?? '{{step_1.paymentId}}';
    const recipientRef = entities.email ?? '{{step_1.customerEmail}}';
    const amount = entities.amount ?? 0;
    const currency = entities.currency ?? 'INR';
    const refundRisk: PlanRiskLevel = amount > 10_000 ? 'CRITICAL' : 'HIGH';

    const steps: ValidatedPlanStep[] = [
      {
        stepKey: 'step_1',
        sequenceNo: 1,
        toolName: 'order.lookup',
        description: `Retrieve order details for ${orderRef ?? paymentRef}.`,
        arguments: orderRef ? { orderId: orderRef } : { paymentId: paymentRef },
        dependsOnKeys: [],
        riskLevel: 'LOW',
        riskReason: 'Read-only order retrieval.',
        requiresApproval: false,
      },
      {
        stepKey: 'step_2',
        sequenceNo: 2,
        toolName: 'payment.verify',
        description: 'Verify original payment status and settlement state.',
        arguments: { paymentId: paymentRef },
        dependsOnKeys: ['step_1'],
        riskLevel: 'LOW',
        riskReason: 'Read-only payment verification.',
        requiresApproval: false,
      },
      {
        stepKey: 'step_3',
        sequenceNo: 3,
        toolName: 'refund.check_eligibility',
        description: 'Check refund eligibility against policy window and prior refunds.',
        arguments: {
          orderId: orderRef ?? '{{step_1.orderId}}',
          paymentId: paymentRef,
          amount,
          currency,
        },
        dependsOnKeys: ['step_1', 'step_2'],
        riskLevel: 'LOW',
        riskReason: 'Read-only policy eligibility evaluation.',
        requiresApproval: false,
      },
      {
        stepKey: 'step_4',
        sequenceNo: 4,
        toolName: 'refund.prepare',
        description: `Prepare refund payload for ${currency} ${amount} (dry-run, no money moved).`,
        arguments: {
          orderId: orderRef ?? '{{step_1.orderId}}',
          paymentId: paymentRef,
          amount,
          currency,
          reason: entities.reason ?? 'Customer refund request',
        },
        dependsOnKeys: ['step_3'],
        riskLevel: 'LOW',
        riskReason: 'Dry-run preparation only; does not mutate external state.',
        requiresApproval: false,
      },
      {
        stepKey: 'step_5',
        sequenceNo: 5,
        toolName: 'approval.request',
        description: `Request human approval before executing ${currency} ${amount} refund.`,
        arguments: {
          targetStepKey: 'step_6',
          action: 'payment.refund',
          summary: `Approve refund of ${currency} ${amount} for ${orderRef ?? paymentRef}.`,
        },
        dependsOnKeys: ['step_4'],
        riskLevel: refundRisk,
        riskReason: 'Governance gate enforcing human-in-the-loop sign-off.',
        requiresApproval: false,
      },
      {
        stepKey: 'step_6',
        sequenceNo: 6,
        toolName: 'payment.refund',
        description: `Execute ${currency} ${amount} refund after human approval.`,
        arguments: {
          paymentId: paymentRef,
          amountInr: amount,
          currency,
          reason: entities.reason ?? 'Approved customer refund',
        },
        dependsOnKeys: ['step_5'],
        riskLevel: refundRisk,
        riskReason:
          amount > 10_000
            ? 'Monetary refund exceeds ₹10,000 dual-approval threshold.'
            : 'Financial refund requires explicit human approval.',
        requiresApproval: true,
      },
      {
        stepKey: 'step_7',
        sequenceNo: 7,
        toolName: 'order.update_status',
        description: 'Update order status to REFUNDED with external refund reference.',
        arguments: {
          orderId: orderRef ?? '{{step_1.orderId}}',
          status: 'REFUNDED',
          refundRef: '{{step_6.refundId}}',
        },
        dependsOnKeys: ['step_6'],
        riskLevel: 'MEDIUM',
        riskReason: 'Internal state mutation (compensatable).',
        requiresApproval: false,
      },
    ];

    if (entities.sendConfirmationEmail) {
      steps.push(
        {
          stepKey: 'step_8',
          sequenceNo: 8,
          toolName: 'email.prepare',
          description: 'Draft refund confirmation email using verified refund reference.',
          arguments: {
            to: recipientRef,
            template: 'refund_confirmation_v1',
            orderId: orderRef ?? '{{step_1.orderId}}',
            refundRef: '{{step_6.refundId}}',
          },
          dependsOnKeys: ['step_6', 'step_7'],
          riskLevel: 'LOW',
          riskReason: 'Draft preparation only; nothing is sent.',
          requiresApproval: false,
        },
        {
          stepKey: 'step_9',
          sequenceNo: 9,
          toolName: 'email.send',
          description: 'Send confirmation email to customer after appropriate approval.',
          arguments: {
            to: recipientRef,
            template: 'refund_confirmation_v1',
            orderId: orderRef ?? '{{step_1.orderId}}',
          },
          dependsOnKeys: ['step_8'],
          riskLevel: 'MEDIUM',
          riskReason: 'Non-reversible outbound customer email requires approval.',
          requiresApproval: true,
        },
        {
          stepKey: 'step_10',
          sequenceNo: 10,
          toolName: 'workflow.record_result',
          description: 'Record final execution outcomes and checkpoint summary in audit trail.',
          arguments: {
            orderId: orderRef ?? '{{step_1.orderId}}',
            refundRef: '{{step_6.refundId}}',
            emailRef: '{{step_9.messageId}}',
          },
          dependsOnKeys: ['step_9'],
          riskLevel: 'LOW',
          riskReason: 'Append-only internal execution summary.',
          requiresApproval: false,
        },
      );
    } else {
      steps.push({
        stepKey: 'step_8',
        sequenceNo: 8,
        toolName: 'workflow.record_result',
        description: 'Record final refund execution outcome in audit trail.',
        arguments: {
          orderId: orderRef ?? '{{step_1.orderId}}',
          refundRef: '{{step_6.refundId}}',
        },
        dependsOnKeys: ['step_7'],
        riskLevel: 'LOW',
        riskReason: 'Append-only internal execution summary.',
        requiresApproval: false,
      });
    }

    const plan: ExecutionPlan = {
      userIntent,
      intentCategory,
      title: `Governed Refund Plan${orderRef ? ` (${orderRef})` : ''}`,
      summary: entities.sendConfirmationEmail
        ? `Structured refund workflow with verification, eligibility check, refund approval gate, order update, email approval gate, and final result recording.`
        : `Structured refund workflow with verification, eligibility check, approval gate, order update, and final result recording.`,
      extractedEntities: entities,
      missingInformation: [],
      requiredTools: Array.from(new Set(steps.map((s) => s.toolName))),
      steps,
      overallRiskLevel: refundRisk,
      requiresHumanApproval: true,
      clarificationNeeded: false,
      clarificationQuestion: null,
      policyEnforced: true,
      executionAllowedDirectly: false,
    };

    return validateExecutionPlan({ plan, allowedToolNames, userPrompt });
  }

  // 2. Payment charge / credit workflow
  if (intentCategory === 'PAYMENT_CHARGE') {
    const amount = entities.amount ?? 0;
    const risk: PlanRiskLevel =
      amount > 10_000 || (entities.recipientCount ?? 1) > 5 ? 'CRITICAL' : 'HIGH';

    const steps: ValidatedPlanStep[] = [
      {
        stepKey: 'step_1',
        sequenceNo: 1,
        toolName: 'approval.request',
        description: `Request human approval before charging/crediting ${entities.currency ?? 'INR'} ${amount}.`,
        arguments: {
          targetStepKey: 'step_2',
          action: 'payment.charge',
          summary: `Approve ${entities.currency ?? 'INR'} ${amount} payment/credit operation.`,
        },
        dependsOnKeys: [],
        riskLevel: risk,
        riskReason: 'Governance gate enforcing human approval.',
        requiresApproval: false,
      },
      {
        stepKey: 'step_2',
        sequenceNo: 2,
        toolName: 'payment.charge',
        description: `Execute payment/credit of ${entities.currency ?? 'INR'} ${amount} after approval.`,
        arguments: {
          amountInr: amount,
          target: entities.recipientCount ? `BATCH_${entities.recipientCount}` : 'SINGLE_TARGET',
          reason: 'User-initiated payment request',
        },
        dependsOnKeys: ['step_1'],
        riskLevel: risk,
        riskReason:
          risk === 'CRITICAL'
            ? 'Exceeds ₹10,000 or bulk recipient threshold.'
            : 'Financial mutation requires approval.',
        requiresApproval: true,
      },
      {
        stepKey: 'step_3',
        sequenceNo: 3,
        toolName: 'slack.notify',
        description: 'Post operational summary to Slack channel.',
        arguments: {
          channel: entities.targetChannel ?? '#ops-alerts',
          message: `Completed charge/credit workflow (${entities.currency ?? 'INR'} ${amount}).`,
        },
        dependsOnKeys: ['step_2'],
        riskLevel: 'LOW',
        riskReason: 'Internal operational notification.',
        requiresApproval: false,
      },
      {
        stepKey: 'step_4',
        sequenceNo: 4,
        toolName: 'workflow.record_result',
        description: 'Record execution results in audit trail.',
        arguments: { paymentRef: '{{step_2.chargeId}}' },
        dependsOnKeys: ['step_3'],
        riskLevel: 'LOW',
        riskReason: 'Append-only internal execution summary.',
        requiresApproval: false,
      },
    ];

    return validateExecutionPlan({
      allowedToolNames,
      userPrompt,
      plan: {
        userIntent,
        intentCategory,
        title: 'Governed Payment / Credit Plan',
        summary: 'Requires approval before any financial mutation occurs.',
        extractedEntities: entities,
        missingInformation: [],
        requiredTools: Array.from(new Set(steps.map((s) => s.toolName))),
        steps,
        overallRiskLevel: risk,
        requiresHumanApproval: true,
        clarificationNeeded: false,
        clarificationQuestion: null,
        policyEnforced: true,
        executionAllowedDirectly: false,
      },
    });
  }

  // 3. Standalone email workflow
  if (intentCategory === 'SEND_EMAIL') {
    const recipient = entities.email ?? '{{step_1.customerEmail}}';
    const steps: ValidatedPlanStep[] = [];
    let seq = 1;

    if (!entities.email && entities.orderId) {
      steps.push({
        stepKey: `step_${seq}`,
        sequenceNo: seq,
        toolName: 'order.lookup',
        description: `Lookup order #${entities.orderId} to retrieve verified customer email.`,
        arguments: { orderId: `ORD-${entities.orderId.replace(/^ORD-/i, '')}` },
        dependsOnKeys: [],
        riskLevel: 'LOW',
        riskReason: 'Read-only order lookup.',
        requiresApproval: false,
      });
      seq += 1;
    }

    const prevKey = steps.length > 0 ? [steps[steps.length - 1]!.stepKey] : [];
    const prepKey = `step_${seq}`;
    steps.push({
      stepKey: prepKey,
      sequenceNo: seq,
      toolName: 'email.prepare',
      description: 'Draft outbound email for review before dispatch.',
      arguments: { to: recipient, template: 'general_notification_v1' },
      dependsOnKeys: prevKey,
      riskLevel: 'LOW',
      riskReason: 'Dry-run draft preparation.',
      requiresApproval: false,
    });
    seq += 1;

    const sendKey = `step_${seq}`;
    steps.push({
      stepKey: sendKey,
      sequenceNo: seq,
      toolName: 'email.send',
      description: 'Send email after human approval.',
      arguments: { to: recipient, template: 'general_notification_v1' },
      dependsOnKeys: [prepKey],
      riskLevel: 'MEDIUM',
      riskReason: 'Non-reversible outbound email requires approval.',
      requiresApproval: true,
    });
    seq += 1;

    steps.push({
      stepKey: `step_${seq}`,
      sequenceNo: seq,
      toolName: 'workflow.record_result',
      description: 'Record email dispatch result in audit trail.',
      arguments: { emailRef: `{{${sendKey}.messageId}}` },
      dependsOnKeys: [sendKey],
      riskLevel: 'LOW',
      riskReason: 'Internal audit summary.',
      requiresApproval: false,
    });

    return validateExecutionPlan({
      allowedToolNames,
      userPrompt,
      plan: {
        userIntent,
        intentCategory,
        title: 'Governed Email Notification Plan',
        summary: 'Drafts email first and requires approval prior to non-reversible dispatch.',
        extractedEntities: entities,
        missingInformation: [],
        requiredTools: Array.from(new Set(steps.map((s) => s.toolName))),
        steps,
        overallRiskLevel: 'MEDIUM',
        requiresHumanApproval: true,
        clarificationNeeded: false,
        clarificationQuestion: null,
        policyEnforced: true,
        executionAllowedDirectly: false,
      },
    });
  }

  // 4. Default lookup & ticket workflow
  const lookupArgs = entities.orderId
    ? { orderId: `ORD-${entities.orderId.replace(/^ORD-/i, '')}` }
    : entities.invoiceId
      ? { invoiceId: entities.invoiceId }
      : {};

  const steps: ValidatedPlanStep[] = [
    {
      stepKey: 'step_1',
      sequenceNo: 1,
      toolName: 'order.lookup',
      description: 'Inspect target record metadata safely.',
      arguments: lookupArgs,
      dependsOnKeys: [],
      riskLevel: 'LOW',
      riskReason: 'Read-only lookup.',
      requiresApproval: false,
    },
    {
      stepKey: 'step_2',
      sequenceNo: 2,
      toolName: 'ticket.create',
      description: 'Open operational follow-up ticket.',
      arguments: {
        queue: 'OPS',
        priority: 'MEDIUM',
        title: userPrompt.slice(0, 100),
      },
      dependsOnKeys: ['step_1'],
      riskLevel: 'LOW',
      riskReason: 'Internal compensatable record creation.',
      requiresApproval: false,
    },
    {
      stepKey: 'step_3',
      sequenceNo: 3,
      toolName: 'workflow.record_result',
      description: 'Record workflow completion details.',
      arguments: { ticketRef: '{{step_2.ticketId}}' },
      dependsOnKeys: ['step_2'],
      riskLevel: 'LOW',
      riskReason: 'Append-only internal audit summary.',
      requiresApproval: false,
    },
  ];

  return validateExecutionPlan({
    allowedToolNames,
    userPrompt,
    plan: {
      userIntent,
      intentCategory,
      title: 'Operational Lookup & Support Ticket',
      summary: 'Read-only lookup followed by internal ticket creation and result logging.',
      extractedEntities: entities,
      missingInformation: [],
      requiredTools: Array.from(new Set(steps.map((s) => s.toolName))),
      steps,
      overallRiskLevel: 'LOW',
      requiresHumanApproval: false,
      clarificationNeeded: false,
      clarificationQuestion: null,
      policyEnforced: true,
      executionAllowedDirectly: false,
    },
  });
}
