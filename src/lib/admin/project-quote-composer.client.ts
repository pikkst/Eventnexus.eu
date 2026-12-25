// Browser-only interaction. No service credentials, auth tokens, persistent storage,
// or independent admission/classification/hold authority. The server independently
// checks all submitted binding and amount values.
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

export function parseEuroCents(raw: string): string | null {
  const match = /^(0|[1-9][0-9]{0,9})(?:[.,]([0-9]{1,2}))?$/.exec(raw.trim());
  if (!match) return null;
  const cents =
    BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
  return cents > 0n && cents <= 999999999999n ? cents.toString() : null;
}

type Outcome =
  | { kind: 'minted'; token: string }
  | { kind: 'saved'; version: number }
  | { kind: 'ambiguous' | 'stopped' };
type Intent = { totalMinor: string; scope: string };
export function decodeComposerResponse(
  status: number,
  value: unknown,
  action: 'mint' | 'save',
  expectedVersion: number
): Outcome {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return { kind: 'ambiguous' };
  const row = value as Record<string, unknown>;
  const count = Object.keys(row).length;
  if (status === 200 && count === 2) {
    if (
      action === 'mint' &&
      row.kind === 'minted' &&
      typeof row.token === 'string' &&
      uuid.test(row.token)
    )
      return { kind: 'minted', token: row.token.toLowerCase() };
    if (
      action === 'save' &&
      row.kind === 'saved' &&
      row.version === expectedVersion + 1
    )
      return { kind: 'saved', version: expectedVersion + 1 };
  }
  // An unrecognized response may be a lost reply after commit. Never mint a
  // replacement after save begins. Only known rejection statuses terminate.
  if (
    count === 1 &&
    ((status === 400 && row.kind === 'invalid') ||
      (status === 403 && row.kind === 'forbidden') ||
      (status === 404 && row.kind === 'not_found') ||
      (status === 409 &&
        typeof row.kind === 'string' &&
        ['stale', 'held', 'busy', 'conflict'].includes(row.kind)))
  )
    return { kind: 'stopped' };
  return { kind: 'ambiguous' };
}

export function mountQuoteComposer(root: HTMLElement) {
  const fields = root.querySelector('fieldset');
  const amount = root.querySelector<HTMLInputElement>('[data-amount]');
  const scope = root.querySelector<HTMLTextAreaElement>('[data-scope]');
  const button = root.querySelector('button');
  const status = root.querySelector('[role="status"]');
  const { action, leadId, expectedVersion: rawVersion } = root.dataset;
  if (
    !fields ||
    !amount ||
    !scope ||
    !button ||
    !status ||
    !action ||
    !leadId ||
    !uuid.test(leadId) ||
    !rawVersion ||
    !/^(0|[1-9][0-9]{0,3})$/.test(rawVersion) ||
    !/^\/admin\/projects\/[\da-f-]{36}\/(?:quote-draft-write|quote-working)$/i.test(
      action
    ) ||
    root.dataset.bound
  )
    return;
  root.dataset.bound = 'true';
  const expectedVersion = Number(rawVersion);
  let snapshot: Intent | null = null;
  let token: string | null = null;
  let busy = false;
  let finished = false;
  let abandoned = false;
  fields.disabled = false;
  button.disabled = false;
  amount.value = scope.value = '';

  // Values and pending capability are in-memory only. A navigation/reload
  // intentionally loses the retry capability. Never silently resurrect a
  // pending request from browser history, autofill or local/session storage.
  window.addEventListener(
    'pagehide',
    () => {
      abandoned = true;
      fields.disabled = button.disabled = true;
      token = snapshot = null;
      amount.value = scope.value = '';
    },
    { once: true }
  );
  window.addEventListener('pageshow', (event) => {
    if (event.persisted && abandoned) window.location.reload();
  });

  const finish = (message: string) => {
    finished = true;
    token = snapshot = null;
    amount.value = scope.value = '';
    button.disabled = fields.disabled = true;
    status.textContent = message;
  };

  const request = async (
    operation: 'mint' | 'save',
    payload: Record<string, string>
  ) => {
    try {
      const response = await fetch(action, {
        method: 'POST',
        mode: 'same-origin',
        credentials: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(20000),
        body: new URLSearchParams({
          action: operation,
          leadId,
          expectedVersion: rawVersion,
          ...payload,
        }),
      });
      return decodeComposerResponse(
        response.status,
        await response.json(),
        operation,
        expectedVersion
      );
    } catch {
      return { kind: 'ambiguous' } as const;
    }
  };

  button.onclick = async () => {
    if (busy || finished || abandoned) return;
    if (!snapshot) {
      const totalMinor = parseEuroCents(amount.value);
      if (
        !totalMinor ||
        !scope.value.trim() ||
        Array.from(scope.value).length > 4000 ||
        scope.value.includes('\0')
      ) {
        status.textContent =
          'Enter a positive EUR amount with up to two decimals and a scope of 1–4,000 characters.';
        return;
      }
      snapshot = { totalMinor, scope: scope.value };
      fields.disabled = true;
    }
    busy = button.disabled = true;
    status.textContent = 'Saving the exact internal draft…';
    try {
      if (!token) {
        const minted = await request('mint', {});
        if (abandoned) return;
        if (minted.kind === 'stopped') {
          finish(
            'Draft preparation was rejected. Reload the project to check the current status before trying again.'
          );
          return;
        }
        if (minted.kind !== 'minted') {
          status.textContent =
            'Preparation was not confirmed. Retry preparation for the same draft, or reload to check status.';
          button.textContent = 'Retry same preparation';
          return;
        }
        token = minted.token;
      }
      // A save attempt may commit even if the response is lost. The old
      // server-rendered history no longer establishes current authorization.
      const priorHistory = document.querySelector<HTMLElement>(
        '[data-quote-history]'
      );
      if (priorHistory) {
        priorHistory.hidden = true;
        priorHistory.replaceChildren();
      }
      document.querySelector('[data-owner-quote-review]')?.remove();
      const result = await request('save', { token, ...snapshot });
      if (abandoned) return;
      if (result.kind === 'saved') {
        finish(
          `Internal draft version ${result.version} saved for ${action.endsWith('/quote-working') ? 'owner commercial acknowledgement. Reload this project to review; legal classification remains unknown.' : 'independent review. It will remain unavailable until reviewed.'} No quote issued and no email sent.`
        );
      } else if (result.kind === 'stopped') {
        // If a prior response was lost, even a later stale rejection cannot prove
        // there was no commit. Do not retry with a new token or report no save.
        finish(
          'Save was rejected or the exact intent is no longer valid. The earlier outcome may be unknown. Reload to check status; do not create a replacement.'
        );
      } else {
        status.textContent =
          'Save outcome not confirmed. You can retry this exact draft with the same intent while this page stays open. Do not create a replacement.';
        button.textContent = 'Retry exact save';
      }
    } finally {
      busy = false;
      if (!finished && !abandoned) button.disabled = false;
    }
  };
}
