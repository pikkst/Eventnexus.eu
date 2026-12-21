import {
  attemptDraftDelivery,
  type DeliveryStore,
  type DraftMailProvider,
} from './project-delivery-guard';

type Selection = Readonly<{ projectId: string; draftId: string }>;
type TestGate = Readonly<Selection & { recipient: string }>;
type AttemptResult = Awaited<ReturnType<typeof attemptDraftDelivery>>;

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const email = /^[^\s@<>]+@[^\s@<>]+$/u;

/** Empty HTTP POSTs can arrive in Cloudflare Workers as zero-byte streams. */
export async function hasEmptyProjectMailTestBody(
  request: Request
): Promise<boolean> {
  const body = request.body;
  if (!body) return true;
  try {
    const reader = body.getReader();
    try {
      const first = await reader.read();
      if (first.done) return true;
      // Refuse the first chunk without buffering inputs or awaiting the remainder.
      void reader.cancel().catch(() => undefined);
      return false;
    } finally {
      reader.releaseLock();
    }
  } catch {
    return false;
  }
}

/** Server-side opt-in for one fixture. */
export function readProjectMailTestGate(
  env: Readonly<Record<string, string | undefined>>
): TestGate | null {
  const projectId = env.EVENTNEXUS_PROJECT_MAIL_TEST_PROJECT;
  const draftId = env.EVENTNEXUS_PROJECT_MAIL_TEST_DRAFT;
  const recipient = env.EVENTNEXUS_PROJECT_MAIL_TEST_RECIPIENT;
  if (
    env.EVENTNEXUS_PROJECT_MAIL_TEST_ENABLED !== 'true' ||
    !projectId ||
    !uuid.test(projectId) ||
    !draftId ||
    !uuid.test(draftId) ||
    !recipient ||
    recipient.length > 320 ||
    !email.test(recipient)
  )
    return null;
  return { projectId, draftId, recipient };
}

/** Requires a verified admin; no user-supplied recipient is accepted. */
export async function attemptConfiguredProjectMailTest(
  selection: Selection,
  options: {
    gate: TestGate | null;
    store: DeliveryStore;
    provider: DraftMailProvider;
    now?: () => number;
  }
): Promise<AttemptResult> {
  const { gate, store, provider, now } = options;
  if (
    !gate ||
    selection.projectId !== gate.projectId ||
    selection.draftId !== gate.draftId
  )
    return { kind: 'unavailable' };
  const guarded: DraftMailProvider = {
    submit(message, key, deadline) {
      // Check the recipient actually frozen by the database, not just the configuration.
      // An unexpected address must never reach the provider, even if the linked lead changed.
      if (message.to !== gate.recipient)
        return Promise.resolve({ kind: 'unknown' });
      return provider.submit(message, key, deadline);
    },
  };
  return attemptDraftDelivery(selection.draftId, {
    store,
    provider: guarded,
    now,
  });
}
