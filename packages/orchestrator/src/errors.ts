export class OrchestratorError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly statusCode = 409,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = this.constructor.name;
    Error.captureStackTrace(this, this.constructor);
  }
}

export class InvalidStateTransitionError extends OrchestratorError {
  constructor(from: string, to: string, entity = 'Workflow') {
    super(
      'INVALID_STATE_TRANSITION',
      `${entity} cannot transition from "${from}" to "${to}".`,
      409,
      { from, to, entity },
    );
  }
}

export class DependencyNotSatisfiedError extends OrchestratorError {
  constructor(stepKey: string, missingDeps: string[]) {
    super(
      'DEPENDENCY_NOT_SATISFIED',
      `Step "${stepKey}" cannot execute before dependencies complete: ${missingDeps.join(', ')}.`,
      409,
      { stepKey, missingDeps },
    );
  }
}

export class DuplicateExecutionError extends OrchestratorError {
  constructor(stepKey: string) {
    super(
      'DUPLICATE_EXECUTION_PREVENTED',
      `Step "${stepKey}" is already claimed or executed by another attempt.`,
      409,
      { stepKey },
    );
  }
}

export class StepTimeoutError extends Error {
  public readonly code = 'STEP_TIMEOUT';
  public readonly errorClass = 'TIMEOUT_AMBIGUOUS' as const;

  constructor(stepKey: string, timeoutMs: number) {
    super(
      `Step "${stepKey}" timed out after ${timeoutMs}ms (outcome ambiguous — reconcile before retrying).`,
    );
    this.name = 'StepTimeoutError';
  }
}
