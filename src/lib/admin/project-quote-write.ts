import type { AdminSession } from '../auth/session';
import { getSupabaseServerClient } from '../supabase/server';
import { quoteDraftReadEnabled } from './project-quote-drafts';

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
type Env = Record<string, string | undefined>;
type Mint = { action: 'mint'; leadId: string; expectedVersion: number };
type Save = {
  action: 'save';
  leadId: string;
  expectedVersion: number;
  token: string;
  totalMinor: string;
  scope: string;
};
type Input = Mint | Save;
type Failure =
  | 'forbidden'
  | 'not_found'
  | 'invalid'
  | 'unavailable'
  | 'stale'
  | 'held'
  | 'busy'
  | 'conflict';
export type QuoteWriteResult =
  | { kind: 'minted'; token: string }
  | { kind: 'saved'; version: number }
  | { kind: Failure };

export function quoteDraftWriteEnabled(env: Env) {
  return (
    quoteDraftReadEnabled(env) &&
    env.EVENTNEXUS_PROJECT_QUOTE_WRITE_ENABLED === 'true'
  );
}

export function parseQuoteDraftWriteForm(
  fields: URLSearchParams
): Input | null {
  const action = fields.get('action');
  if (action !== 'mint' && action !== 'save') return null;
  const keys = [
    'action',
    'leadId',
    'expectedVersion',
    ...(action === 'save' ? ['token', 'totalMinor', 'scope'] : []),
  ];
  if (
    [...fields.keys()].some((key) => !keys.includes(key)) ||
    keys.some((key) => fields.getAll(key).length !== 1)
  )
    return null;
  const leadId = fields.get('leadId')!;
  const version = fields.get('expectedVersion')!;
  if (!uuid.test(leadId) || !/^(0|[1-9][0-9]{0,3})$/.test(version)) return null;
  const expectedVersion = Number(version);
  if (action === 'mint')
    return { action, leadId: leadId.toLowerCase(), expectedVersion };
  const token = fields.get('token')!;
  const totalMinor = fields.get('totalMinor')!;
  const scope = fields.get('scope')!;
  if (
    !uuid.test(token) ||
    !/^[1-9][0-9]{0,11}$/.test(totalMinor) ||
    !scope.trim() ||
    Array.from(scope).length > 4000 ||
    /[\x00]/u.test(scope)
  )
    return null;
  // Preserve exact content for idempotent retry; amounts are integer cents.
  return {
    action,
    leadId: leadId.toLowerCase(),
    expectedVersion,
    token: token.toLowerCase(),
    totalMinor,
    scope,
  };
}

const failure = (value: unknown): value is Failure =>
  typeof value === 'string' &&
  [
    'forbidden',
    'not_found',
    'invalid',
    'unavailable',
    'stale',
    'held',
    'busy',
    'conflict',
  ].includes(value);
export function decodeWrite(value: unknown, input: Input): QuoteWriteResult {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return { kind: 'unavailable' };
  const row = value as Record<string, unknown>;
  const keys = Object.keys(row);
  if (keys.length === 1 && failure(row.kind)) return { kind: row.kind };
  if (
    input.action === 'mint' &&
    keys.length === 2 &&
    row.kind === 'minted' &&
    typeof row.token === 'string' &&
    uuid.test(row.token)
  )
    return { kind: 'minted', token: row.token };
  if (
    input.action === 'save' &&
    keys.length === 2 &&
    row.kind === 'saved' &&
    row.version === input.expectedVersion + 1
  )
    return { kind: 'saved', version: input.expectedVersion + 1 };
  return { kind: 'unavailable' };
}

/** Server middleware owns Auth and refresh. Caller cannot select the actor or
 * generation; lead/version are coherence guards only. Durable RPC independently
 * rechecks role, gates, admission and exact capability. No issuance/payment. */
export async function executeQuoteDraftWrite(
  admin: AdminSession | null | undefined,
  projectId: string,
  input: Input
): Promise<QuoteWriteResult> {
  if (!quoteDraftWriteEnabled(process.env)) return { kind: 'unavailable' };
  if (admin?.role !== 'admin' || !uuid.test(admin.user?.id ?? ''))
    return { kind: 'forbidden' };
  if (!uuid.test(projectId)) return { kind: 'not_found' };
  const common = {
    p_actor_id: admin.user.id,
    p_project_id: projectId.toLowerCase(),
    p_expected_lead_id: input.leadId,
    p_expected_version: input.expectedVersion,
  };
  try {
    const db = getSupabaseServerClient();
    if (!('rpc' in db)) return { kind: 'unavailable' };
    const { data, error } =
      input.action === 'mint'
        ? await db.rpc('mint_project_quote_draft_intent', common)
        : await db.rpc('save_fenced_project_quote_draft', {
            ...common,
            p_token: input.token,
            p_total_minor: input.totalMinor,
            p_scope: input.scope,
          });
    return error ? { kind: 'unavailable' } : decodeWrite(data, input);
  } catch {
    return { kind: 'unavailable' };
  }
}
