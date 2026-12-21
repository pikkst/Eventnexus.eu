// Mirrors the lifecycle policy documented in admin-operations.md.
// This validates intent only; the database must still authorize the actor,
// compare the current version and write the status and audit event atomically.
const transitions = {
  new: ['reviewed', 'rejected'],
  reviewed: ['accepted', 'rejected', 'new'],
  accepted: ['in_progress'],
  in_progress: ['awaiting_client_input', 'delivered', 'blocked', 'on_hold'],
  awaiting_client_input: ['in_progress', 'blocked'],
  delivered: ['completed', 'in_progress'],
  completed: ['archived'],
  blocked: ['in_progress', 'on_hold'],
  on_hold: ['in_progress', 'archived'],
  rejected: ['archived'],
  archived: [],
} as const;

export type ProjectStatus = keyof typeof transitions;

type StatusDecision =
  | {
      kind: 'allowed';
      from: ProjectStatus;
      to: ProjectStatus;
      note: string | null;
      override: boolean;
    }
  | {
      kind:
        | 'invalid_status'
        | 'invalid_transition'
        | 'confirmation_required'
        | 'note_required'
        | 'invalid_note';
    };

const MAX_NOTE_LENGTH = 1000;

export function isProjectStatus(value: unknown): value is ProjectStatus {
  return typeof value === 'string' && Object.hasOwn(transitions, value);
}

export function assessProjectStatusChange(input: {
  from: unknown;
  to: unknown;
  confirmed?: unknown;
  archiveOverride?: unknown;
  note?: unknown;
}): StatusDecision {
  const { from, to } = input;
  if (!isProjectStatus(from) || !isProjectStatus(to))
    return { kind: 'invalid_status' };
  const regular = (transitions[from] as readonly ProjectStatus[]).includes(to);
  const override =
    !regular &&
    from !== 'archived' &&
    to === 'archived' &&
    input.archiveOverride === true;
  if (!regular && !override) return { kind: 'invalid_transition' };
  if ((to === 'archived' || to === 'rejected') && input.confirmed !== true)
    return { kind: 'confirmation_required' };
  if (input.note != null && typeof input.note !== 'string')
    return { kind: 'invalid_note' };
  const note = typeof input.note === 'string' ? input.note.trim() : '';
  if (note.length > MAX_NOTE_LENGTH) return { kind: 'invalid_note' };
  if (from === 'delivered' && to === 'in_progress' && !note)
    return { kind: 'note_required' };
  return { kind: 'allowed', from, to, note: note || null, override };
}

export function projectStatusOptions(from: ProjectStatus): ProjectStatus[] {
  return from === 'archived'
    ? []
    : [...new Set<ProjectStatus>([...transitions[from], 'archived'])];
}
