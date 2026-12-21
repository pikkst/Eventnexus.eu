import type {
  CreateEmailOptions,
  CreateEmailRequestOptions,
  CreateEmailResponse,
} from 'resend';
import type { DraftMailProvider } from '../admin/project-delivery-guard';
import { getResendClient } from './server';

type ResendSend = (
  message: CreateEmailOptions,
  options?: CreateEmailRequestOptions
) => Promise<CreateEmailResponse>;

const keyPrefix =
  /^eventnexus\/project-draft\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const definitive = new Map<string, number>([
  ['invalid_idempotency_key', 400],
  ['validation_error', 400],
  ['missing_api_key', 401],
  ['restricted_api_key', 401],
]);

/** This adapter is intentionally not called from any route or worker yet. */
export function createResendDraftProvider(send: ResendSend): DraftMailProvider {
  return {
    async submit(message, idempotencyKey) {
      if (!keyPrefix.test(idempotencyKey)) return { kind: 'rejected' };
      try {
        const response = await send(
          {
            from: message.from,
            to: [message.to],
            subject: message.subject,
            text: message.text,
          },
          { idempotencyKey }
        );
        if (response.error) {
          const rejectionCode = definitive.get(response.error.name);
          if (
            rejectionCode !== undefined &&
            rejectionCode === response.error.statusCode
          )
            return { kind: 'rejected' };
          // Conflict, including concurrent use of a key, or a transport
          // failure cannot establish that the previously attempted mail was not accepted.
          return { kind: 'unknown' };
        }
        const id = response.data?.id;
        if (typeof id !== 'string' || !id.trim() || id.length > 256)
          return { kind: 'unknown' };
        return { kind: 'accepted', providerId: id };
      } catch {
        return { kind: 'unknown' };
      }
    },
  };
}

export function getResendDraftProvider(): DraftMailProvider {
  const client = getResendClient();
  return createResendDraftProvider((message, options) =>
    client.emails.send(message, options)
  );
}

// The current SDK does not accept an AbortSignal in its send options.
// Use Resend's documented HTTPS endpoint for the time-bounded smoke send.
export function createBoundedResendDraftProvider(
  apiKey: string,
  request: typeof fetch = fetch,
  now = Date.now
): DraftMailProvider {
  return {
    async submit(message, key, deadline) {
      if (!keyPrefix.test(key)) return { kind: 'rejected' };
      const budget = Math.min(10_000, (deadline ?? NaN) - now() - 2_000);
      if (!Number.isSafeInteger(budget) || budget <= 0)
        return { kind: 'unknown' };
      try {
        const response = await request('https://api.resend.com/emails', {
          method: 'POST',
          // Workers rejects redirect: 'error' before making a subrequest.
          redirect: 'manual',
          signal: AbortSignal.timeout(budget),
          headers: {
            Authorization: 'Bearer ' + apiKey,
            'Content-Type': 'application/json',
            'Idempotency-Key': key,
          },
          body: JSON.stringify({
            from: message.from,
            to: [message.to],
            subject: message.subject,
            text: message.text,
          }),
        });
        // Never follow redirects or forward authorization to another origin.
        if (response.status >= 300 && response.status < 400)
          return { kind: 'unknown' };
        const data = (await response.json()) as {
          id?: unknown;
          name?: unknown;
        };
        if (response.ok) {
          if (
            typeof data?.id !== 'string' ||
            !data.id.trim() ||
            data.id.length > 256
          )
            return { kind: 'unknown' };
          return { kind: 'accepted', providerId: data.id };
        }
        if (
          typeof data?.name === 'string' &&
          definitive.get(data.name) === response.status
        )
          return { kind: 'rejected' };
        return { kind: 'unknown' };
      } catch {
        return { kind: 'unknown' };
      }
    },
  };
}
