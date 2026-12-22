import {
  attemptDraftDelivery,
  type DeliveryStore,
  type DraftMailProvider,
} from './project-delivery-guard';

export type CustomerConfirmation = Readonly<{
  to: string;
  subject: string;
  text: string;
}>;
const email = /^[^\s@<>]+@[^\s@<>]+$/u;

export async function readCustomerConfirmation(
  request: Request
): Promise<CustomerConfirmation | null> {
  if (
    request.headers.get('x-eventnexus-confirm') !== 'send-customer-draft' ||
    request.headers.get('content-type')?.split(';')[0] !==
      'application/x-www-form-urlencoded'
  )
    return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let text = '';
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 100_000) {
        void reader.cancel().catch(() => undefined);
        return null;
      }
      text += decoder.decode(part.value, { stream: true });
    }
    const form = new URLSearchParams(text + decoder.decode());
    const keys = ['to', 'subject', 'text'];
    if (
      [...form.keys()].some((k) => !keys.includes(k)) ||
      keys.some((k) => form.getAll(k).length !== 1)
    )
      return null;
    const to = form.get('to')!;
    const subject = form.get('subject')!;
    const body = form.get('text')!;
    if (
      to.length > 320 ||
      !email.test(to) ||
      !subject.trim() ||
      subject.length > 160 ||
      /[\u0000-\u001f\u007f]/u.test(subject) ||
      !body.trim() ||
      body.length > 8000 ||
      body.includes('\0')
    )
      return null;
    return { to, subject, text: body };
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

/** Even a malformed or mismatched database claim must never reach the provider. */
export function attemptConfirmedCustomerSend(
  draftId: string,
  confirmation: CustomerConfirmation,
  sender: string,
  opts: {
    store: DeliveryStore;
    provider: DraftMailProvider;
    now?: () => number;
  }
) {
  const store: DeliveryStore = {
    async claim(id, now) {
      const claim = await opts.store.claim(id, now);
      if (claim.kind === 'claimed' && claim.previouslyUncertain)
        return { kind: 'needs_reconciliation' };
      return claim;
    },
    settle: (...args) => opts.store.settle(...args),
  };
  return attemptDraftDelivery(draftId, {
    store,
    now: opts.now,
    provider: {
      submit(message, key, deadline) {
        if (
          message.from !== sender ||
          message.to !== confirmation.to ||
          message.subject !== confirmation.subject ||
          message.text !== confirmation.text
        )
          return Promise.resolve({ kind: 'unknown' });
        return opts.provider.submit(message, key, deadline);
      },
    },
  });
}
