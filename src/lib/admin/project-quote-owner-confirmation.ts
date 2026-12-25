import type { AdminSession } from '../auth/session';
import { getSupabaseServerClient } from '../supabase/server';
import { quoteDraftWriteEnabled } from './project-quote-write';

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const digest = /^[0-9a-f]{64}$/;
export function ownerQuoteConfirmationEnabled(
  env: Record<string, string | undefined>
) {
  return (
    quoteDraftWriteEnabled(env) &&
    env.EVENTNEXUS_PROJECT_QUOTE_OWNER_CONFIRM_ENABLED === 'true'
  );
}

export type OwnerQuotePanel = {
  kind: 'pending' | 'confirmed';
  version: number;
  total: string;
  scope: string;
  reviewBinding: string;
};
type Failure = 'forbidden' | 'unavailable' | 'not_found' | 'stale' | 'invalid';
export type OwnerConfirmResult =
  { kind: 'confirmed'; version: number } | { kind: Failure };
type ConfirmInput = {
  leadId: string;
  expectedVersion: number;
  reviewBinding: string;
};
export function parseOwnerConfirmation(
  fields: URLSearchParams
): ConfirmInput | null {
  const keys = ['leadId', 'expectedVersion', 'reviewBinding', 'confirmation'];
  if (
    [...fields.keys()].some((key) => !keys.includes(key)) ||
    keys.some((key) => fields.getAll(key).length !== 1)
  )
    return null;
  const leadId = fields.get('leadId')!,
    version = fields.get('expectedVersion')!,
    reviewBinding = fields.get('reviewBinding')!;
  if (
    !uuid.test(leadId) ||
    !/^[1-9][0-9]{0,4}$/.test(version) ||
    Number(version) > 10000 ||
    !digest.test(reviewBinding) ||
    fields.get('confirmation') !== 'commercial-only'
  )
    return null;
  return {
    leadId: leadId.toLowerCase(),
    expectedVersion: Number(version),
    reviewBinding,
  };
}
function exact(
  value: unknown,
  keys: string[]
): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((k) => Object.hasOwn(value, k))
  );
}

export function decodeOwnerQuotePanel(value: unknown): OwnerQuotePanel | null {
  if (
    !exact(value, [
      'kind',
      'version',
      'totalMinor',
      'scope',
      'reviewBinding',
    ]) ||
    (value.kind !== 'pending' && value.kind !== 'confirmed') ||
    typeof value.version !== 'number' ||
    !Number.isInteger(value.version) ||
    value.version < 1 ||
    value.version > 10000 ||
    typeof value.totalMinor !== 'string' ||
    !/^[1-9][0-9]{0,11}$/.test(value.totalMinor) ||
    typeof value.scope !== 'string' ||
    !value.scope.trim() ||
    Array.from(value.scope).length > 4000 ||
    typeof value.reviewBinding !== 'string' ||
    !digest.test(value.reviewBinding)
  )
    return null;
  const cents = BigInt(value.totalMinor);
  return {
    kind: value.kind,
    version: value.version,
    total: `€${new Intl.NumberFormat('en-IE').format(cents / 100n)}.${String(cents % 100n).padStart(2, '0')}`,
    scope: value.scope,
    reviewBinding: value.reviewBinding,
  };
}

export async function readOwnerQuoteConfirmation(
  admin: AdminSession | null | undefined,
  projectId: string,
  leadId: string | null
): Promise<OwnerQuotePanel | null> {
  if (
    !ownerQuoteConfirmationEnabled(process.env) ||
    admin?.role !== 'admin' ||
    !uuid.test(admin.user?.id ?? '') ||
    !uuid.test(projectId) ||
    !leadId ||
    !uuid.test(leadId)
  )
    return null;
  try {
    const db = getSupabaseServerClient();
    if (!('rpc' in db)) return null;
    const { data, error } = await db.rpc('read_owner_quote_confirmation', {
      p_actor_id: admin.user.id,
      p_project_id: projectId,
      p_expected_lead_id: leadId,
    });
    return error ? null : decodeOwnerQuotePanel(data);
  } catch {
    return null;
  }
}

export async function confirmOwnerQuote(
  admin: AdminSession | null | undefined,
  projectId: string,
  input: ConfirmInput
): Promise<OwnerConfirmResult> {
  if (!ownerQuoteConfirmationEnabled(process.env)) return { kind: 'not_found' };
  if (admin?.role !== 'admin' || !uuid.test(admin.user?.id ?? ''))
    return { kind: 'forbidden' };
  if (!uuid.test(projectId)) return { kind: 'not_found' };
  try {
    const db = getSupabaseServerClient();
    if (!('rpc' in db)) return { kind: 'unavailable' };
    const { data, error } = await db.rpc('confirm_owner_quote_draft', {
      p_actor_id: admin.user.id,
      p_project_id: projectId,
      p_expected_lead_id: input.leadId,
      p_expected_version: input.expectedVersion,
      p_review_binding: input.reviewBinding,
    });
    if (error) return { kind: 'unavailable' };
    if (
      exact(data, ['kind', 'version']) &&
      data.kind === 'confirmed' &&
      data.version === input.expectedVersion
    )
      return { kind: 'confirmed', version: input.expectedVersion };
    if (exact(data, ['kind'])) {
      if (
        data.kind === 'forbidden' ||
        data.kind === 'not_found' ||
        data.kind === 'invalid' ||
        data.kind === 'stale'
      )
        return { kind: data.kind };
      if (data.kind === 'held') return { kind: 'unavailable' };
    }
    return { kind: 'unavailable' };
  } catch {
    return { kind: 'unavailable' };
  }
}
