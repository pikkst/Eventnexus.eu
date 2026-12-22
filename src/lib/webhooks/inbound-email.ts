import { receiptSenderMailbox } from './project-delivery-receipt';

export const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const inboundEnabled = () =>
  process.env.EVENTNEXUS_INBOUND_MAIL_ENABLED === 'true';
export const configuredMailbox = () => {
  const raw = process.env.EVENTNEXUS_INBOUND_MAIL_RECIPIENT;
  return raw && !/[<>]/u.test(raw) ? receiptSenderMailbox(raw) : null;
};
export function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
function bareMailbox(value: unknown): string | null {
  return typeof value === 'string' && !/[<>]/u.test(value)
    ? receiptSenderMailbox(value)
    : null;
}
// Forwarding and multi-recipient cases are deliberately not admitted. Received-for
// is derived from message headers and cannot establish authorization. To is
// likewise not proven to be an SMTP envelope recipient by the signed webhook.
// Keep production disabled pending provider destination evidence or isolation.
export function isExactInboxRecipient(
  data: Record<string, unknown>,
  mailbox: string
): boolean {
  const to = data.to;
  if (!Array.isArray(to) || to.length !== 1 || bareMailbox(to[0]) !== mailbox)
    return false;
  for (const field of ['cc', 'bcc'] as const) {
    if (
      data[field] !== undefined &&
      (!Array.isArray(data[field]) || data[field].length !== 0)
    )
      return false;
  }
  const forwarded = data.received_for;
  return (
    forwarded === undefined ||
    (Array.isArray(forwarded) &&
      (forwarded.length === 0 ||
        (forwarded.length === 1 && bareMailbox(forwarded[0]) === mailbox)))
  );
}
export type InboundMetadata = Readonly<{
  provider_id: string;
  sender: string;
  recipient: string;
  subject: string;
  received_at: string;
}>;
const iso =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
export function inboundMetadata(
  payload: unknown,
  mailbox: string
): InboundMetadata | null {
  const event = record(payload);
  const data = record(event?.data);
  if (
    !event ||
    event.type !== 'email.received' ||
    !data ||
    !isExactInboxRecipient(data, mailbox)
  )
    return null;
  // The provider documents both bare and display-name forms. Sender remains
  // untrusted; normalize a single mailbox, never treat it as authorization.
  const sender = receiptSenderMailbox(data.from);
  if (
    !sender ||
    typeof data.email_id !== 'string' ||
    !uuid.test(data.email_id) ||
    typeof event.created_at !== 'string' ||
    !iso.test(event.created_at) ||
    !Number.isFinite(Date.parse(event.created_at)) ||
    typeof data.subject !== 'string'
  )
    return null;
  return {
    provider_id: data.email_id.toLowerCase(),
    sender,
    recipient: mailbox,
    subject: Array.from(data.subject.replace(/[\x00-\x1f\x7f]/gu, ' '))
      .slice(0, 512)
      .join(''),
    received_at: event.created_at,
  };
}
