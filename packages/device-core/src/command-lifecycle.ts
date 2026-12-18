import { CommandStatus, TERMINAL_COMMAND_STATUSES } from '@scent/shared-types';

/**
 * Command lifecycle state machine.
 *
 *   PENDING ─▶ QUEUED ─▶ SENT ─▶ ACKNOWLEDGED ─▶ SUCCEEDED
 *      │          │        │           │      └─▶ FAILED
 *      │          │        │           └────────▶ TIMED_OUT
 *      │          │        ├─▶ SUCCEEDED/FAILED (result without separate ack)
 *      │          │        └─▶ TIMED_OUT | SENT (retry)
 *      └──────────┴─▶ CANCELLED | FAILED | TIMED_OUT (expired in queue)
 */
const TRANSITIONS: Record<CommandStatus, readonly CommandStatus[]> = {
  PENDING: ['QUEUED', 'SENT', 'FAILED', 'CANCELLED', 'TIMED_OUT'],
  QUEUED: ['SENT', 'FAILED', 'CANCELLED', 'TIMED_OUT'],
  SENT: ['SENT', 'ACKNOWLEDGED', 'SUCCEEDED', 'FAILED', 'TIMED_OUT'],
  ACKNOWLEDGED: ['SUCCEEDED', 'FAILED', 'TIMED_OUT'],
  SUCCEEDED: [],
  FAILED: [],
  TIMED_OUT: [],
  CANCELLED: [],
};

export function canTransition(from: CommandStatus, to: CommandStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function isTerminal(status: CommandStatus): boolean {
  return TERMINAL_COMMAND_STATUSES.includes(status);
}

/** Human-readable explanation, used by the UI to avoid implying success too early. */
export function describeStatus(status: CommandStatus): string {
  switch (status) {
    case CommandStatus.PENDING:
      return 'Requested';
    case CommandStatus.QUEUED:
      return 'Queued — device offline, will send when it reconnects';
    case CommandStatus.SENT:
      return 'Sent — waiting for the device to acknowledge';
    case CommandStatus.ACKNOWLEDGED:
      return 'Acknowledged — device is executing';
    case CommandStatus.SUCCEEDED:
      return 'Executed — confirmed by the device';
    case CommandStatus.FAILED:
      return 'Failed';
    case CommandStatus.TIMED_OUT:
      return 'Timed out — no confirmation from the device';
    case CommandStatus.CANCELLED:
      return 'Cancelled';
  }
}

export interface RetryPolicy {
  /** Time to wait for ack/result before retrying (ms). */
  ackTimeoutMs: number;
  maxAttempts: number;
  /** Time after which a queued command is discarded (ms). */
  queueTtlMs: number;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = { ackTimeoutMs: 10_000, maxAttempts: 3, queueTtlMs: 5 * 60_000 };
