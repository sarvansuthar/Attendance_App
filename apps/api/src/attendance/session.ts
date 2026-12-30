/** The persisted lifecycle states of an attendance session. */
export const sessionStatuses = [
  'CREATED',
  'ACTIVE',
  'STOPPED',
  'PUBLISHED',
  'DELETED',
] as const;

export type SessionStatus = (typeof sessionStatuses)[number];
export type SessionAction = 'start' | 'stop' | 'publish' | 'delete';

export class InvalidSessionTransitionError extends Error {
  constructor(status: SessionStatus, action: SessionAction) {
    super(`Cannot ${action} a session in ${status} status`);
    this.name = 'InvalidSessionTransitionError';
  }
}

/**
 * Validate a lifecycle transition. Calling code must commit this change and
 * associated attendance writes atomically; this function does not persist it.
 */
export function transitionSession(
  status: SessionStatus,
  action: SessionAction,
): SessionStatus {
  if (action === 'start' && status === 'CREATED') return 'ACTIVE';
  if (action === 'stop' && status === 'ACTIVE') return 'STOPPED';
  if (action === 'publish' && status === 'STOPPED') return 'PUBLISHED';
  if (action === 'delete' && (status === 'CREATED' || status === 'ACTIVE' || status === 'STOPPED')) {
    return 'DELETED';
  }
  // Retrying a completed publish is a successful no-op; persistence must also
  // be transactional and idempotent to handle concurrent requests safely.
  if (action === 'publish' && status === 'PUBLISHED') return 'PUBLISHED';
  throw new InvalidSessionTransitionError(status, action);
}

export function canAcceptAttendance(status: SessionStatus): boolean {
  return status === 'ACTIVE';
}
