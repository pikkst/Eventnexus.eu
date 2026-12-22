// Not wired to an HTTP route, a worker, or a production mail client.
export type FrozenMessage = Readonly<{
  from: string;
  to: string;
  subject: string;
  text: string;
}>;

export type ProviderResponse =
  | { kind: 'accepted'; providerId: string }
  | { kind: 'rejected' }
  | { kind: 'unknown' };

type Settlement =
  | { kind: 'accepted'; providerId: string }
  | { kind: 'rejected' }
  | { kind: 'unknown'; reason: 'response_uncertain' | 'retry_window_elapsed' };

type Claim =
  | {
      kind: 'claimed';
      token: string;
      firstAttemptAt: number;
      claimUntil: number;
      previouslyUncertain: boolean;
      message: FrozenMessage;
    }
  | {
      kind:
        | 'busy'
        | 'already_accepted'
        | 'needs_reconciliation'
        | 'confirmation_changed'
        | 'unavailable';
    };

export interface DeliveryStore {
  // Before returning a claim, atomically bind the draft to its immutable
  // recipient, payload, first-attempt timestamp and a unique lease token.
  // Never claim a non-authorized, rejected or already accepted draft.
  claim(draftId: string, now: number): Promise<Claim>;
  // Compare the claim token; a stale worker must not overwrite newer evidence.
  settle(draftId: string, token: string, state: Settlement): Promise<boolean>;
}

export interface DraftMailProvider {
  // Performs at most one network request with this exact payload and key.
  // Return rejected only for a definitive provider rejection.
  submit(
    message: FrozenMessage,
    idempotencyKey: string,
    deadline?: number
  ): Promise<ProviderResponse>;
}

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const HOUR = 60 * 60 * 1000;
// Resend retains keys for 24h. Reserve an hour for delay/clock skew.
export const SAFE_RETRY_MS = 23 * HOUR;

/** One authorized attempt. Acceptance is not delivery; this never loops. */
export async function attemptDraftDelivery(
  draftId: string,
  {
    store,
    provider,
    now = Date.now,
  }: {
    store: DeliveryStore;
    provider: DraftMailProvider;
    now?: () => number;
  }
): Promise<Settlement | { kind: Exclude<Claim['kind'], 'claimed'> }> {
  if (!uuid.test(draftId)) return { kind: 'unavailable' };
  let claim: Claim;
  try {
    claim = await store.claim(draftId, now());
  } catch {
    return { kind: 'unavailable' };
  }
  if (claim.kind !== 'claimed') return claim;
  const instant = now();
  const age = instant - claim.firstAttemptAt;
  let state: Settlement;
  if (!Number.isFinite(age) || age < 0 || age >= SAFE_RETRY_MS) {
    state = { kind: 'unknown', reason: 'retry_window_elapsed' };
  } else if (
    !Number.isFinite(claim.claimUntil) ||
    claim.claimUntil <= instant
  ) {
    state = { kind: 'unknown', reason: 'response_uncertain' };
  } else {
    let response: ProviderResponse;
    try {
      response = await provider.submit(
        claim.message,
        'eventnexus/project-draft/' + draftId,
        claim.claimUntil
      );
    } catch {
      response = { kind: 'unknown' };
    }
    state = { kind: 'unknown', reason: 'response_uncertain' };
    if (response.kind === 'accepted' && response.providerId.trim()) {
      state = { kind: 'accepted', providerId: response.providerId };
    } else if (response.kind === 'rejected' && !claim.previouslyUncertain) {
      // A retry rejection cannot prove the first request was never accepted.
      state = { kind: 'rejected' };
    }
  }
  try {
    if (await store.settle(draftId, claim.token, state)) return state;
  } catch {
    // The provider may already have accepted the message. Do not retry here.
  }
  return { kind: 'unknown', reason: 'response_uncertain' };
}
