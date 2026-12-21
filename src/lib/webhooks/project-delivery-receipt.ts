export function projectMailReceiptsEnabled(): boolean {
  return process.env.EVENTNEXUS_PROJECT_MAIL_RECEIPTS_ENABLED === 'true';
}

/** Minimal projection for a Resend body that the caller has already signature-verified. */
export type ProjectDeliveryReceipt = Readonly<{
  providerEmailId: string;
  recipient: string;
  occurredAt: string;
  state: 'delivered' | 'bounced' | 'failed' | 'suppressed' | 'complained';
}>;

const states = {
  'email.delivered': 'delivered',
  'email.bounced': 'bounced',
  'email.failed': 'failed',
  'email.suppressed': 'suppressed',
  'email.complained': 'complained',
} as const;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const iso =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const email = /^[^\s@<>]+@[^\s@<>]+$/u;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function projectDeliveryReceipt(
  verifiedPayload: unknown
): ProjectDeliveryReceipt | null {
  const event = record(verifiedPayload);
  if (
    !event ||
    typeof event.type !== 'string' ||
    !Object.hasOwn(states, event.type)
  )
    return null;
  const data = record(event.data);
  const at = event.created_at;
  if (
    !data ||
    typeof at !== 'string' ||
    !iso.test(at) ||
    !Number.isFinite(Date.parse(at))
  )
    return null;
  const providerEmailId = data.email_id;
  // Resend's per-recipient events still use a single-item array.
  const to = data.to;
  if (
    typeof providerEmailId !== 'string' ||
    !uuid.test(providerEmailId) ||
    !Array.isArray(to) ||
    to.length !== 1 ||
    typeof to[0] !== 'string' ||
    to[0].length > 320 ||
    !email.test(to[0])
  )
    return null;
  return {
    providerEmailId,
    recipient: to[0],
    occurredAt: at,
    state: states[event.type as keyof typeof states],
  };
}
