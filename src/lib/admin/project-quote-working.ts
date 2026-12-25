import type { AdminSession } from '../auth/session';
import { getSupabaseServerClient } from '../supabase/server';
import {
  ownerQuoteConfirmationEnabled,
  decodeOwnerQuotePanel,
  parseOwnerConfirmation,
  type OwnerQuotePanel,
} from './project-quote-owner-confirmation';
import {
  parseQuoteDraftWriteForm,
  decodeWrite,
  type QuoteWriteResult,
} from './project-quote-write';

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const digest = /^[0-9a-f]{64}$/;
export function workingQuoteEnabled(env: Record<string, string | undefined>) {
  return (
    ownerQuoteConfirmationEnabled(env) &&
    env.EVENTNEXUS_PROJECT_QUOTE_WORKING_ENABLED === 'true'
  );
}
export type WorkingPanel =
  | OwnerQuotePanel
  | { kind: 'empty' }
  | { kind: 'eligible'; admissionBinding: string };
type Failure = {
  kind:
    | 'forbidden'
    | 'unavailable'
    | 'not_found'
    | 'stale'
    | 'invalid'
    | 'held'
    | 'busy'
    | 'conflict';
};
type WorkingResult =
  | QuoteWriteResult
  | { kind: 'admitted' }
  | { kind: 'confirmed'; version: number }
  | Failure;
type Input =
  | { action: 'admit'; leadId: string; admissionBinding: string }
  | ({ action: 'confirm' } & NonNullable<
      ReturnType<typeof parseOwnerConfirmation>
    >)
  | NonNullable<ReturnType<typeof parseQuoteDraftWriteForm>>;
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

export function parseWorkingInput(fields: URLSearchParams): Input | null {
  if (fields.get('action') === 'admit') {
    const keys = ['action', 'leadId', 'admissionBinding', 'admission'];
    const leadId = fields.get('leadId')!,
      admissionBinding = fields.get('admissionBinding')!;
    if (
      [...fields.keys()].some((k) => !keys.includes(k)) ||
      keys.some((k) => fields.getAll(k).length !== 1) ||
      !uuid.test(leadId) ||
      !digest.test(admissionBinding) ||
      fields.get('admission') !== 'internal-working-only'
    )
      return null;
    return { action: 'admit', leadId: leadId.toLowerCase(), admissionBinding };
  }
  if (fields.has('confirmation')) {
    const input = parseOwnerConfirmation(fields);
    return input ? { action: 'confirm', ...input } : null;
  }
  return parseQuoteDraftWriteForm(fields);
}
export function decodeWorkingPanel(value: unknown): WorkingPanel | null {
  if (exact(value, ['kind']) && value.kind === 'empty')
    return { kind: 'empty' };
  if (
    exact(value, ['kind', 'admissionBinding']) &&
    value.kind === 'eligible' &&
    typeof value.admissionBinding === 'string' &&
    digest.test(value.admissionBinding)
  )
    return { kind: 'eligible', admissionBinding: value.admissionBinding };
  return decodeOwnerQuotePanel(value);
}
export async function readWorkingQuote(
  admin: AdminSession | null | undefined,
  projectId: string,
  leadId: string | null
): Promise<WorkingPanel | null> {
  if (
    !workingQuoteEnabled(process.env) ||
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
    const { data, error } = await db.rpc('read_working_quote', {
      p_actor_id: admin.user.id,
      p_project_id: projectId,
      p_expected_lead_id: leadId,
    });
    return error ? null : decodeWorkingPanel(data);
  } catch {
    return null;
  }
}
export async function executeWorkingQuote(
  admin: AdminSession | null | undefined,
  projectId: string,
  input: Input
): Promise<WorkingResult> {
  if (!workingQuoteEnabled(process.env)) return { kind: 'not_found' };
  if (admin?.role !== 'admin' || !uuid.test(admin.user?.id ?? ''))
    return { kind: 'forbidden' };
  if (!uuid.test(projectId)) return { kind: 'not_found' };
  const common = {
    p_actor_id: admin.user.id,
    p_project_id: projectId,
    p_expected_lead_id: input.leadId,
  };
  try {
    const db = getSupabaseServerClient();
    if (!('rpc' in db)) return { kind: 'unavailable' };
    const { data, error } =
      input.action === 'admit'
        ? await db.rpc('admit_working_quote', {
            ...common,
            p_admission_binding: input.admissionBinding,
          })
        : input.action === 'confirm'
          ? await db.rpc('confirm_working_quote_draft', {
              ...common,
              p_expected_version: input.expectedVersion,
              p_review_binding: input.reviewBinding,
            })
          : input.action === 'mint'
            ? await db.rpc('mint_working_quote_intent', {
                ...common,
                p_expected_version: input.expectedVersion,
              })
            : await db.rpc('save_working_quote_draft', {
                ...common,
                p_expected_version: input.expectedVersion,
                p_token: input.token,
                p_total_minor: input.totalMinor,
                p_scope: input.scope,
              });
    if (error) return { kind: 'unavailable' };
    if (input.action === 'mint' || input.action === 'save')
      return decodeWrite(data, input);
    if (
      input.action === 'admit' &&
      exact(data, ['kind']) &&
      data.kind === 'admitted'
    )
      return { kind: 'admitted' };
    if (
      input.action === 'confirm' &&
      exact(data, ['kind', 'version']) &&
      data.kind === 'confirmed' &&
      data.version === input.expectedVersion
    )
      return { kind: 'confirmed', version: input.expectedVersion };
    if (
      exact(data, ['kind']) &&
      (data.kind === 'forbidden' ||
        data.kind === 'unavailable' ||
        data.kind === 'not_found' ||
        data.kind === 'stale' ||
        data.kind === 'invalid' ||
        data.kind === 'held' ||
        data.kind === 'busy' ||
        data.kind === 'conflict')
    )
      return { kind: data.kind };
    return { kind: 'unavailable' };
  } catch {
    return { kind: 'unavailable' };
  }
}
