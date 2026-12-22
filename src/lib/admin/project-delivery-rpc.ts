import type { DeliveryStore } from './project-delivery-guard';

type DatabaseResponse = { data: unknown; error: unknown };
type Rpc = (
  name: string,
  args: Record<string, unknown>
) => PromiseLike<DatabaseResponse>;
type ClaimResult = Awaited<ReturnType<DeliveryStore['claim']>>;

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const email = /^[^\s@<>]+@[^\s@<>]+$/u;

function row(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readClaim(value: unknown): ClaimResult {
  const data = row(value);
  const kind = data?.kind;
  if (
    kind === 'busy' ||
    kind === 'already_accepted' ||
    kind === 'confirmation_changed' ||
    kind === 'needs_reconciliation'
  )
    return { kind };
  if (kind !== 'claimed' || !data) return { kind: 'unavailable' };
  const msg = row(data.message);
  const { token, firstAttemptAt, claimUntil, previouslyUncertain } = data;
  if (
    typeof token !== 'string' ||
    !uuid.test(token) ||
    typeof firstAttemptAt !== 'number' ||
    !Number.isSafeInteger(firstAttemptAt) ||
    typeof claimUntil !== 'number' ||
    !Number.isSafeInteger(claimUntil) ||
    claimUntil <= firstAttemptAt ||
    typeof previouslyUncertain !== 'boolean' ||
    !msg ||
    typeof msg.from !== 'string' ||
    !email.test(msg.from) ||
    typeof msg.to !== 'string' ||
    !email.test(msg.to) ||
    typeof msg.subject !== 'string' ||
    !msg.subject.trim() ||
    typeof msg.text !== 'string' ||
    !msg.text.trim()
  )
    return { kind: 'unavailable' };
  const { from, to, subject, text } = msg;
  return {
    kind,
    token,
    firstAttemptAt,
    claimUntil,
    previouslyUncertain,
    message: { from, to, subject, text },
  };
}

/** Internal adapter: caller must supply a server-verified actor and configured sender. */
export function createProjectDeliveryStore(
  rpc: Rpc,
  {
    projectId,
    adminId,
    sender,
    confirmation,
  }: {
    projectId: string;
    adminId: string;
    sender: string;
    confirmation?: { to: string; subject: string; text: string };
  }
): DeliveryStore {
  const valid =
    uuid.test(projectId) &&
    uuid.test(adminId) &&
    email.test(sender) &&
    sender.length <= 320;
  return {
    async claim(draftId) {
      if (!valid || !uuid.test(draftId)) return { kind: 'unavailable' };
      const { data, error } = await rpc(
        confirmation
          ? 'claim_customer_project_message_delivery'
          : 'claim_project_message_delivery',
        {
          p_project_id: projectId,
          p_message_id: draftId,
          p_actor_id: adminId,
          p_from: sender,
          ...(confirmation
            ? {
                p_confirmed_to: confirmation.to,
                p_confirmed_subject: confirmation.subject,
                p_confirmed_body: confirmation.text,
              }
            : {}),
        }
      );
      if (error) return { kind: 'unavailable' };
      const claim = readClaim(data);
      if (confirmation && claim.kind === 'claimed' && claim.previouslyUncertain)
        return { kind: 'needs_reconciliation' };
      return claim;
    },
    async settle(draftId, token, state) {
      if (!valid || !uuid.test(draftId) || !uuid.test(token)) return false;
      const { data, error } = await rpc('settle_project_message_delivery', {
        p_message_id: draftId,
        p_token: token,
        p_state: state.kind,
        p_provider_id: state.kind === 'accepted' ? state.providerId : null,
        p_unknown_reason: state.kind === 'unknown' ? state.reason : null,
      });
      return !error && data === true;
    },
  };
}
