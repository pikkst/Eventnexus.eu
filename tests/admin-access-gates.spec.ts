import { Webhook } from 'standardwebhooks';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { followUpWindow } from '../src/lib/admin/project-follow-up';

test.describe.configure({ mode: 'default' });

const id = 'a0fab056-51c7-4744-aa02-cf749b459707';
const smokeId = '4775d940-d417-45cc-8a45-495e5c52cb64';
const testUiConfigured = process.env.EVENTNEXUS_TEST_SMOKE_UI === '1';
const customerDraftsConfigured =
  process.env.EVENTNEXUS_TEST_CUSTOMER_DRAFTS === '1';
const customerSendConfigured =
  process.env.EVENTNEXUS_TEST_CUSTOMER_SEND === '1';
const manualReplyConfigured = process.env.EVENTNEXUS_TEST_MANUAL_REPLY === '1';
const quoteReadConfigured = process.env.EVENTNEXUS_TEST_QUOTE_READ === '1';
const workingConfigured = process.env.EVENTNEXUS_TEST_QUOTE_WORKING === '1';
const workingReadRpc = '/rest/v1/rpc/read_working_quote';
const workingAdmitRpc = '/rest/v1/rpc/admit_working_quote';
const workingMintRpc = '/rest/v1/rpc/mint_working_quote_intent';
const workingSaveRpc = '/rest/v1/rpc/save_working_quote_draft';
const workingConfirmRpc = '/rest/v1/rpc/confirm_working_quote_draft';
const workingBinding = 'b'.repeat(64);
let workingMode: 'eligible' | 'empty' | 'pending' | 'confirmed' | 'forbidden' =
  'eligible';
let workingVersion = 1;
let workingCalls: { path: string; args: unknown }[] = [];
const ownerConfirmConfigured =
  process.env.EVENTNEXUS_TEST_QUOTE_OWNER_CONFIRM === '1';
const ownerReadRpc = '/rest/v1/rpc/read_owner_quote_confirmation';
const ownerConfirmRpc = '/rest/v1/rpc/confirm_owner_quote_draft';
const ownerReviewBinding = 'a'.repeat(64);
let ownerMode: 'pending' | 'confirmed' | 'forbidden' | 'malformed' = 'pending';
let ownerCalls: { path: string; args: unknown }[] = [];

const quoteWriteConfigured = process.env.EVENTNEXUS_TEST_QUOTE_WRITE === '1';
const quoteMintRpc = '/rest/v1/rpc/mint_project_quote_draft_intent';
const quoteSaveRpc = '/rest/v1/rpc/save_fenced_project_quote_draft';
const quoteToken = 'a0fab056-51c7-4744-aa02-cf749b459708';
let quoteWriteCalls: { path: string; args: unknown }[] = [];
let quoteWriteMode: 'valid' | 'held' | 'malformed' | 'failure' = 'valid';

const quoteReadRpc = '/rest/v1/rpc/read_project_quote_drafts';
let quoteReadResult: unknown = { kind: 'unavailable' };
let quoteReadRequests: unknown[] = [];
let quoteReadFail = false;
const manualReplyRpc = '/rest/v1/rpc/record_manual_project_reply';
const manualReplyPath = '/rest/v1/project_manual_replies';
const manualRecords = new Map<
  string,
  { body: string; row: Record<string, unknown> }
>();
let manualLoseResponse = false;
let manualHistoryUnavailable = false;
const customerSendId = 'c0d0e01f-332c-49cc-a126-9943d897e840';
const customerClaimRpc = '/rest/v1/rpc/claim_customer_project_message_delivery';
const customerDraftRpc = '/rest/v1/rpc/save_customer_project_message_draft';
const email = 'admin-fixture@example.test';
const cookie = (marker: string) => `sb-access-token=synthetic-${marker}`;
const expired = 'sb-access-token=expired; sb-refresh-token=synthetic-refresh';
const profileIds = {
  admin: id,
  member: 'ebeaf056-51c7-4744-aa02-cf749b459707',
  missing: 'c0fab056-51c7-4744-aa02-cf749b459707',
  unavailable: 'd0fab056-51c7-4744-aa02-cf749b459707',
};
const historyErrorId = 'c5b29f09-13b1-4f3e-b13b-a34333f057ed';
const fixtureLead = {
  id: '0651f8d8-68eb-43a8-88f9-af3013fb69cd',
  project_title: 'Synthetic client portal',
  full_name: 'Synthetic contact',
  email: 'private-contact@example.test',
  phone_or_channel: null,
  company_name: null,
  region: null,
  project_type: 'customer_portal',
  idea_description: 'A portal for client requests',
  target_users: null,
  problem_to_solve: null,
  desired_outcome: null,
  timeline: 'exploring',
  budget_range: 'not_sure_yet',
  project_status: null,
  existing_domain: null,
  existing_url: null,
  existing_repo: 'example.test/repo',
  existing_brand_assets: null,
  extra_notes: null,
  required_features: ['Request tracking'],
  technical_needs: [],
  integrations: [],
};

const calls: string[] = [];
const drafts = new Map<string, string>();
let dashboardFixture: 'ready' | 'inbox-down' | null = null;
let followUpFixture:
  | 'ready'
  | 'overdue-down'
  | 'malformed'
  | 'conflict'
  | 'terminal'
  | 'empty'
  | null = null;
const followUpRequests: string[][] = [];
let followUpBoardFixture: 'ready' | 'empty' | 'down' | null = null;
const followUpBoardRequests: URL[] = [];
const followUpTitle = 'Synthetic follow-up <script>not executable</script>';
const fixtureDateOffset = (date: string, delta: number) => {
  const value = new Date(date + 'T00:00:00Z');
  value.setUTCDate(value.getUTCDate() + delta);
  return value.toISOString().slice(0, 10);
};
let linked = false;
let projectPosts = 0;
let statusFixture: { status: string; revision: number } | null = null;
let statusCalls = 0;
const trackingRpc = '/rest/v1/rpc/update_project_tracking';
let trackingFixture: {
  tracking_revision: number;
  admin_notes: string | null;
  lead_score: number;
  next_action: string | null;
  follow_up_date: string | null;
  assigned_admin_id: string | null;
  project_value_estimate: number | null;
} | null = null;
const statusEvents: {
  revision: number;
  from_status: string;
  to_status: string;
  admin_user_id: string;
  changed_at: string;
  reason: string | null;
  archive_override: boolean;
}[] = [];
const transportPath = '/rest/v1/project_message_deliveries';
let transportFixture: string | null = null;
const receiptPath = '/rest/v1/project_message_delivery_receipts';
const receiptRpc = '/rest/v1/rpc/record_project_message_delivery_receipt';
const receiptsEnabled = process.env.EVENTNEXUS_TEST_RECEIPTS_UI !== '0';
const receiptProvider = '56761188-7520-42d8-8898-ff6fc54ce618';
const receiptSecret =
  'whsec_' + Buffer.from('local-receipt-fixture-key').toString('base64');
const inboundSecret =
  'whsec_' + Buffer.from('local-inbound-fixture-key').toString('base64');
const inboundMailbox = 'admin@example.test';
const inboundProvider = '00000000-0000-4000-8000-000000000022';
const inboundRpc = '/rest/v1/rpc/record_inbound_mail_review';
const inboundPath = '/rest/v1/inbound_mail_review';
const inboundRows = new Map<string, Record<string, unknown>>();
const receiptEvents = new Set<string>();
let receiptFixture: string | null = null;
let receiptRpcUnavailable = false;
const stub = createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  calls.push(url.pathname);
  const json = (value: unknown, status = 200) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(value));
  };
  if (url.pathname === '/auth/v1/user') {
    const marker = req.headers.authorization?.replace('Bearer synthetic-', '');
    const profileId = profileIds[marker as keyof typeof profileIds];
    return profileId
      ? json({ id: profileId, email, user_metadata: { role: 'admin' } })
      : json({ msg: 'Expired token' }, 401);
  }
  if (url.pathname === '/auth/v1/token') {
    if (url.searchParams.get('grant_type') !== 'refresh_token')
      return json({}, 400);
    return json({
      user: { id, email },
      access_token: 'synthetic-new-access',
      refresh_token: 'synthetic-new-refresh',
      expires_in: 3600,
      token_type: 'bearer',
    });
  }
  if (url.pathname === '/rest/v1/profiles') {
    if (
      req.headers.apikey !== 'synthetic-server-key' ||
      url.searchParams.get('select') !== 'role'
    ) {
      return json({ message: 'Unexpected role lookup' }, 403);
    }
    const lookup = url.searchParams.get('id');
    if (lookup === `eq.${profileIds.admin}`) return json({ role: 'admin' });
    if (lookup === `eq.${profileIds.member}`) return json({ role: 'user' });
    if (lookup === `eq.${profileIds.unavailable}`)
      return json({ message: 'Unavailable' }, 503);
    return json({ message: 'Missing profile' }, 406);
  }
  if (url.pathname === '/rest/v1/project_leads') {
    if (req.method !== 'GET' || req.headers.apikey !== 'synthetic-server-key')
      return json({}, 403);
    if (dashboardFixture && url.searchParams.get('limit') === '5') {
      if (
        url.searchParams.get('select') !==
          'id,created_at,status,project_title' ||
        url.searchParams.get('order') !== 'created_at.desc,id.desc'
      )
        return json({}, 400);
      if (dashboardFixture === 'inbox-down') return json({}, 503);
      return json([
        {
          id: fixtureLead.id,
          project_title: fixtureLead.project_title,
          status: 'new',
          created_at: '2026-12-19T13:00:00Z',
        },
      ]);
    }
    if (url.searchParams.get('id') !== 'eq.' + fixtureLead.id) return json([]);
    return json([
      { ...fixtureLead, status: 'new', created_at: '2026-12-19T13:00:00Z' },
    ]);
  }
  if (
    [
      workingReadRpc,
      workingAdmitRpc,
      workingMintRpc,
      workingSaveRpc,
      workingConfirmRpc,
    ].includes(url.pathname)
  ) {
    if (req.method !== 'POST' || req.headers.apikey !== 'synthetic-server-key')
      return json({}, 403);
    let body = '';
    req.on('data', (chunk) => (body += String(chunk)));
    req.on('end', () => {
      const row = JSON.parse(body);
      workingCalls.push({ path: url.pathname, args: row });
      if (
        row.p_actor_id !== id ||
        row.p_project_id !== id ||
        row.p_expected_lead_id !== fixtureLead.id ||
        workingMode === 'forbidden'
      )
        return json({ kind: 'forbidden' });
      if (url.pathname === workingReadRpc) {
        if (workingMode === 'eligible')
          return json({ kind: 'eligible', admissionBinding: workingBinding });
        if (workingMode === 'empty') return json({ kind: 'empty' });
        return json({
          kind: workingMode,
          version: workingVersion,
          totalMinor: '125007',
          scope: 'Synthetic <script>working-fixture</script>',
          reviewBinding: ownerReviewBinding,
        });
      }
      if (url.pathname === workingAdmitRpc) {
        if (
          row.p_admission_binding !== workingBinding ||
          !['eligible', 'empty'].includes(workingMode)
        )
          return json({ kind: 'stale' });
        workingMode = 'empty';
        workingVersion = 0;
        return json({ kind: 'admitted' });
      }
      if (url.pathname === workingConfirmRpc) {
        if (
          !['pending', 'confirmed'].includes(workingMode) ||
          row.p_expected_version !== workingVersion ||
          row.p_review_binding !== ownerReviewBinding
        )
          return json({ kind: 'stale' });
        workingMode = 'confirmed';
        return json({ kind: 'confirmed', version: workingVersion });
      }
      if (url.pathname === workingMintRpc) {
        if (
          !['empty', 'confirmed'].includes(workingMode) ||
          row.p_expected_version !== workingVersion
        )
          return json({ kind: 'held' });
        return json({ kind: 'minted', token: quoteToken });
      }
      if (url.pathname === workingSaveRpc) {
        if (row.p_token !== quoteToken) return json({ kind: 'stale' });
        if (
          workingMode === 'pending' &&
          row.p_expected_version === workingVersion - 1
        )
          return json({ kind: 'saved', version: workingVersion });
        if (
          !['empty', 'confirmed'].includes(workingMode) ||
          row.p_expected_version !== workingVersion
        )
          return json({ kind: 'held' });
        workingVersion += 1;
        workingMode = 'pending';
        return json({ kind: 'saved', version: workingVersion });
      }
      return json({ kind: 'unavailable' });
    });
    return;
  }
  if (url.pathname === ownerReadRpc || url.pathname === ownerConfirmRpc) {
    if (req.method !== 'POST' || req.headers.apikey !== 'synthetic-server-key')
      return json({}, 403);
    let body = '';
    req.on('data', (chunk) => (body += String(chunk)));
    req.on('end', () => {
      const row = JSON.parse(body);
      ownerCalls.push({ path: url.pathname, args: row });
      if (
        row.p_actor_id !== id ||
        row.p_project_id !== id ||
        row.p_expected_lead_id !== fixtureLead.id ||
        ownerMode === 'forbidden'
      )
        return json({ kind: 'forbidden' });
      if (ownerMode === 'malformed')
        return json({ kind: 'pending', actor: id });
      if (url.pathname === ownerReadRpc)
        return json({
          kind: ownerMode,
          version: 1,
          totalMinor: '125007',
          scope: 'Synthetic <script>owner-fixture</script>',
          reviewBinding: ownerReviewBinding,
        });
      if (
        row.p_expected_version !== 1 ||
        row.p_review_binding !== ownerReviewBinding
      )
        return json({ kind: 'stale' });
      ownerMode = 'confirmed';
      return json({ kind: 'confirmed', version: 1 });
    });
    return;
  }
  if (url.pathname === quoteMintRpc || url.pathname === quoteSaveRpc) {
    if (req.method !== 'POST' || req.headers.apikey !== 'synthetic-server-key')
      return json({}, 403);
    let body = '';
    req.on('data', (chunk) => (body += String(chunk)));
    req.on('end', () => {
      const row = JSON.parse(body);
      quoteWriteCalls.push({ path: url.pathname, args: row });
      if (
        row.p_actor_id !== id ||
        row.p_project_id !== id ||
        row.p_expected_lead_id !== fixtureLead.id
      )
        return json({ kind: 'forbidden' });
      if (quoteWriteMode === 'failure') return json({}, 503);
      if (quoteWriteMode === 'held') return json({ kind: 'held' });
      if (quoteWriteMode === 'malformed')
        return json({ kind: 'saved', version: 999, actor: id });
      return url.pathname === quoteMintRpc
        ? json({ kind: 'minted', token: quoteToken })
        : json({ kind: 'saved', version: row.p_expected_version + 1 });
    });
    return;
  }
  if (url.pathname === quoteReadRpc) {
    if (req.method !== 'POST' || req.headers.apikey !== 'synthetic-server-key')
      return json({}, 403);
    let body = '';
    req.on('data', (chunk) => (body += String(chunk)));
    req.on('end', () => {
      const row = JSON.parse(body);
      quoteReadRequests.push(row);
      if (
        row.p_actor_id !== id ||
        row.p_project_id !== id ||
        row.p_expected_lead_id !== fixtureLead.id ||
        Object.keys(row).length !== 3
      )
        return json({ kind: 'forbidden' });
      return quoteReadFail ? json({}, 503) : json(quoteReadResult);
    });
    return;
  }
  if (url.pathname === manualReplyPath) {
    if (
      req.method !== 'GET' ||
      req.headers.apikey !== 'synthetic-server-key' ||
      url.searchParams.get('id') ||
      url.searchParams.get('project_id') !== 'eq.' + id ||
      url.searchParams.get('lead_id') !== 'eq.' + fixtureLead.id
    )
      return json({}, 403);
    if (manualHistoryUnavailable) return json({}, 503);
    return json([...manualRecords.values()].map(({ row }) => row));
  }
  if (url.pathname === manualReplyRpc) {
    if (req.method !== 'POST' || req.headers.apikey !== 'synthetic-server-key')
      return json({}, 403);
    let body = '';
    req.on('data', (chunk) => (body += String(chunk)));
    req.on('end', () => {
      const row = JSON.parse(body);
      if (row.p_actor_id !== id) return json('forbidden');
      if (row.p_project_id !== id) return json('not_found');
      if (
        row.p_lead_id !== fixtureLead.id ||
        row.p_sender !== fixtureLead.email
      )
        return json('stale');
      const old = manualRecords.get(row.p_intent_id);
      if (old) return json(old.body === body ? 'saved' : 'conflict');
      manualRecords.set(row.p_intent_id, {
        body,
        row: {
          id: row.p_intent_id,
          project_id: id,
          lead_id: fixtureLead.id,
          recorded_by: id,
          recorded_at: '2026-12-23T12:00:00Z',
          reported_sender: row.p_sender,
          reported_recipient: row.p_recipient,
          received_date: row.p_received_date,
          subject: row.p_subject,
          body: row.p_body,
        },
      });
      if (manualLoseResponse) {
        manualLoseResponse = false;
        return json({}, 503);
      }
      return json('saved');
    });
    return;
  }

  if (url.pathname === customerClaimRpc) {
    // Never return a lease; integration tests cannot send real mail.
    if (req.method !== 'POST' || req.headers.apikey !== 'synthetic-server-key')
      return json({}, 403);
    let body = '';
    req.on('data', (chunk) => (body += String(chunk)));
    req.on('end', () => {
      const q = JSON.parse(body);
      if (
        q.p_message_id !== customerSendId ||
        q.p_project_id !== id ||
        q.p_actor_id !== id ||
        q.p_from !== 'sender@example.test'
      )
        return json({ kind: 'unavailable' });
      if (
        q.p_confirmed_to !== fixtureLead.email ||
        q.p_confirmed_subject !== 'Eligible synthetic message' ||
        q.p_confirmed_body !== 'Synthetic confirmation body'
      )
        return json({ kind: 'confirmation_changed' });
      return json({ kind: 'busy' });
    });
    return;
  }
  if (url.pathname === '/rest/v1/rpc/claim_project_message_delivery') {
    // Never return a claim: an integration test cannot reach the real provider.
    return json(
      req.method === 'POST' && req.headers.apikey === 'synthetic-server-key'
        ? { kind: 'unavailable' }
        : {},
      req.method === 'POST' ? 200 : 403
    );
  }
  if (
    url.pathname === '/rest/v1/rpc/save_project_message_draft' ||
    url.pathname === customerDraftRpc
  ) {
    if (req.method !== 'POST' || req.headers.apikey !== 'synthetic-server-key')
      return json({}, 403);
    let body = '';
    req.on('data', (chunk) => {
      body += String(chunk);
    });
    req.on('end', () => {
      const row = JSON.parse(body);
      if (row.p_actor_id !== id || row.p_sender !== email)
        return json('forbidden');
      if (row.p_project_id !== id) return json('not_found');
      const old = drafts.get(row.p_intent_id);
      if (old && old !== body) return json('conflict');
      drafts.set(row.p_intent_id, body);
      return json('saved');
    });
    return;
  }
  if (url.pathname === trackingRpc) {
    if (
      req.method !== 'POST' ||
      req.headers.apikey !== 'synthetic-server-key' ||
      !trackingFixture
    )
      return json({}, 403);
    let body = '';
    req.on('data', (chunk) => (body += String(chunk)));
    req.on('end', () => {
      const q = JSON.parse(body);
      if (q.p_actor_id !== id || q.p_project_id !== id)
        return json({ kind: 'forbidden' });
      if (q.p_expected_revision !== trackingFixture!.tracking_revision)
        return json({ kind: 'stale' });
      if (q.p_assigned_admin_id !== null && q.p_assigned_admin_id !== id)
        return json({ kind: 'invalid_assignee' });
      trackingFixture = {
        tracking_revision: trackingFixture!.tracking_revision + 1,
        admin_notes: q.p_admin_notes,
        lead_score: q.p_lead_score,
        next_action: q.p_next_action,
        follow_up_date: q.p_follow_up_date,
        assigned_admin_id: q.p_assigned_admin_id,
        project_value_estimate:
          q.p_project_value_estimate === null
            ? null
            : Number(q.p_project_value_estimate),
      };
      return json({ kind: 'ok', revision: trackingFixture.tracking_revision });
    });
    return;
  }
  if (url.pathname === '/rest/v1/rpc/change_project_status') {
    statusCalls += 1;
    if (
      req.method !== 'POST' ||
      req.headers.apikey !== 'synthetic-server-key' ||
      !statusFixture
    )
      return json({}, 403);
    let body = '';
    req.on('data', (chunk) => {
      body += String(chunk);
    });
    req.on('end', () => {
      const payload = JSON.parse(body);
      if (payload.p_admin_user_id !== id || payload.p_project_id !== id)
        return json({}, 403);
      if (payload.p_expected_revision !== statusFixture?.revision)
        return json({ kind: 'stale' });
      if (!statusFixture) return json({}, 403);
      const previous = statusFixture;
      statusFixture = {
        status: payload.p_target,
        revision: previous.revision + 1,
      };
      statusEvents.push({
        revision: statusFixture.revision,
        from_status: previous.status,
        to_status: statusFixture.status,
        admin_user_id: payload.p_admin_user_id,
        changed_at: '2026-12-19T13:00:00Z',
        reason: payload.p_reason,
        archive_override: payload.p_archive_override,
      });
      return json({
        kind: 'ok',
        status: statusFixture.status,
        revision: statusFixture.revision,
      });
    });
    return;
  }
  if (url.pathname === '/rest/v1/project_status_events') {
    if (
      url.searchParams.get('project_id') !== 'eq.' + id ||
      req.headers.apikey !== 'synthetic-server-key' ||
      !statusFixture
    )
      return json({}, 503);
    return json(statusEvents);
  }
  if (url.pathname === '/rest/v1/projects') {
    if (
      req.method === 'POST' &&
      req.headers.apikey === 'synthetic-server-key'
    ) {
      projectPosts += 1;
      let body = '';
      req.on('data', (chunk) => {
        body += String(chunk);
      });
      req.on('end', () => {
        if (body !== JSON.stringify({ lead_id: fixtureLead.id }))
          return json({ code: '23503' }, 409);
        if (linked) return json({ code: '23505' }, 409);
        linked = true;
        res.writeHead(201);
        res.end();
      });
      return;
    }
    if (req.method !== 'GET' || req.headers.apikey !== 'synthetic-server-key')
      return json({ message: 'Unexpected project read' }, 403);
    if (
      url.searchParams.get('select')?.includes('follow_up_date,next_action')
    ) {
      const bounds = url.searchParams.getAll('follow_up_date');
      followUpRequests.push(bounds);
      const window = followUpWindow(new Date())!;
      const overdue = bounds.length === 1 && bounds[0] === 'lt.' + window.today;
      const upcoming =
        bounds.length === 2 &&
        bounds[0] === 'gte.' + window.today &&
        bounds[1] === 'lte.' + window.through;
      if (
        url.searchParams.get('select') !==
          'id,status,follow_up_date,next_action,lead:project_leads!projects_lead_id_fkey(project_title)' ||
        url.searchParams.get('order') !== 'follow_up_date.asc,id.asc' ||
        url.searchParams.get('limit') !== '6' ||
        url.searchParams.get('status') !==
          'in.(new,reviewed,accepted,in_progress,awaiting_client_input,delivered,blocked,on_hold)' ||
        (!overdue && !upcoming)
      )
        return json({}, 400);
      if (!followUpFixture || followUpFixture === 'empty') return json([]);
      if (overdue && followUpFixture === 'overdue-down') return json({}, 503);
      const row = (n: number, due: string) => ({
        id: '00000000-0000-4000-8000-' + String(n).padStart(12, '0'),
        status: 'awaiting_client_input',
        follow_up_date: due,
        next_action: n === 1 ? 'Synthetic next action <b>safe</b>' : null,
        lead: { project_title: n === 1 ? followUpTitle : 'Follow-up ' + n },
      });
      if (overdue && followUpFixture === 'malformed')
        return json([row(1, '2026-02-30')]);
      if (overdue && followUpFixture === 'terminal')
        return json([
          {
            ...row(1, fixtureDateOffset(window.today, -1)),
            status: 'completed',
          },
        ]);
      if (overdue)
        return json(
          Array.from({ length: 6 }, (_, index) =>
            row(index + 1, fixtureDateOffset(window.today, -6 + index))
          )
        );
      return json([
        row(followUpFixture === 'conflict' ? 1 : 7, window.today),
        row(8, window.through),
      ]);
    }
    if (
      url.searchParams
        .get('select')
        ?.includes('updated_at,follow_up_date,lead:')
    ) {
      followUpBoardRequests.push(url);
      const window = followUpWindow(new Date())!;
      const bounds = url.searchParams.getAll('follow_up_date');
      const overdue = bounds.length === 1 && bounds[0] === 'lt.' + window.today;
      const upcoming =
        bounds.length === 2 &&
        bounds[0] === 'gte.' + window.today &&
        bounds[1] === 'lte.' + window.through;
      const offset = Number(url.searchParams.get('offset'));
      if (
        url.searchParams.get('select') !==
          'id,lead_id,status,created_at,updated_at,follow_up_date,lead:project_leads!projects_lead_id_fkey(id,project_title,full_name,project_type,timeline,budget_range)' ||
        url.searchParams.get('order') !== 'follow_up_date.asc,id.asc' ||
        url.searchParams.get('limit') !== '26' ||
        url.searchParams.get('status') !==
          'in.(new,reviewed,accepted,in_progress,awaiting_client_input,delivered,blocked,on_hold)' ||
        ![0, 25].includes(offset) ||
        (!overdue && !upcoming)
      )
        return json({}, 400);
      if (followUpBoardFixture === 'down') return json({}, 503);
      if (!followUpBoardFixture || followUpBoardFixture === 'empty')
        return json([]);
      const makeRow = (n: number) => ({
        id: '00000000-0000-4000-8000-' + String(n).padStart(12, '0'),
        lead_id: fixtureLead.id,
        status: 'awaiting_client_input',
        created_at: '2026-12-19T13:00:00Z',
        updated_at: '2026-12-20T13:00:00Z',
        follow_up_date: overdue
          ? fixtureDateOffset(window.today, -1)
          : window.today,
        lead: { ...fixtureLead, project_title: 'Board follow-up ' + n },
      });
      return json(
        Array.from({ length: overdue && offset === 0 ? 26 : 1 }, (_, index) =>
          makeRow(offset + index + 1)
        )
      );
    }
    if (dashboardFixture && url.searchParams.get('limit') === '5') {
      if (
        url.searchParams.get('select') !==
          'id,status,updated_at,lead:project_leads!projects_lead_id_fkey(project_title)' ||
        url.searchParams.get('order') !== 'updated_at.desc,id.desc'
      )
        return json({}, 400);
      return json([
        {
          id,
          status: 'in_progress',
          updated_at: '2026-12-20T13:00:00Z',
          lead: { project_title: fixtureLead.project_title },
        },
      ]);
    }
    if (
      url.searchParams.get('lead_id') === 'in.(' + fixtureLead.id + ')' &&
      url.searchParams.get('select') === 'id,lead_id' &&
      url.searchParams.get('limit') === '2'
    )
      return json(linked ? [{ id, lead_id: fixtureLead.id }] : []);
    if (url.searchParams.get('lead_id') === 'eq.' + fixtureLead.id)
      return json(linked ? [{ id, lead_id: fixtureLead.id }] : []);
    const filter = url.searchParams.get('id');
    if (url.searchParams.get('select')?.includes('tracking_revision')) {
      return json(
        filter === 'eq.' + id && trackingFixture
          ? [{ id, ...trackingFixture }]
          : []
      );
    }
    if (filter === 'eq.' + id || filter === 'eq.' + historyErrorId) {
      return json([
        {
          id: filter.slice(3),
          lead_id: fixtureLead.id,
          status: statusFixture?.status ?? 'new',
          status_revision: statusFixture?.revision,
          created_at: '2026-12-19T13:00:00Z',
          updated_at: '2026-12-20T13:00:00Z',
          admin_notes: '<script>private-note</script>',
          lead_score: 0,
          next_action: 'Prepare scope',
          follow_up_date: null,
          assigned_admin_id: null,
          project_value_estimate: 0,
          ...(trackingFixture ?? {}),
          lead: fixtureLead,
        },
      ]);
    }
    if (linked && !filter)
      return json([
        {
          id,
          lead_id: fixtureLead.id,
          status: statusFixture?.status ?? 'new',
          status_revision: statusFixture?.revision,
          created_at: '2026-12-19T13:00:00Z',
          updated_at: '2026-12-19T13:00:00Z',
          lead: fixtureLead,
        },
      ]);
    return json([]);
  }
  if (url.pathname === '/rest/v1/webhook_events') {
    return json(
      req.method === 'POST' ? [] : {},
      req.method === 'POST' ? 201 : 403
    );
  }
  if (url.pathname === inboundRpc) {
    if (req.method !== 'POST' || req.headers.apikey !== 'synthetic-server-key')
      return json({}, 403);
    let body = '';
    req.on('data', (chunk) => (body += String(chunk)));
    req.on('end', () => {
      const row = JSON.parse(body);
      if (
        Object.keys(row).sort().join(',') !==
          'p_provider_id,p_received_at,p_recipient,p_sender,p_subject' ||
        row.p_recipient !== inboundMailbox
      )
        return json({}, 400);
      const existing = inboundRows.get(row.p_provider_id);
      if (existing)
        return json(
          existing.sender === row.p_sender &&
            existing.recipient === row.p_recipient &&
            existing.subject === row.p_subject &&
            existing.received_at === row.p_received_at
            ? 'duplicate'
            : 'conflict'
        );
      inboundRows.set(row.p_provider_id, {
        provider_id: row.p_provider_id,
        sender: row.p_sender,
        recipient: row.p_recipient,
        subject: row.p_subject,
        received_at: row.p_received_at,
      });
      return json('recorded');
    });
    return;
  }
  if (url.pathname === inboundPath) {
    if (
      req.method !== 'GET' ||
      req.headers.apikey !== 'synthetic-server-key' ||
      url.searchParams.get('recipient') !== 'eq.' + inboundMailbox ||
      url.searchParams.get('select') !==
        'provider_id,sender,recipient,subject,received_at'
    )
      return json({}, 403);
    const filter = url.searchParams.get('provider_id');
    return json(
      [...inboundRows.values()].filter(
        (row) => !filter || filter === 'eq.' + row.provider_id
      )
    );
  }
  if (url.pathname === receiptRpc) {
    if (req.method !== 'POST' || req.headers.apikey !== 'synthetic-server-key')
      return json({}, 403);
    if (receiptRpcUnavailable) return json({}, 403);
    let body = '';
    req.on('data', (chunk) => {
      body += String(chunk);
    });
    req.on('end', () => {
      const row = JSON.parse(body);
      if (
        Object.keys(row).sort().join(',') !==
          'p_event_id,p_occurred_at,p_provider_id,p_recipient,p_state' ||
        row.p_occurred_at !== '2026-12-21T16:00:00.123456Z'
      )
        return json({}, 400);
      if (receiptEvents.has(row.p_event_id)) return json('duplicate');
      if (
        row.p_provider_id !== receiptProvider ||
        row.p_recipient !== fixtureLead.email
      )
        return json('ignored');
      if (transportFixture !== 'accepted') return json('retry');
      receiptEvents.add(row.p_event_id);
      receiptFixture = row.p_state;
      return json('recorded');
    });
    return;
  }
  if (url.pathname === receiptPath) {
    if (
      req.method !== 'GET' ||
      req.headers.apikey !== 'synthetic-server-key' ||
      url.searchParams.get('select') !== 'message_id,state' ||
      url.searchParams.get('message_id') !== 'in.(' + smokeId + ')' ||
      url.searchParams.get('limit') !== '1' ||
      receiptFixture === 'unavailable'
    )
      return json({}, 403);
    return json(
      receiptFixture
        ? [
            {
              message_id: receiptFixture === 'unrelated' ? id : smokeId,
              state:
                receiptFixture === 'unrelated' ? 'delivered' : receiptFixture,
            },
          ]
        : []
    );
  }
  if (url.pathname === transportPath) {
    const ids = url.searchParams
      .get('message_id')
      ?.match(/^in\.(\(.*\))$/)?.[1];
    if (
      req.method !== 'GET' ||
      req.headers.apikey !== 'synthetic-server-key' ||
      url.searchParams.get('select') !== 'message_id,state' ||
      !ids?.slice(1, -1).split(',').includes(smokeId)
    )
      return json({}, 403);
    if (transportFixture === 'unavailable') return json({}, 403);
    return json(
      transportFixture ? [{ message_id: smokeId, state: transportFixture }] : []
    );
  }
  if (url.pathname === '/rest/v1/project_messages') {
    const filter = url.searchParams.get('project_id');
    if (
      req.method !== 'GET' ||
      req.headers.apikey !== 'synthetic-server-key' ||
      url.searchParams.get('limit') !== '11' ||
      url.searchParams.get('select')?.includes('sender_email') ||
      filter !== 'eq.' + id
    )
      return json({}, 503);
    return json([
      ...(customerSendConfigured
        ? [
            {
              id: customerSendId,
              project_id: id,
              created_at: '2026-12-22T01:00:00Z',
              sender_type: 'admin',
              subject: 'Eligible synthetic message',
              body: 'Synthetic confirmation body',
              sent_via_email: false,
              customer_delivery_eligible: true,
              draft_admin_id: id,
              draft_lead_id: fixtureLead.id,
            },
          ]
        : []),
      ...[...drafts.values()].map((raw) => {
        const draft = JSON.parse(raw);
        return {
          id: draft.p_intent_id,
          project_id: id,
          created_at: '2026-12-21T15:00:00Z',
          sender_type: 'admin',
          subject: draft.p_subject,
          body: draft.p_body,
          sent_via_email: false,
        };
      }),
      {
        id: smokeId,
        project_id: id,
        created_at: '2026-12-19T14:00:00Z',
        sender_type: 'admin',
        subject: 'Existing message',
        body: 'Saved in test fixture',
        sent_via_email: false,
        sender_email: 'not-for-html@example.test',
      },
    ]);
  }
  return json({ message: 'Unexpected fixture route' }, 404);
});

let server: ChildProcess | undefined;
let base: string;

test.beforeAll(async () => {
  test.setTimeout(60_000);
  stub.listen(0, '127.0.0.1');
  await once(stub, 'listening');
  const upstreamPort = (stub.address() as AddressInfo).port;
  const env = {
    ...process.env,
    SUPABASE_URL: `http://127.0.0.1:${upstreamPort}`,
    PUBLIC_SUPABASE_URL: `http://127.0.0.1:${upstreamPort}`,
    PUBLIC_SUPABASE_ANON_KEY: 'synthetic-anon-key',
    SUPABASE_SERVICE_ROLE_KEY: 'synthetic-server-key',
    SUPABASE_MOCK_MODE: 'false',
    EVENTNEXUS_PROJECT_QUOTE_WORKING_ENABLED: workingConfigured
      ? 'true'
      : 'false',
    EVENTNEXUS_PROJECT_QUOTE_OWNER_CONFIRM_ENABLED: ownerConfirmConfigured
      ? 'true'
      : 'false',
    EVENTNEXUS_PROJECT_QUOTE_WRITE_ENABLED: quoteWriteConfigured
      ? 'true'
      : 'false',
    EVENTNEXUS_PROJECT_QUOTE_READ_ENABLED: quoteReadConfigured
      ? 'true'
      : 'false',
    EVENTNEXUS_PROJECT_MAIL_TEST_ENABLED: testUiConfigured ? 'true' : 'false',
    EVENTNEXUS_PROJECT_MAIL_TEST_PROJECT: id,
    EVENTNEXUS_PROJECT_MAIL_TEST_DRAFT: smokeId,
    EVENTNEXUS_PROJECT_MAIL_TEST_RECIPIENT: fixtureLead.email,
    EVENTNEXUS_PROJECT_MAIL_SEND_ENABLED: customerSendConfigured
      ? 'true'
      : 'false',
    EVENTNEXUS_PROJECT_MAIL_CLIENT_ENABLED:
      customerDraftsConfigured || customerSendConfigured ? 'true' : 'false',
    RESEND_API_KEY: 'synthetic-only-key',
    RESEND_WEBHOOK_SECRET: receiptSecret,
    EVENTNEXUS_INBOUND_MAIL_ENABLED: 'true',
    EVENTNEXUS_PROJECT_MANUAL_REPLY_ENABLED: manualReplyConfigured
      ? 'true'
      : 'false',
    EVENTNEXUS_INBOUND_MAIL_RECIPIENT: inboundMailbox,
    RESEND_INBOUND_WEBHOOK_SECRET: inboundSecret,
    RESEND_INBOUND_READ_API_KEY: '',
    WEBHOOK_TEST_MODE: 'false',
    EVENTNEXUS_PROJECT_MAIL_RECEIPTS_ENABLED: receiptsEnabled
      ? 'true'
      : 'false',
    RESEND_FROM_EMAIL: 'sender@example.test',
    ASTRO_TELEMETRY_DISABLED: '1',
    NO_PROXY: '127.0.0.1,localhost',
    no_proxy: '127.0.0.1,localhost',
  };
  server = spawn(
    process.execPath,
    [
      'node_modules/astro/astro.js',
      'dev',
      '--host',
      '127.0.0.1',
      '--port',
      '0',
    ],
    { env, stdio: ['ignore', 'pipe', 'pipe'] }
  );
  const result = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('Astro fixture startup timed out')),
      35_000
    );
    let output = '';
    function consume(chunk: Buffer) {
      output = (output + chunk.toString()).slice(-8000);
      const match = output.match(/http:\/\/127\.0\.0\.1:(\d+)\//);
      if (match && Number(match[1]) > 0) {
        clearTimeout(timer);
        resolve(match[0].replace(/\/$/, ''));
      }
    }
    server?.stdout?.on('data', consume);
    server?.stderr?.on('data', consume);
    server?.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    server?.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Astro fixture exited (${code})`));
    });
  });
  base = result;
});

test.afterAll(async () => {
  if (server && server.exitCode === null && server.signalCode === null) {
    const exit = once(server, 'exit');
    server.kill();
    await exit;
  }
  if (stub.listening)
    await new Promise<void>((resolve) => stub.close(() => resolve()));
});

test('anonymous admin routes redirect without reaching the auth service', async ({
  request,
}) => {
  const before = calls.length;
  for (const path of [
    '/admin',
    '/admin/projects',
    '/admin/leads',
    '/admin/leads/' + id,
    '/admin/projects/' + id,
  ]) {
    const response = await request.get(base + path, { maxRedirects: 0 });
    expect(response.status()).toBe(302);
    expect(response.headers().location).toBe('/admin/login');
    expect(response.headers()['cache-control']).toBe('no-store');
    expect(await response.text()).toBe('');
  }
  expect((await request.get(base + '/admin/login')).ok()).toBe(true);
  expect(calls.length).toBe(before);
});

test('non-admin and unavailable role lookups never reach protected pages', async ({
  request,
}) => {
  const before = calls.length;
  for (const role of ['member', 'missing', 'unavailable']) {
    for (const path of [
      '/admin',
      '/admin/projects',
      '/admin/leads/' + id,
      '/admin/projects/' + id,
    ]) {
      const response = await request.get(base + path, {
        headers: { Cookie: cookie(role) },
        maxRedirects: 0,
      });
      expect(response.status()).toBe(403);
      expect(response.headers()['cache-control']).toBe('no-store');
      expect(response.headers()['set-cookie']).toBeUndefined();
      expect(await response.text()).toBe('Forbidden');
    }
  }
  expect(calls.slice(before)).not.toContain('/rest/v1/projects');
  expect(calls.slice(before)).not.toContain('/rest/v1/project_leads');
  expect(calls.slice(before)).not.toContain('/rest/v1/project_messages');
  expect(calls.slice(before)).not.toContain(transportPath);
});

test('verified admin reaches the workspace and bypasses the login form', async ({
  request,
}) => {
  const headers = { Cookie: cookie('admin') };
  const page = await request.get(base + '/admin', { headers, maxRedirects: 0 });
  expect(page.status()).toBe(200);
  expect(page.headers()['cache-control']).toBe('no-store');
  expect(await page.text()).toContain('Admin workspace');
  const login = await request.get(base + '/admin/login', {
    headers,
    maxRedirects: 0,
  });
  expect(login.status()).toBe(302);
  expect(login.headers().location).toBe('/admin');
});

test('expired access is refreshed and the rotated cookies remain HttpOnly', async ({
  request,
}) => {
  const before = calls.length;
  const response = await request.get(base + '/admin/projects', {
    headers: { Cookie: expired },
    maxRedirects: 0,
  });
  expect(response.status()).toBe(200);
  expect(calls.slice(before)).toEqual([
    '/auth/v1/user',
    '/auth/v1/token',
    '/rest/v1/profiles',
    '/rest/v1/projects',
  ]);
  expect(await response.text()).toContain('No projects on this page');
  const cookies = response
    .headersArray()
    .filter(({ name }) => name.toLowerCase() === 'set-cookie')
    .map(({ value }) => value);
  expect(cookies).toHaveLength(2);
  expect(cookies.every((value) => /HttpOnly/i.test(value))).toBe(true);
  expect(
    cookies.some((value) =>
      value.startsWith('sb-access-token=synthetic-new-access;')
    )
  ).toBe(true);
  expect(
    cookies.some((value) =>
      value.startsWith('sb-refresh-token=synthetic-new-refresh;')
    )
  ).toBe(true);
});

test('identity replies for admin and non-admin cannot be cached', async ({
  request,
}) => {
  for (const role of ['member', 'admin']) {
    const response = await request.get(base + '/api/admin/auth/me', {
      headers: { Cookie: cookie(role) },
    });
    expect(response.headers()['cache-control']).toBe('no-store');
    expect(await response.json()).toEqual(
      role === 'admin'
        ? { authenticated: true, user: { id, email }, role: 'admin' }
        : { authenticated: false }
    );
  }
});

test('logout clears both cookies at the same path and cannot be cached', async ({
  request,
}) => {
  const active = await request.get(base + '/admin', {
    headers: { Cookie: expired },
    maxRedirects: 0,
  });
  expect(active.status()).toBe(200);
  const response = await request.post(base + '/api/admin/auth/logout', {
    headers: { Origin: base },
  });
  expect(response.headers()['cache-control']).toBe('no-store');
  const cookies = response
    .headersArray()
    .filter(({ name }) => name.toLowerCase() === 'set-cookie')
    .map(({ value }) => value);
  expect(cookies).toHaveLength(2);
  for (const name of ['sb-access-token', 'sb-refresh-token']) {
    expect(
      cookies.some(
        (value) =>
          value.startsWith(name + '=') &&
          /Path=\//i.test(value) &&
          /Expires=|Max-Age=0/i.test(value)
      )
    ).toBe(true);
  }
  expect(await response.json()).toEqual({ ok: true });
  const denied = await request.get(base + '/admin', { maxRedirects: 0 });
  expect(denied.status()).toBe(302);
  expect(denied.headers().location).toBe('/admin/login');
});

test('project detail renders contact, scope, assets and saved history, with no edit or send action', async ({
  context,
  page,
}) => {
  await context.addCookies([
    { name: 'sb-access-token', value: 'synthetic-admin', url: base },
  ]);
  if (test.info().project.name.includes('mobile'))
    await page.setViewportSize({ width: 390, height: 844 });
  const result = await page.goto(base + '/admin/projects/' + id);
  expect(result?.status()).toBe(200);
  expect(result?.headers()['cache-control']).toBe('no-store');
  expect(result?.headers()['referrer-policy']).toBe('same-origin');
  await expect(
    page.getByRole('heading', { name: 'Synthetic client portal' })
  ).toBeVisible();
  for (const value of [
    'private-contact@example.test',
    'Request tracking',
    'example.test/repo',
    'Prepare scope',
    '<script>private-note</script>',
    'Existing message',
    'Saved in test fixture',
  ]) {
    await expect(page.getByText(value, { exact: true })).toBeVisible();
  }
  await expect(
    page.getByRole('link', { name: 'Open original inquiry' })
  ).toHaveAttribute('href', '/admin/leads/' + fixtureLead.id);
  await expect(page.locator('form')).toHaveCount(0);
  expect((await result?.text()) ?? '').not.toContain(
    'not-for-html@example.test'
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth
    )
  ).toBe(true);
});

const quoteFixture = (long = false) => ({
  kind: 'ok',
  history: [
    {
      version: 1,
      totalMinor: '999999999999',
      recordedAt: '2026-12-24T11:00:00.000Z',
    },
  ],
  hasMore: false,
  latestScope:
    '<script>quote-fixture</script>' + (long ? 'x'.repeat(1000) : ''),
});
const quoteReadCases = [
  { title: 'revoked administrator', result: { kind: 'forbidden' } },
  { title: 'unavailable binding', result: { kind: 'unavailable' } },
  { title: 'missing project', result: { kind: 'not_found' } },
  {
    title: 'malformed projection',
    result: {
      kind: 'ok',
      history: [],
      hasMore: false,
      latestScope: null,
      actor: id,
    },
  },
  { title: 'RPC failure', result: { kind: 'unavailable' }, fail: true },
  {
    title: 'valid empty generation',
    result: { kind: 'ok', history: [], hasMore: false, latestScope: null },
    empty: true,
  },
] as const;
const quoteReadExpected = {
  p_actor_id: id,
  p_project_id: id,
  p_expected_lead_id: fixtureLead.id,
};
const quoteUnavailable = 'Internal quote draft history is unavailable.';
const quoteEmpty = 'No internal quote drafts recorded.';
const quoteAmount = '€9,999,999,999.99';
function resetQuoteReadFixture() {
  quoteReadResult = { kind: 'unavailable' };
  quoteReadFail = false;
  quoteReadRequests = [];
}

test('quote draft read stays disabled or uses verified admin over actual SSR HTTP', async ({
  request,
}) => {
  const path = base + '/admin/projects/' + id;
  const forgedPath = path + '?actor=forged&lead=forged&generation=forged';
  resetQuoteReadFixture();
  quoteReadResult = quoteFixture();
  try {
    expect((await request.get(path, { maxRedirects: 0 })).status()).toBe(302);
    expect(
      (
        await request.get(path, {
          headers: { Cookie: cookie('member') },
          maxRedirects: 0,
        })
      ).status()
    ).toBe(403);
    expect(quoteReadRequests).toEqual([]);
    const adminHeaders = { Cookie: cookie('admin') };
    const result = await request.get(forgedPath, { headers: adminHeaders });
    expect(result.status()).toBe(200);
    expect(result.headers()['cache-control']).toBe('no-store');
    expect(result.headers()['x-robots-tag']).toBe('noindex');
    const html = await result.text();
    expect(html).not.toContain('synthetic-server-key');
    if (!quoteReadConfigured) {
      expect(html).not.toContain('Internal quote drafts');
      expect(quoteReadRequests).toEqual([]);
      return;
    }
    expect(html).toContain('Internal quote drafts');
    expect(html).toContain('&lt;script&gt;quote-fixture&lt;/script&gt;');
    expect(html).not.toContain('<script>quote-fixture</script>');
    expect(html).toContain(quoteAmount);
    expect(quoteReadRequests).toEqual([quoteReadExpected]);
  } finally {
    resetQuoteReadFixture();
  }
});

async function guardQuoteBrowser(page: Page, context: BrowserContext) {
  await context.addCookies([
    { name: 'sb-access-token', value: 'synthetic-admin', url: base },
  ]);
  if (test.info().project.name.includes('mobile'))
    await page.setViewportSize({ width: 390, height: 844 });
  const unexpected: string[] = [];
  await page.route('**/*', (route) => {
    if (new URL(route.request().url()).origin === base) return route.continue();
    unexpected.push(route.request().url());
    return route.abort();
  });
  return unexpected;
}

test('quote draft read stays disabled or uses verified admin and current lead', async ({
  context,
  page,
  request,
}) => {
  const path = base + '/admin/projects/' + id;
  resetQuoteReadFixture();
  quoteReadResult = quoteFixture(true);
  try {
    expect((await request.get(path, { maxRedirects: 0 })).status()).toBe(302);
    expect(
      (
        await request.get(path, {
          headers: { Cookie: cookie('member') },
          maxRedirects: 0,
        })
      ).status()
    ).toBe(403);
    expect(quoteReadRequests).toEqual([]);
    const unexpected = await guardQuoteBrowser(page, context);
    const result = await page.goto(
      path + '?actor=forged&lead=forged&generation=forged',
      { waitUntil: 'domcontentloaded' }
    );
    expect(result?.status()).toBe(200);
    expect(result?.headers()['cache-control']).toBe('no-store');
    expect(result?.headers()['x-robots-tag']).toBe('noindex');
    const panel = page.getByRole('region', { name: 'Internal quote drafts' });
    if (!quoteReadConfigured) {
      await expect(panel).toHaveCount(0);
      expect(quoteReadRequests).toEqual([]);
      expect(unexpected).toEqual([]);
      return;
    }
    await expect(panel).toBeVisible();
    await expect(panel.getByText(quoteAmount, { exact: true })).toBeVisible();
    await expect(
      panel.getByText(/<script>quote-fixture<\/script>/)
    ).toBeVisible();
    await expect(panel.locator('script,form,button,a')).toHaveCount(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth
      )
    ).toBe(true);
    expect(quoteReadRequests).toEqual([quoteReadExpected]);
    expect(await result?.text()).not.toContain('synthetic-server-key');
    expect(unexpected).toEqual([]);
  } finally {
    resetQuoteReadFixture();
  }
});

// Opt-in-only, independently budgeted acceptance for each state. The route
// renders quote data server-side. First request the identical URL while a
// positive snapshot is available, then change the stub and request it again:
// every scenario independently proves no stale response. Finally navigate a
// fresh browser once and assert the resulting DOM, without serial reloads
// sharing the entire test's 30-second budget.
if (quoteReadConfigured) {
  for (const scenario of quoteReadCases) {
    test(`quote draft read stays disabled or uses verified admin: ${scenario.title}`, async ({
      context,
      page,
      request,
    }) => {
      resetQuoteReadFixture();
      quoteReadResult = quoteFixture();
      const path =
        base +
        '/admin/projects/' +
        id +
        '?actor=forged&lead=forged&generation=forged';
      const headers = { Cookie: cookie('admin') };
      try {
        const previous = await request.get(path, { headers });
        expect(previous.status()).toBe(200);
        expect(previous.headers()['cache-control']).toBe('no-store');
        const before = await previous.text();
        expect(before).toContain('&lt;script&gt;quote-fixture&lt;/script&gt;');
        expect(before).toContain(quoteAmount);
        expect(quoteReadRequests).toEqual([quoteReadExpected]);

        quoteReadResult = scenario.result;
        quoteReadFail = 'fail' in scenario;
        const changed = await request.get(path, { headers });
        expect(changed.status()).toBe(200);
        expect(changed.headers()['cache-control']).toBe('no-store');
        expect(changed.headers()['x-robots-tag']).toBe('noindex');
        const body = await changed.text();
        const empty = 'empty' in scenario;
        expect(body).toContain(empty ? quoteEmpty : quoteUnavailable);
        expect(body).not.toContain(empty ? quoteUnavailable : quoteEmpty);
        expect(body).not.toContain('quote-fixture');
        expect(body).not.toContain(quoteAmount);
        expect(body).not.toContain('synthetic-server-key');
        expect(quoteReadRequests).toEqual([
          quoteReadExpected,
          quoteReadExpected,
        ]);

        const unexpected = await guardQuoteBrowser(page, context);
        const response = await page.goto(path, {
          waitUntil: 'domcontentloaded',
        });
        expect(response?.status()).toBe(200);
        expect(response?.headers()['cache-control']).toBe('no-store');
        expect(response?.headers()['x-robots-tag']).toBe('noindex');
        const panel = page.getByRole('region', {
          name: 'Internal quote drafts',
        });
        await expect(panel).toBeVisible();
        await expect(
          panel.getByText(empty ? quoteEmpty : quoteUnavailable)
        ).toBeVisible();
        await expect(
          panel.getByText(empty ? quoteUnavailable : quoteEmpty)
        ).toHaveCount(0);
        await expect(panel.getByText(/quote-fixture/)).toHaveCount(0);
        await expect(panel.getByText(quoteAmount, { exact: true })).toHaveCount(
          0
        );
        await expect(panel.locator('script,form,button,a')).toHaveCount(0);
        expect(quoteReadRequests).toEqual([
          quoteReadExpected,
          quoteReadExpected,
          quoteReadExpected,
        ]);
        expect(await response?.text()).not.toContain('synthetic-server-key');
        expect(unexpected).toEqual([]);
      } finally {
        resetQuoteReadFixture();
      }
    });
  }
}

const quoteWriteForm = {
  action: 'mint',
  leadId: fixtureLead.id,
  expectedVersion: '0',
};
const quoteWriteExpected = {
  p_actor_id: id,
  p_project_id: id,
  p_expected_lead_id: fixtureLead.id,
  p_expected_version: 0,
};
function resetQuoteWriteFixture() {
  quoteWriteCalls = [];
  quoteWriteMode = 'valid';
}

test('quote draft writer requires opt-in and verified same-origin admin', async ({
  request,
}) => {
  const path = base + '/admin/projects/' + id + '/quote-draft-write';
  resetQuoteWriteFixture();
  try {
    expect(
      (
        await request.post(path, {
          form: quoteWriteForm,
          headers: { Origin: base },
          maxRedirects: 0,
        })
      ).status()
    ).toBe(302);
    expect(
      (
        await request.post(path, {
          form: quoteWriteForm,
          headers: { Cookie: cookie('member'), Origin: base },
          maxRedirects: 0,
        })
      ).status()
    ).toBe(403);
    const offOrOn = await request.post(path, {
      form: quoteWriteForm,
      headers: { Cookie: cookie('admin'), Origin: base },
      maxRedirects: 0,
    });
    expect(offOrOn.headers()['cache-control']).toBe('no-store');
    if (!quoteWriteConfigured || !quoteReadConfigured) {
      expect(offOrOn.status()).toBe(404);
      expect(await offOrOn.json()).toEqual({ kind: 'not_found' });
      expect(quoteWriteCalls).toEqual([]);
      return;
    }
    expect(offOrOn.status()).toBe(200);
    expect(await offOrOn.json()).toEqual({ kind: 'minted', token: quoteToken });
    expect(quoteWriteCalls).toEqual([
      { path: quoteMintRpc, args: quoteWriteExpected },
    ]);
    const denied = await request.post(path, {
      form: quoteWriteForm,
      headers: { Cookie: cookie('admin'), Origin: 'https://invalid.example' },
      maxRedirects: 0,
    });
    expect(denied.status()).toBe(403);
    expect(quoteWriteCalls).toHaveLength(1);
  } finally {
    resetQuoteWriteFixture();
  }
});

if (quoteWriteConfigured && quoteReadConfigured) {
  test('quote draft writer requires opt-in: server token and exact immutable submission', async ({
    request,
  }) => {
    const path = base + '/admin/projects/' + id + '/quote-draft-write';
    const headers = { Cookie: cookie('admin'), Origin: base };
    resetQuoteWriteFixture();
    try {
      const minted = await request.post(path, {
        form: quoteWriteForm,
        headers,
      });
      expect(await minted.json()).toEqual({
        kind: 'minted',
        token: quoteToken,
      });
      const scope = '  Synthetic + <script>scope</script>  ';
      const saved = await request.post(path, {
        form: {
          action: 'save',
          leadId: fixtureLead.id,
          expectedVersion: '0',
          token: quoteToken,
          totalMinor: '999999999999',
          scope,
        },
        headers,
      });
      expect(saved.status()).toBe(200);
      expect(saved.headers()['cache-control']).toBe('no-store');
      expect(saved.headers()['x-robots-tag']).toBe('noindex, nofollow');
      expect(saved.headers()['referrer-policy']).toBe('no-referrer');
      expect(await saved.json()).toEqual({ kind: 'saved', version: 1 });
      expect(quoteWriteCalls).toEqual([
        { path: quoteMintRpc, args: quoteWriteExpected },
        {
          path: quoteSaveRpc,
          args: {
            ...quoteWriteExpected,
            p_token: quoteToken,
            p_total_minor: '999999999999',
            p_scope: scope,
          },
        },
      ]);
    } finally {
      resetQuoteWriteFixture();
    }
  });
  for (const [label, body] of [
    [
      'caller actor',
      new URLSearchParams({ ...quoteWriteForm, actor: id }).toString(),
    ],
    [
      'duplicate version',
      new URLSearchParams(quoteWriteForm).toString() + '&expectedVersion=1',
    ],
    [
      'caller token on mint',
      new URLSearchParams({ ...quoteWriteForm, token: quoteToken }).toString(),
    ],
    [
      'invalid amount',
      new URLSearchParams({
        action: 'save',
        leadId: fixtureLead.id,
        expectedVersion: '0',
        token: quoteToken,
        totalMinor: '1.1',
        scope: 'Fixture',
      }).toString(),
    ],
    [
      'malformed escape',
      new URLSearchParams({
        action: 'save',
        leadId: fixtureLead.id,
        expectedVersion: '0',
        token: quoteToken,
        totalMinor: '1',
      }).toString() + '&scope=%FF',
    ],
    ['oversized body', 'x'.repeat(65000)],
  ] as const) {
    test(`quote draft writer requires opt-in: rejects ${label} before RPC`, async ({
      request,
    }) => {
      const path = base + '/admin/projects/' + id + '/quote-draft-write';
      resetQuoteWriteFixture();
      try {
        const denied = await request.post(path, {
          data: body,
          headers: {
            Cookie: cookie('admin'),
            Origin: base,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
        });
        expect(denied.status()).toBe(400);
        expect(await denied.json()).toEqual({ kind: 'invalid' });
        expect(quoteWriteCalls).toEqual([]);
      } finally {
        resetQuoteWriteFixture();
      }
    });
  }
  for (const [mode, expected] of [
    ['held', 409],
    ['failure', 503],
    ['malformed', 503],
  ] as const) {
    test(`quote draft writer requires opt-in: ${mode} fails closed`, async ({
      request,
    }) => {
      const path = base + '/admin/projects/' + id + '/quote-draft-write';
      resetQuoteWriteFixture();
      quoteWriteMode = mode;
      try {
        const denied = await request.post(path, {
          form: quoteWriteForm,
          headers: { Cookie: cookie('admin'), Origin: base },
        });
        expect(denied.status()).toBe(expected);
        expect(await denied.json()).toEqual({
          kind: mode === 'held' ? 'held' : 'unavailable',
        });
        expect(quoteWriteCalls).toEqual([
          { path: quoteMintRpc, args: quoteWriteExpected },
        ]);
      } finally {
        resetQuoteWriteFixture();
      }
    });
  }
}

test('client composer previews safe text without sending or storing', async ({
  context,
  page,
}) => {
  await context.addCookies([
    { name: 'sb-access-token', value: 'synthetic-admin', url: base },
  ]);
  if (test.info().project.name.includes('mobile'))
    await page.setViewportSize({ width: 390, height: 844 });
  const writes: string[] = [];
  page.on('request', (req) => {
    if (!['GET', 'HEAD'].includes(req.method())) writes.push(req.url());
  });
  await page.goto(base + '/admin/projects/' + id);
  const composer = page.getByRole('region', { name: 'Draft a client message' });
  const subject = composer.getByLabel('Message subject');
  const body = composer.getByLabel('Message body');
  const picker = composer.getByLabel('Message template');
  const apply = composer.getByRole('button', {
    name: 'Use template (replaces draft)',
  });
  const preview = composer.getByRole('button', { name: 'Preview message' });
  await expect(picker.locator('option')).toHaveCount(6);
  await expect(preview).toBeDisabled();
  await picker.selectOption('acknowledgment');
  await apply.click();
  await expect(subject).toHaveValue('We received your project inquiry');
  await preview.click();
  await expect(composer.getByRole('status')).toContainText(
    'Thank you for telling us about your project.'
  );
  await picker.selectOption('delivery_notification');
  await expect(subject).toHaveValue('We received your project inquiry');
  await picker.selectOption('');
  await expect(apply).toBeDisabled();
  await subject.fill('Synthetic follow-up');
  await body.fill('<b>Plain text only</b>');
  await expect(composer.getByRole('status')).toBeHidden();
  await preview.click();
  await expect(composer.getByRole('status')).toContainText(
    '<b>Plain text only</b>'
  );
  await expect(composer.getByRole('status').locator('b')).toHaveCount(0);
  await expect(composer.getByRole('button', { name: /send/i })).toHaveCount(0);
  expect(writes).toEqual([]);
  await page.reload();
  await expect(subject).toHaveValue('');
});
test('missing project does not query history, and unavailable history is not reported as empty', async ({
  request,
}) => {
  const headers = { Cookie: cookie('admin') };
  const before = calls.length;
  const missing = await request.get(
    base + '/admin/projects/' + fixtureLead.id,
    { headers }
  );
  expect(missing.status()).toBe(404);
  expect(calls.slice(before)).not.toContain('/rest/v1/project_messages');
  expect(calls.slice(before)).not.toContain(transportPath);
  const error = await request.get(base + '/admin/projects/' + historyErrorId, {
    headers,
  });
  expect(error.status()).toBe(200);
  expect(await error.text()).toContain(
    'Communication history could not be loaded'
  );
  expect(await error.text()).not.toContain('No messages recorded');
});

test('admin creates a project from its inquiry and repeated requests open the same project', async ({
  context,
  page,
  request,
}, testInfo) => {
  if (testInfo.project.name.includes('mobile'))
    await page.setViewportSize({ width: 390, height: 844 });
  const inquiry = base + '/admin/leads/' + fixtureLead.id;
  const endpoint = inquiry + '/project';
  const previousPosts = projectPosts;
  for (const [headers, expected] of [
    [{ Origin: base }, 302],
    [{ Origin: base, Cookie: cookie('member') }, 403],
    [{ Origin: 'https://other.example.test', Cookie: cookie('admin') }, 403],
    [{ Cookie: cookie('admin') }, 403],
  ] as const) {
    const response = await request.post(endpoint, { headers, maxRedirects: 0 });
    expect(response.status()).toBe(expected);
  }
  expect(projectPosts).toBe(previousPosts);

  await context.addCookies([
    { name: 'sb-access-token', value: 'synthetic-admin', url: base },
  ]);
  await page.goto(inquiry);
  await page.getByRole('button', { name: 'Create or open project' }).click();
  await expect(page).toHaveURL(base + '/admin/projects/' + id);
  await expect(
    page.getByRole('heading', { name: fixtureLead.project_title })
  ).toBeVisible();

  const same = await request.post(endpoint, {
    headers: { Origin: base, Cookie: cookie('admin') },
    maxRedirects: 0,
  });
  expect(same.status()).toBe(303);
  expect(same.headers().location).toBe('/admin/projects/' + id);
  expect(same.headers()['cache-control']).toBe('no-store');
  const board = await page.goto(base + '/admin/projects');
  expect(board?.headers()['cache-control']).toBe('no-store');
  expect(board?.headers()['x-robots-tag']).toBe('noindex');
  const projectLink = page.getByRole('link', {
    name: fixtureLead.project_title,
  });
  await expect(projectLink).toBeVisible();
  await expect(projectLink).toHaveAttribute('href', '/admin/projects/' + id);
  const mobile = testInfo.project.name.includes('mobile');
  if (mobile) {
    await expect(page.getByRole('table')).toHaveCount(0);
    await expect(
      page.getByRole('heading', { name: fixtureLead.project_title, level: 2 })
    ).toBeVisible();
  } else {
    await expect(page.getByRole('table')).toBeVisible();
    await expect(
      page.getByRole('row', { name: new RegExp(fixtureLead.project_title) })
    ).toBeVisible();
  }
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(await board?.text()).not.toContain(fixtureLead.email);
  const beforeDeniedApi = calls.length;
  const denied = await request.get(base + '/api/admin/projects', {
    headers: { Cookie: cookie('member') },
  });
  expect(denied.status()).toBe(403);
  expect(denied.headers()['cache-control']).toBe('no-store');
  expect(denied.headers()['x-robots-tag']).toBe('noindex');
  expect(calls.slice(beforeDeniedApi)).not.toContain('/rest/v1/projects');
  await projectLink.click();
  await expect(page).toHaveURL(base + '/admin/projects/' + id);
  const absent = await request.post(
    base + '/admin/leads/' + historyErrorId + '/project',
    {
      headers: { Origin: base, Cookie: cookie('admin') },
      maxRedirects: 0,
    }
  );
  expect(absent.status()).toBe(404);
});

test('a newly created project association is subsequently readable without another POST', async ({
  request,
}) => {
  const priorLinked = linked;
  const priorPosts = projectPosts;
  linked = false;
  try {
    const inquiry = base + '/admin/leads/' + fixtureLead.id;
    const headers = { Cookie: cookie('admin') };
    const before = await request.get(inquiry, { headers });
    expect(before.status()).toBe(200);
    expect(await before.text()).toContain('Create or open project');
    const create = await request.post(inquiry + '/project', {
      headers: { ...headers, Origin: base },
      maxRedirects: 0,
    });
    expect(create.status()).toBe(303);
    expect(create.headers().location).toBe('/admin/projects/' + id);
    expect(projectPosts).toBe(priorPosts + 1);
    const after = await request.get(inquiry, { headers });
    expect(after.status()).toBe(200);
    const html = await after.text();
    expect(html).toContain('Open linked project');
    expect(html).toContain('/admin/projects/' + id);
    expect(html).not.toContain('Create or open project');
    expect(projectPosts).toBe(priorPosts + 1);
  } finally {
    linked = priorLinked;
  }
});

test('disallowed status updates return 400 without changing the project or audit history', async ({
  request,
}) => {
  statusFixture = { status: 'new', revision: 0 };
  statusEvents.length = 0;
  const before = statusCalls;
  const path = base + '/admin/projects/' + id + '/status';
  try {
    for (const form of [
      { from: 'new', to: 'completed', revision: '0' },
      { from: 'new', to: 'new', revision: '0' },
      { from: 'new', to: 'draft', revision: '0' },
      { from: 'new', to: 'reviewed', revision: '-1' },
    ]) {
      const response = await request.post(path, {
        headers: { Cookie: cookie('admin'), Origin: base },
        form,
        maxRedirects: 0,
      });
      expect(response.status()).toBe(400);
      expect(response.headers()['cache-control']).toBe('no-store');
      expect(response.headers().location).toBeUndefined();
      expect(await response.text()).toBe('This status change is not allowed.');
    }
    expect(statusCalls).toBe(before);
    expect(statusFixture).toEqual({ status: 'new', revision: 0 });
    expect(statusEvents).toEqual([]);
  } finally {
    statusFixture = null;
    statusEvents.length = 0;
  }
});

test('verified admin saves a project status and can see the audit event', async ({
  context,
  page,
  request,
}) => {
  statusFixture = { status: 'new', revision: 0 };
  statusEvents.length = 0;
  const path = base + '/admin/projects/' + id;
  const before = statusCalls;
  const denied = await request.post(path + '/status', {
    headers: { Cookie: cookie('member'), Origin: base },
    form: { from: 'new', to: 'reviewed', revision: '0' },
    maxRedirects: 0,
  });
  expect(denied.status()).toBe(403);
  const external = await request.post(path + '/status', {
    headers: { Cookie: cookie('admin'), Origin: 'https://other.example.test' },
    form: { from: 'new', to: 'reviewed', revision: '0' },
    maxRedirects: 0,
  });
  expect(external.status()).toBe(403);
  expect(statusCalls).toBe(before);
  await context.addCookies([
    { name: 'sb-access-token', value: 'synthetic-admin', url: base },
  ]);
  await page.goto(path);
  const status = page.getByLabel('New status');
  await status.selectOption('reviewed');
  await page.getByRole('button', { name: 'Save status' }).click();
  await expect(page.getByRole('status')).toHaveText('Project status saved.');
  await expect(page.getByText('New → Reviewed')).toBeVisible();
  expect(statusCalls).toBe(before + 1);
  expect(statusFixture).toEqual({ status: 'reviewed', revision: 1 });
  expect(statusEvents).toEqual([
    {
      revision: 1,
      from_status: 'new',
      to_status: 'reviewed',
      admin_user_id: id,
      changed_at: '2026-12-19T13:00:00Z',
      reason: null,
      archive_override: false,
    },
  ]);
  const stale = await request.post(path + '/status', {
    headers: { Cookie: cookie('admin'), Origin: base },
    form: { from: 'new', to: 'reviewed', revision: '0' },
    maxRedirects: 0,
  });
  expect(stale.status()).toBe(303);
  expect(stale.headers().location).toBe(
    '/admin/projects/' + id + '?statusChange=stale'
  );
  expect(statusFixture).toEqual({ status: 'reviewed', revision: 1 });
  expect(statusEvents).toHaveLength(1);
  statusFixture = null;
  statusEvents.length = 0;
});

test('project tracking form saves only internal fields and rejects stale or unauthorized writes', async ({
  page,
  context,
  request,
}, testInfo) => {
  trackingFixture = {
    tracking_revision: 0,
    admin_notes: null,
    lead_score: 0,
    next_action: null,
    follow_up_date: null,
    assigned_admin_id: null,
    project_value_estimate: null,
  };
  const path = base + '/admin/projects/' + id;
  const form = {
    revision: '0',
    adminNotes: 'internal',
    leadScore: '42',
    nextAction: 'Call later',
    followUpDate: '2027-01-03',
    assignedAdminId: id,
    projectValueEstimate: '1200.15',
  };
  const before = calls.length;
  try {
    for (const headers of [
      { Cookie: cookie('member'), Origin: base },
      { Cookie: cookie('admin'), Origin: 'https://other.example.test' },
    ]) {
      expect(
        (
          await request.post(path + '/tracking', {
            headers,
            form,
            maxRedirects: 0,
          })
        ).status()
      ).toBe(403);
    }
    expect(calls.slice(before)).not.toContain(trackingRpc);
    const invalid = await request.post(path + '/tracking', {
      headers: { Cookie: cookie('admin'), Origin: base },
      form: { ...form, status: 'completed' },
      maxRedirects: 0,
    });
    expect(invalid.status()).toBe(303);
    expect(invalid.headers().location).toContain('trackingChange=invalid');
    expect(calls.slice(before)).not.toContain(trackingRpc);
    await context.addCookies([
      { name: 'sb-access-token', value: 'synthetic-admin', url: base },
    ]);
    if (testInfo.project.name.includes('mobile'))
      await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(path);
    const editor = page.getByRole('region', { name: 'Edit project tracking' });
    await expect(editor).toBeVisible();
    await editor.getByLabel('Internal notes').fill(form.adminNotes);
    await editor.getByLabel('Lead score (0–100)').fill(form.leadScore);
    await editor.getByLabel('Next action').fill(form.nextAction);
    await editor.getByLabel('Follow-up date').fill(form.followUpDate);
    await editor.getByLabel('Assigned admin ID').fill(form.assignedAdminId);
    await editor
      .getByLabel('Estimated value (EUR)')
      .fill(form.projectValueEstimate);
    await editor.getByRole('button', { name: 'Save tracking' }).click();
    await expect(editor.getByRole('status')).toHaveText(
      'Project tracking saved.'
    );
    await expect(editor.getByLabel('Next action')).toHaveValue(form.nextAction);
    expect(trackingFixture).toEqual({
      tracking_revision: 1,
      admin_notes: 'internal',
      lead_score: 42,
      next_action: 'Call later',
      follow_up_date: '2027-01-03',
      assigned_admin_id: id,
      project_value_estimate: 1200.15,
    });
    const stale = await request.post(path + '/tracking', {
      headers: { Cookie: cookie('admin'), Origin: base },
      form: { ...form, adminNotes: 'overwritten' },
      maxRedirects: 0,
    });
    expect(stale.headers().location).toContain('trackingChange=stale');
    expect(trackingFixture.admin_notes).toBe('internal');
    expect(calls.slice(before)).not.toContain(
      '/rest/v1/rpc/change_project_status'
    );
    expect(calls.slice(before)).not.toContain(customerClaimRpc);
  } finally {
    trackingFixture = null;
  }
});

test('project tracking remains read-only when the migration is unavailable', async ({
  page,
  context,
}) => {
  await context.addCookies([
    { name: 'sb-access-token', value: 'synthetic-admin', url: base },
  ]);
  await page.goto(base + '/admin/projects/' + id);
  await expect(
    page.getByRole('heading', { name: 'Project tracking', exact: true })
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save tracking' })).toHaveCount(
    0
  );
});

test('only same-origin admins can save an unsent draft; matching replays reuse the ID', async ({
  request,
}) => {
  const addr = base + '/admin/projects/' + id + '/messages';
  const intent = '4775d940-d417-45cc-8a45-495e5c52cb64';
  const form = {
    id: intent,
    type: 'custom',
    subject: 'Test subject',
    body: 'Exact synthetic body',
  };
  const headers = { origin: base, cookie: cookie('admin') };
  const count = drafts.size;
  const external = await request.post(addr, {
    headers: { ...headers, origin: 'https://other.example.test' },
    form,
  });
  expect(external.status()).toBe(403);
  const viewer = await request.post(addr, {
    headers: { ...headers, cookie: cookie('member') },
    form,
  });
  expect(viewer.status()).toBe(403);
  const recipient = await request.post(addr, {
    headers,
    form: { ...form, email: 'wrong@example.test' },
  });
  expect(recipient.status()).toBe(400);
  const unsupported = await request.post(addr, {
    headers,
    form: { ...form, type: 'other' },
  });
  expect(unsupported.status()).toBe(400);
  expect(drafts.size).toBe(count);
  const results = await Promise.all([
    request.post(addr, { headers, form }),
    request.post(addr, { headers, form }),
  ]);
  for (const result of results) {
    expect(result.status()).toBe(200);
    expect(await result.json()).toEqual({ kind: 'saved', id: intent });
    expect(result.headers()['cache-control']).toBe('no-store');
  }
  expect(drafts.size).toBe(count + 1);
  const conflict = await request.post(addr, {
    headers,
    form: { ...form, body: 'Changed' },
  });
  expect(conflict.status()).toBe(409);
  expect(drafts.size).toBe(count + 1);
});

test('draft save retries a lost reply using the same intent and appears once in history', async ({
  context,
  page,
}) => {
  await context.addCookies([
    { name: 'sb-access-token', value: 'synthetic-admin', url: base },
  ]);
  if (test.info().project.name.includes('mobile'))
    await page.setViewportSize({ width: 390, height: 844 });
  const seen: string[] = [];
  await page.route('**/admin/projects/**/messages', async (route) => {
    const body = route.request().postData() ?? '';
    seen.push(new URLSearchParams(body).get('id') ?? '');
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    if (seen.length === 1) return route.abort();
    await route.fulfill({ response });
  });
  await page.goto(base + '/admin/projects/' + id);
  const composer = page.getByRole('region', { name: 'Draft a client message' });
  await expect(
    composer.getByRole('button', { name: 'Save draft' })
  ).toBeDisabled();
  await composer.getByLabel('Message subject').fill('Only one saved draft');
  await composer.getByLabel('Message body').fill('This remains unsent.');
  await composer.getByRole('button', { name: 'Preview message' }).click();
  await composer.getByRole('button', { name: 'Save draft' }).click();
  await expect(
    composer.getByText('Could not confirm the save.', { exact: false })
  ).toBeVisible();
  await expect(composer.getByLabel('Message body')).toBeDisabled();
  await composer.getByRole('button', { name: 'Retry save' }).click();
  await expect(
    composer.getByText('Draft saved. No email was sent.')
  ).toBeVisible();
  expect(seen).toHaveLength(2);
  expect(seen[0]).toMatch(/^[a-f0-9-]{36}$/);
  expect(seen[1]).toBe(seen[0]);
  await composer.getByRole('link', { name: 'View saved drafts' }).click();
  const history = page.locator('#communication-history');
  await expect(
    history.getByText('Only one saved draft', { exact: true })
  ).toHaveCount(1);
  await expect(
    history.getByText('Not sent by email', { exact: false }).first()
  ).toBeVisible();
});

test('project history distinguishes transport states without claiming delivery', async ({
  context,
  page,
}) => {
  test.setTimeout(90_000);
  await context.addCookies([
    { name: 'sb-access-token', value: 'synthetic-admin', url: base },
  ]);
  if (test.info().project.name.includes('mobile'))
    await page.setViewportSize({ width: 390, height: 844 });
  const url = base + '/admin/projects/' + id;
  const labels = [
    ['claimed', 'Send started; outcome not confirmed'],
    ['rejected', 'Send rejected'],
    ['unknown', 'Sending outcome unknown'],
    ['unavailable', 'Email status unavailable'],
    ['invalid', 'Email status unavailable'],
    [null, 'Not sent by email'],
  ] as const;
  const before = calls.length;
  try {
    transportFixture = 'accepted';
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    const entry = page.locator('#communication-history li').filter({
      has: page.getByText('Existing message', { exact: true }),
    });
    await expect(entry).toContainText(
      'Accepted by Resend; delivery not confirmed'
    );
    await expect(entry).toContainText('Saved in test fixture');
    await expect(entry).not.toContainText('Not sent by email');
    await expect(
      entry.getByRole('button', { name: 'Send test email' })
    ).toHaveCount(0);

    for (const [state, label] of labels) {
      transportFixture = state;
      const response = await context.request.get(url);
      expect(response.status()).toBe(200);
      const html = await response.text();
      expect(html).toContain(label);
      expect(html).toContain('Saved in test fixture');
      if (['rejected', 'unavailable', 'invalid'].includes(state ?? ''))
        expect(html).not.toContain('Confirm one test email');
    }
  } finally {
    transportFixture = null;
  }
  expect(
    calls.slice(before).filter((call) => call === transportPath)
  ).toHaveLength(labels.length + 1);
  expect(calls.slice(before)).not.toContain(
    '/rest/v1/rpc/claim_project_message_delivery'
  );
});

test('verified delivery webhook feeds only the scoped admin history', async ({
  context,
  page,
}) => {
  test.skip(
    !receiptsEnabled,
    'Receipts must be enabled in the synthetic server'
  );
  test.setTimeout(90_000);
  await context.addCookies([
    { name: 'sb-access-token', value: 'synthetic-admin', url: base },
  ]);
  if (test.info().project.name.includes('mobile'))
    await page.setViewportSize({ width: 390, height: 844 });
  const url = base + '/admin/projects/' + id;
  const before = calls.length;
  const webhook = new Webhook(receiptSecret);
  const postReceipt = async (
    eventId: string,
    recipient = fixtureLead.email,
    state = 'delivered',
    from: unknown = 'Event Nexus <sender@example.test>',
    provider = receiptProvider,
    recipients = [recipient]
  ) => {
    const data = JSON.stringify({
      type: 'email.' + state,
      created_at: '2026-12-21T16:00:00.123456Z',
      data: {
        email_id: provider,
        from,
        to: recipients,
        subject: 'Must not be forwarded',
      },
    });
    const date = new Date();
    return context.request.post(base + '/api/webhooks/resend', {
      data,
      headers: {
        'content-type': 'application/json',
        'webhook-id': eventId,
        'webhook-timestamp': String(Math.floor(date.getTime() / 1000)),
        'webhook-signature': webhook.sign(eventId, date, data),
      },
    });
  };
  try {
    expect((await postReceipt('receipt-match')).status()).toBe(503);
    expect(receiptFixture).toBeNull();

    transportFixture = 'accepted';
    receiptRpcUnavailable = true;
    expect((await postReceipt('receipt-match')).status()).toBe(500);
    receiptRpcUnavailable = false;
    expect(
      (await postReceipt('receipt-other', 'other@example.test')).status()
    ).toBe(200);
    expect(receiptFixture).toBeNull();
    expect((await postReceipt('receipt-match')).status()).toBe(200);
    const duplicate = await postReceipt('receipt-match');
    expect(await duplicate.json()).toEqual({ ok: true, duplicate: true });
    const beforeUnrelated = calls.length;
    expect(
      (await postReceipt('unsupported', fixtureLead.email, 'opened')).status()
    ).toBe(200);
    expect(
      (
        await postReceipt(
          'other-sender',
          fixtureLead.email,
          'delivered',
          'Other <sender@other.test>'
        )
      ).status()
    ).toBe(200);
    expect(
      (
        await postReceipt(
          'missing-sender',
          fixtureLead.email,
          'delivered',
          null
        )
      ).status()
    ).toBe(200);
    expect(
      (
        await postReceipt(
          'multiple-recipients',
          fixtureLead.email,
          'delivered',
          'sender@example.test',
          receiptProvider,
          [fixtureLead.email, 'other@example.test']
        )
      ).status()
    ).toBe(200);
    expect(
      (
        await postReceipt(
          'invalid-id',
          fixtureLead.email,
          'delivered',
          'sender@example.test',
          'invalid'
        )
      ).status()
    ).toBe(200);
    const signRaw = (raw: string, valid = true) => {
      const date = new Date();
      return {
        'content-type': 'application/json',
        'webhook-id': 'raw-fixture',
        'webhook-timestamp': String(Math.floor(date.getTime() / 1000)),
        'webhook-signature': valid
          ? webhook.sign('raw-fixture', date, raw)
          : 'invalid',
      };
    };
    for (const [raw, valid, status] of [
      ['{"broken":', true, 400],
      ['{"broken":', false, 401],
      [
        JSON.stringify({
          type: 'email.delivered',
          data: { from: 'sender@example.test' },
        }),
        false,
        401,
      ],
      [JSON.stringify({ padding: 'x'.repeat(64 * 1024) }), true, 413],
      ['null', true, 200],
    ] as const) {
      expect(
        (
          await context.request.post(base + '/api/webhooks/resend', {
            data: Buffer.from(raw),
            headers: signRaw(raw, valid),
          })
        ).status()
      ).toBe(status);
    }
    expect(calls.slice(beforeUnrelated)).toEqual([]);
    expect(
      (
        await postReceipt(
          'unknown-provider',
          fixtureLead.email,
          'delivered',
          'sender@example.test',
          '00000000-0000-4000-8000-000000000001'
        )
      ).status()
    ).toBe(200);

    await page.goto(url, { waitUntil: 'domcontentloaded' });
    const entry = page.locator('#communication-history li').filter({
      has: page.getByText('Existing message', { exact: true }),
    });
    await expect(entry).toContainText(
      'Accepted by the recipient’s mail server'
    );
    await expect(entry).not.toContainText('delivery not confirmed');
    await expect(
      entry.getByRole('button', { name: 'Send test email' })
    ).toHaveCount(0);
    expect(await page.content()).not.toContain(receiptProvider);
    expect(await page.content()).not.toContain('Must not be forwarded');

    for (const [state, label] of [
      ['bounced', 'Delivery bounced'],
      ['failed', 'Delivery failed'],
      ['suppressed', 'Suppressed by Resend; not delivered'],
      ['complained', 'Recipient reported this email as spam'],
      ['unavailable', 'Accepted by Resend; delivery not confirmed'],
      ['unrelated', 'Accepted by Resend; delivery not confirmed'],
    ]) {
      receiptFixture = state;
      const response = await context.request.get(url);
      expect(response.status()).toBe(200);
      expect(await response.text()).toContain(label);
    }
    const beforeMember = calls.length;
    expect(
      (
        await context.request.get(url, {
          headers: { Cookie: cookie('member') },
        })
      ).status()
    ).toBe(403);
    expect(calls.slice(beforeMember)).not.toContain(receiptPath);
    expect(
      calls.slice(before).filter((call) => call === receiptRpc)
    ).toHaveLength(6);
    expect(
      calls.slice(before).filter((call) => call === '/rest/v1/webhook_events')
    ).toHaveLength(0);
    expect(calls.slice(before)).not.toContain(
      '/rest/v1/rpc/claim_project_message_delivery'
    );
  } finally {
    transportFixture = null;
    receiptFixture = null;
    receiptRpcUnavailable = false;
    receiptEvents.clear();
  }
});

test('disabled receipt projection preserves provider acceptance', async ({
  context,
}) => {
  test.skip(
    receiptsEnabled,
    'Receipts must be disabled in the synthetic server'
  );
  await context.addCookies([
    { name: 'sb-access-token', value: 'synthetic-admin', url: base },
  ]);
  const before = calls.length;
  try {
    transportFixture = 'accepted';
    receiptFixture = 'delivered';
    const response = await context.request.get(base + '/admin/projects/' + id);
    expect(response.status()).toBe(200);
    const html = await response.text();
    expect(html).toContain('Accepted by Resend; delivery not confirmed');
    expect(html).not.toContain('Accepted by the recipient’s mail server');
    const data = JSON.stringify({
      type: 'email.delivered',
      created_at: '2026-12-21T16:00:00.123456Z',
      data: { email_id: receiptProvider, to: [fixtureLead.email] },
    });
    const date = new Date();
    const eventId = 'receipt-gate-disabled';
    const webhookResponse = await context.request.post(
      base + '/api/webhooks/resend',
      {
        data,
        headers: {
          'content-type': 'application/json',
          'webhook-id': eventId,
          'webhook-timestamp': String(Math.floor(date.getTime() / 1000)),
          'webhook-signature': new Webhook(receiptSecret).sign(
            eventId,
            date,
            data
          ),
        },
      }
    );
    expect(webhookResponse.status()).toBe(200);
    expect(calls.slice(before)).toContain('/rest/v1/webhook_events');
    expect(calls.slice(before)).not.toContain(receiptRpc);
    expect(calls.slice(before)).not.toContain(receiptPath);
  } finally {
    transportFixture = null;
    receiptFixture = null;
  }
});

test('test-send route is unavailable by default even for a verified admin', async ({
  request,
}) => {
  const url =
    base +
    '/admin/projects/' +
    id +
    '/messages/4775d940-d417-45cc-8a45-495e5c52cb64/test-send';
  const denial = await request.post(url, {
    headers: {
      cookie: cookie('admin'),
      origin: 'https://other.example.test',
      'x-eventnexus-confirm': 'send-test-draft',
    },
  });
  expect(denial.status()).toBe(403);
  test.skip(testUiConfigured, 'This assertion needs the disabled server');
  const page = await request.get(base + '/admin/projects/' + id, {
    headers: { Cookie: cookie('admin') },
  });
  expect(await page.text()).not.toContain('Confirm one test email');
  const off = await request.post(url, {
    headers: {
      cookie: cookie('admin'),
      origin: base,
      'x-eventnexus-confirm': 'send-test-draft',
    },
  });
  expect(off.status()).toBe(404);
  expect(await off.json()).toEqual({ kind: 'unavailable' });
  expect(off.headers()['cache-control']).toBe('no-store');
});

test('configured smoke button submits only its exact draft after review', async ({
  page,
}) => {
  test.skip(!testUiConfigured, 'Run with EVENTNEXUS_TEST_SMOKE_UI=1');
  await page
    .context()
    .addCookies([
      { name: 'sb-access-token', value: 'synthetic-admin', url: base },
    ]);
  const url =
    base + '/admin/projects/' + id + '/messages/' + smokeId + '/test-send';
  let hits = 0;
  await page.route(url, async (route) => {
    hits++;
    expect(route.request().method()).toBe('POST');
    expect(route.request().postData()).toBeNull();
    expect(route.request().headers()['x-eventnexus-confirm']).toBe(
      'send-test-draft'
    );
    await route.fulfill({ json: { kind: 'accepted' } });
  });
  await page.goto(base + '/admin/projects/' + id);
  const c = page.locator('eventnexus-mail-test');
  await expect(c).toHaveCount(1);
  const button = c.getByRole('button', { name: 'Send test email' });
  await expect(button).toBeDisabled();
  expect(hits).toBe(0);
  await c.getByRole('checkbox').check();
  await button.click();
  await expect(c.getByRole('status')).toContainText(
    'Check the inbox to confirm delivery.'
  );
  await expect(button).toBeDisabled();
  expect(hits).toBe(1);
});

test('configured route passes the empty POST to storage but refuses request bytes', async ({
  request,
}) => {
  test.skip(!testUiConfigured, 'Run with EVENTNEXUS_TEST_SMOKE_UI=1');
  const url =
    base + '/admin/projects/' + id + '/messages/' + smokeId + '/test-send';
  const headers = {
    cookie: cookie('admin'),
    origin: base,
    'x-eventnexus-confirm': 'send-test-draft',
  };
  const path = '/rest/v1/rpc/claim_project_message_delivery';
  const prior = calls.length;
  const rejected = await request.post(url, { headers, data: '{}' });
  expect(rejected.status()).toBe(400);
  expect(await rejected.json()).toEqual({ kind: 'confirmation_required' });
  expect(calls.slice(prior)).not.toContain(path);
  const passed = await request.post(url, { headers });
  expect(passed.status()).toBe(503);
  expect(await passed.json()).toEqual({ kind: 'unavailable' });
  expect(calls.slice(prior).filter((call) => call === path)).toHaveLength(1);
});

test('dashboard navigation shows recent work and preserves the filtered board', async ({
  context,
  page,
  request,
}, testInfo) => {
  dashboardFixture = 'ready';
  if (testInfo.project.name.includes('mobile'))
    await page.setViewportSize({ width: 390, height: 844 });
  await context.addCookies([
    { name: 'sb-access-token', value: 'synthetic-admin', url: base },
  ]);
  try {
    const response = await page.goto(base + '/admin');
    expect(response?.headers()['cache-control']).toBe('no-store');
    expect(response?.headers()['x-robots-tag']).toBe('noindex');
    expect(await response?.text()).not.toContain(fixtureLead.email);
    await expect(page.getByRole('heading', { name: 'Töölaud' })).toBeVisible();
    const nav = page.getByRole('navigation', { name: 'Admini menüü' });
    await expect(nav.getByRole('link')).toHaveText([
      'Projektide haldus',
      'Päringud',
      'Kirjad',
    ]);
    await expect(
      page
        .getByRole('region', { name: 'Värsked päringud' })
        .getByRole('link', { name: fixtureLead.project_title })
    ).toHaveAttribute('href', '/admin/leads/' + fixtureLead.id);
    await expect(
      page
        .getByRole('region', { name: 'Viimati uuendatud projektid' })
        .getByRole('link', { name: fixtureLead.project_title })
    ).toHaveAttribute('href', '/admin/projects/' + id);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(page.viewportSize()!.width);
    await nav.getByRole('link', { name: 'Projektide haldus' }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(base + '/admin/projects');
    await expect(
      nav.getByRole('link', { name: 'Projektide haldus' })
    ).toHaveAttribute('aria-current', 'page');
    await page
      .getByLabel('Status', { exact: true })
      .selectOption('in_progress');
    await page.getByRole('button', { name: 'Apply filters' }).click();
    await expect(page).toHaveURL(/\/admin\/projects\?status=in_progress/);
    await nav.getByRole('link', { name: 'Päringud' }).click();
    await expect(
      page.getByRole('heading', { name: 'Project inquiries' })
    ).toBeVisible();
    const legacy = await request.get(base + '/admin?status=new', {
      headers: { Cookie: cookie('admin') },
      maxRedirects: 0,
    });
    expect(legacy.status()).toBe(302);
    expect(legacy.headers().location).toBe('/admin/projects?status=new');
  } finally {
    dashboardFixture = null;
  }
});

test('dashboard distinguishes a source outage from an empty list', async ({
  context,
  page,
}) => {
  dashboardFixture = 'inbox-down';
  await context.addCookies([
    { name: 'sb-access-token', value: 'synthetic-admin', url: base },
  ]);
  try {
    await page.goto(base + '/admin');
    await expect(
      page.getByRole('region', { name: 'Värsked päringud' }).getByRole('status')
    ).toHaveText('Andmed pole praegu kättesaadavad.');
    await expect(
      page
        .getByRole('region', { name: 'Viimati uuendatud projektid' })
        .getByRole('link', { name: fixtureLead.project_title })
    ).toBeVisible();
  } finally {
    dashboardFixture = null;
  }
});

test('follow-up calendar uses Tallinn civil dates, leap days and DST', () => {
  const cases = [
    ['2026-12-31T21:59:59Z', '2026-12-31', '2027-01-07'],
    ['2026-12-31T22:00:00Z', '2027-01-01', '2027-01-08'],
    ['2028-02-28T22:00:00Z', '2028-02-29', '2028-03-07'],
    ['2026-03-29T20:59:59Z', '2026-03-29', '2026-04-05'],
    ['2026-03-29T21:00:00Z', '2026-03-30', '2026-04-06'],
    ['2026-10-25T21:59:59Z', '2026-10-25', '2026-11-01'],
    ['2026-10-25T22:00:00Z', '2026-10-26', '2026-11-02'],
  ];
  for (const [instant, today, through] of cases)
    expect(followUpWindow(new Date(instant))).toEqual({ today, through });
  expect(followUpWindow(new Date(NaN))).toBeNull();
});

test('dashboard follow-up projection is bounded, prioritised, escaped and navigable', async ({
  context,
  page,
}, testInfo) => {
  dashboardFixture = 'ready';
  followUpFixture = 'ready';
  followUpRequests.length = 0;
  if (testInfo.project.name.includes('mobile'))
    await page.setViewportSize({ width: 390, height: 844 });
  await context.addCookies([
    { name: 'sb-access-token', value: 'synthetic-admin', url: base },
  ]);
  try {
    const response = await page.goto(base + '/admin');
    expect(response?.headers()['cache-control']).toBe('no-store');
    expect(response?.headers()['x-robots-tag']).toBe('noindex');
    expect(await response?.text()).not.toContain(fixtureLead.email);
    const overdue = page.getByRole('region', {
      name: 'Tähtaja ületanud järeltegevused',
    });
    const upcoming = page.getByRole('region', {
      name: 'Tänased ja lähenevad järeltegevused',
    });
    await expect(overdue.getByRole('listitem')).toHaveCount(5);
    await expect(overdue.getByRole('listitem').getByRole('link')).toHaveText([
      followUpTitle,
      'Follow-up 2',
      'Follow-up 3',
      'Follow-up 4',
      'Follow-up 5',
    ]);
    await expect(
      overdue.getByText('Synthetic next action <b>safe</b>', { exact: true })
    ).toBeVisible();
    await expect(
      overdue.getByText('Kuvatud 5 varaseimat; järeltegevusi on veel.')
    ).toBeVisible();
    await expect(
      overdue.getByRole('link', { name: followUpTitle })
    ).toHaveAttribute(
      'href',
      '/admin/projects/00000000-0000-4000-8000-000000000001'
    );
    await expect(upcoming.getByRole('listitem')).toHaveCount(2);
    await expect(upcoming.locator('time').first()).toContainText('Täna');
    const window = followUpWindow(new Date())!;
    await expect(upcoming.locator('time').first()).toHaveAttribute(
      'datetime',
      window.today
    );
    await expect(upcoming.locator('time').last()).toHaveAttribute(
      'datetime',
      window.through
    );
    expect(followUpRequests).toHaveLength(2);
    expect(followUpRequests).toEqual(
      expect.arrayContaining([
        ['lt.' + window.today],
        ['gte.' + window.today, 'lte.' + window.through],
      ])
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(page.viewportSize()!.width);
    expect(
      await page
        .locator('#follow-up-heading')
        .evaluate((node) =>
          Boolean(
            node.compareDocumentPosition(
              document.getElementById('inquiries')!
            ) & Node.DOCUMENT_POSITION_FOLLOWING
          )
        )
    ).toBe(true);
  } finally {
    dashboardFixture = null;
    followUpFixture = null;
  }
});

test('dashboard follow-ups distinguish partial failure, malformed data and genuine empty', async ({
  context,
  page,
}) => {
  dashboardFixture = 'ready';
  await context.addCookies([
    { name: 'sb-access-token', value: 'synthetic-admin', url: base },
  ]);
  try {
    for (const mode of ['overdue-down', 'malformed', 'terminal'] as const) {
      followUpFixture = mode;
      await page.goto(base + '/admin');
      const overdue = page.getByRole('region', {
        name: 'Tähtaja ületanud järeltegevused',
      });
      await expect(overdue.getByRole('status')).toHaveText(
        'Järeltegevuste andmed pole praegu kättesaadavad.'
      );
      await expect(
        page
          .getByRole('region', { name: 'Tänased ja lähenevad järeltegevused' })
          .getByRole('listitem')
      ).toHaveCount(2);
      await expect(
        page
          .getByRole('region', { name: 'Viimati uuendatud projektid' })
          .getByRole('link', { name: fixtureLead.project_title })
      ).toBeVisible();
    }
    followUpFixture = 'empty';
    await page.goto(base + '/admin');
    await expect(
      page.getByText('Tähtaja ületanud järeltegevusi pole.')
    ).toBeVisible();
    await expect(
      page.getByText(
        'Täna ega järgmise 7 päeva jooksul pole järeltegevusi planeeritud.'
      )
    ).toBeVisible();
    await expect(
      page.getByText('Järeltegevuste andmed pole praegu kättesaadavad.')
    ).toHaveCount(0);
  } finally {
    dashboardFixture = null;
    followUpFixture = null;
  }
});

test('dashboard links to full overdue follow-up board and preserves pagination at desktop and mobile', async ({
  context,
  page,
  request,
}, testInfo) => {
  dashboardFixture = 'ready';
  followUpFixture = 'ready';
  followUpBoardFixture = 'ready';
  followUpBoardRequests.length = 0;
  if (testInfo.project.name.includes('mobile'))
    await page.setViewportSize({ width: 390, height: 844 });
  await context.addCookies([
    { name: 'sb-access-token', value: 'synthetic-admin', url: base },
  ]);
  try {
    await page.goto(base + '/admin');
    await expect(
      page.getByRole('link', { name: 'Kõik läheneva tähtajaga projektid' })
    ).toHaveAttribute('href', '/admin/projects?follow_up=upcoming');
    await page
      .getByRole('link', { name: 'Kõik tähtaja ületanud projektid' })
      .click();
    await expect(page).toHaveURL(base + '/admin/projects?follow_up=overdue');
    await expect(page.getByLabel('Follow-up date')).toHaveValue('overdue');
    await expect(
      page.getByRole('link', { name: 'Board follow-up 25', exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Board follow-up 26', exact: true })
    ).toHaveCount(0);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(page.viewportSize()!.width);
    await expect(page.getByRole('link', { name: 'Next page' })).toHaveAttribute(
      'href',
      '/admin/projects?follow_up=overdue&page=2'
    );
    // Exercise accessible link activation. Astro's development-only floating
    // toolbar can overlay the bottom pagination control on a 390px viewport.
    await page.getByRole('link', { name: 'Next page' }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(
      base + '/admin/projects?follow_up=overdue&page=2'
    );
    await expect(
      page.getByRole('link', { name: 'Board follow-up 26', exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Previous page' })
    ).toHaveAttribute('href', '/admin/projects?follow_up=overdue');
    await expect(page.getByRole('link', { name: 'Next page' })).toHaveCount(0);
    const prior = await request.get(base + '/admin?follow_up=upcoming', {
      headers: { Cookie: cookie('admin') },
      maxRedirects: 0,
    });
    expect(prior.status()).toBe(302);
    expect(prior.headers().location).toBe('/admin/projects?follow_up=upcoming');
    expect(
      followUpBoardRequests.map((url) => url.searchParams.get('offset'))
    ).toEqual(['0', '25']);
  } finally {
    dashboardFixture = null;
    followUpFixture = null;
    followUpBoardFixture = null;
  }
});

test('follow-up board HTTP and API keep verified authorization, filter, empty and unavailable distinct', async ({
  request,
}) => {
  followUpBoardFixture = 'ready';
  try {
    const headers = { Cookie: cookie('admin') };
    const url = base + '/api/admin/projects?follow_up=upcoming';
    const response = await request.get(url, { headers });
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toBe('no-store');
    expect(response.headers()['x-robots-tag']).toBe('noindex');
    expect(await response.json()).toMatchObject({
      projects: [{ followUpDate: followUpWindow(new Date())!.today }],
      hasNext: false,
    });
    const before = followUpBoardRequests.length;
    expect(
      (
        await request.get(url, { headers: { Cookie: cookie('member') } })
      ).status()
    ).toBe(403);
    expect(
      (
        await request.get(base + '/api/admin/projects?follow_up=unknown', {
          headers,
        })
      ).status()
    ).toBe(400);
    expect(followUpBoardRequests).toHaveLength(before);
    followUpBoardFixture = 'empty';
    const empty = await request.get(url, { headers });
    expect(await empty.json()).toEqual({ projects: [], hasNext: false });
    followUpBoardFixture = 'down';
    expect((await request.get(url, { headers })).status()).toBe(503);
  } finally {
    followUpBoardFixture = null;
  }
});

test('dashboard follow-up HTTP response exposes only validated bounded project rows', async ({
  request,
}) => {
  dashboardFixture = 'ready';
  followUpFixture = 'ready';
  followUpRequests.length = 0;
  try {
    const response = await request.get(base + '/admin', {
      headers: { Cookie: cookie('admin') },
    });
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toBe('no-store');
    expect(response.headers()['x-robots-tag']).toBe('noindex');
    const html = await response.text();
    expect(html).toContain(
      'Synthetic follow-up &lt;script&gt;not executable&lt;/script&gt;'
    );
    expect(html).not.toContain('<script>not executable</script>');
    expect(html).not.toContain(fixtureLead.email);
    expect(html).toContain('Follow-up 5');
    expect(html).not.toContain('Follow-up 6');
    expect(html).toContain('Follow-up 7');
    expect(html).toContain('Follow-up 8');
    expect(html).toContain('Kuvatud 5 varaseimat; järeltegevusi on veel.');
    expect(followUpRequests).toHaveLength(2);
  } finally {
    dashboardFixture = null;
    followUpFixture = null;
  }
});

test('dashboard rejects contradictory cross-bucket dates after a concurrent tracking edit', async ({
  request,
}) => {
  dashboardFixture = 'ready';
  followUpFixture = 'conflict';
  try {
    const response = await request.get(base + '/admin', {
      headers: { Cookie: cookie('admin') },
    });
    expect(response.status()).toBe(200);
    const html = await response.text();
    expect(
      html.match(/Järeltegevuste andmed pole praegu kättesaadavad\./g)
    ).toHaveLength(2);
    expect(html).not.toContain('Synthetic next action');
    expect(html).toContain(fixtureLead.project_title);
  } finally {
    dashboardFixture = null;
    followUpFixture = null;
  }
});

test('customer draft is opt-in, previews the inquiry address and never sends', async ({
  context,
  page,
  request,
}) => {
  await context.addCookies([
    { name: 'sb-access-token', value: 'synthetic-admin', url: base },
  ]);
  await page.goto(base + '/admin/projects/' + id);
  const composer = page.getByRole('region', { name: 'Draft a client message' });
  const choice = composer.getByRole('checkbox', {
    name: 'Prepare for customer delivery',
  });
  const url = base + '/admin/projects/' + id + '/customer-drafts';
  const headers = { origin: base, cookie: cookie('admin') };
  const form = {
    id: '39a9605c-dd1e-4bb5-b950-441adef657bc',
    type: 'custom',
    subject: 'Customer draft test',
    body: 'Synthetic body only.',
  };
  const from = calls.length;
  if (!customerDraftsConfigured) {
    await expect(choice).toHaveCount(0);
    expect((await request.post(url, { headers, form })).status()).toBe(404);
    expect(calls.slice(from)).not.toContain(customerDraftRpc);
    return;
  }
  await expect(choice).not.toBeChecked();
  expect(
    (
      await request.post(url, {
        headers: { ...headers, cookie: cookie('member') },
        form,
      })
    ).status()
  ).toBe(403);
  expect(
    (
      await request.post(url, {
        headers: { ...headers, origin: 'https://other.example.test' },
        form,
      })
    ).status()
  ).toBe(403);
  expect(
    (
      await request.post(url, {
        headers,
        form: { ...form, email: 'supplied@example.test' },
      })
    ).status()
  ).toBe(400);
  expect(calls.slice(from)).not.toContain(customerDraftRpc);
  await choice.check();
  await composer.getByLabel('Message subject').fill(form.subject);
  await composer.getByLabel('Message body').fill(form.body);
  const save = composer.getByRole('button', { name: 'Save customer draft' });
  await expect(save).toBeDisabled();
  await composer.getByRole('button', { name: 'Preview message' }).click();
  await expect(
    composer.getByText('Current inquiry email: ' + fixtureLead.email)
  ).toBeVisible();
  await expect(composer.getByText(form.body, { exact: true })).toBeVisible();
  await composer.getByLabel('Message body').fill('Revised synthetic body.');
  await expect(save).toBeDisabled();
  await expect(
    composer.getByText('Current inquiry email: ' + fixtureLead.email)
  ).not.toBeVisible();
  await composer.getByRole('button', { name: 'Preview message' }).click();
  await save.click();
  await expect(
    composer.getByText('Customer draft saved. No email was sent.')
  ).toBeVisible();
  expect(
    calls.slice(from).filter((call) => call === customerDraftRpc)
  ).toHaveLength(1);
  expect(calls.slice(from).some((call) => call.includes('/rpc/claim_'))).toBe(
    false
  );
  await expect(composer.getByRole('button', { name: /^Send/i })).toHaveCount(0);
});

test('confirmed customer send is gated and does not claim without exact confirmation', async ({
  context,
  page,
  request,
}) => {
  await context.addCookies([
    { name: 'sb-access-token', value: 'synthetic-admin', url: base },
  ]);
  await page.goto(base + '/admin/projects/' + id);
  const control = page.getByText('Review and send to customer', {
    exact: true,
  });
  const endpoint =
    base +
    '/admin/projects/' +
    id +
    '/messages/' +
    customerSendId +
    '/customer-send';
  const headers = {
    origin: base,
    cookie: cookie('admin'),
    'x-eventnexus-confirm': 'send-customer-draft',
  };
  const form = {
    to: fixtureLead.email,
    subject: 'Eligible synthetic message',
    text: 'Synthetic confirmation body',
  };
  const from = calls.length;
  if (!customerSendConfigured) {
    await expect(control).toHaveCount(0);
    expect((await request.post(endpoint, { headers, form })).status()).toBe(
      404
    );
    expect(calls.slice(from)).not.toContain(customerClaimRpc);
    return;
  }
  await expect(control).toHaveCount(1);
  expect(
    (
      await request.post(endpoint, {
        headers: { ...headers, cookie: cookie('member') },
        form,
      })
    ).status()
  ).toBe(403);
  expect(
    (
      await request.post(endpoint, {
        headers: { ...headers, origin: 'https://elsewhere.example.test' },
        form,
      })
    ).status()
  ).toBe(403);
  expect(
    (
      await request.post(endpoint, {
        headers: { origin: base, cookie: cookie('admin') },
        form,
      })
    ).status()
  ).toBe(400);
  expect(
    (
      await request.post(endpoint, {
        headers,
        form: { ...form, extra: 'forbidden' },
      })
    ).status()
  ).toBe(400);
  expect(calls.slice(from)).not.toContain(customerClaimRpc);
  const changed = await request.post(endpoint, {
    headers,
    form: { ...form, to: 'changed@example.test' },
  });
  expect(changed.status()).toBe(409);
  expect(await changed.json()).toEqual({ kind: 'confirmation_changed' });
  await control.click();
  const box = page.getByRole('checkbox', {
    name: 'Confirm this exact recipient and message',
  });
  const send = page.getByRole('button', { name: 'Send to customer' });
  await expect(send).toBeDisabled();
  await expect(
    page.getByText('To: ' + fixtureLead.email, { exact: true })
  ).toBeVisible();
  await box.check();
  await send.click();
  await expect(
    page.getByText(
      'Outcome not confirmed. Check communication history; do not resend this draft.'
    )
  ).toBeVisible();
  await expect(send).toBeDisabled();
  expect(calls.slice(from).filter((c) => c === customerClaimRpc)).toHaveLength(
    2
  );
});

test('signed inbound review route records metadata once and shows it only to admin', async ({
  context,
  page,
}) => {
  test.setTimeout(90_000);
  inboundRows.clear();
  const data = {
    email_id: inboundProvider,
    from: 'Acme <sender@example.test>',
    to: [inboundMailbox],
    cc: [],
    bcc: [],
    subject: '<img src=x onerror=alert(1)>',
    attachments: [{ filename: 'private' }],
  };
  const make = (overrides = {}, type = 'email.received') =>
    JSON.stringify({
      type,
      created_at: '2026-12-22T18:00:00Z',
      data: { ...data, ...overrides },
    });
  const sign = new Webhook(inboundSecret);
  const post = (body: string, good = true, eventId = 'inbound-local') => {
    const at = new Date();
    return context.request.post(base + '/api/inbound/resend', {
      data: Buffer.from(body),
      headers: {
        'content-type': 'application/json',
        'svix-id': eventId,
        'svix-timestamp': String(Math.floor(at.getTime() / 1000)),
        'svix-signature': good ? sign.sign(eventId, at, body) : 'invalid',
      },
    });
  };
  const before = calls.length;
  try {
    expect((await post(make(), false)).status()).toBe(401);
    expect((await post('{"broken":')).status()).toBe(400);
    expect(
      (await post(JSON.stringify({ oversized: 'x'.repeat(65536) }))).status()
    ).toBe(413);
    for (const body of [
      make({ to: ['other@example.test'] }),
      make({ to: [inboundMailbox, 'other@example.test'] }),
      make({ cc: ['other@example.test'] }),
      make({ received_for: ['other@example.test'] }),
      make({ email_id: 'bad' }),
      make({}, 'email.delivered'),
    ]) {
      const res = await post(body);
      expect(res.status()).toBe(200);
      expect(await res.json()).toEqual({ kind: 'ignored' });
    }
    expect(calls.slice(before)).toEqual([]);
    const concurrent = await Promise.all([
      post(make(), true, 'first-event'),
      post(make(), true, 'concurrent-event'),
    ]);
    const kinds = await Promise.all(
      concurrent.map(async (response) => {
        expect(response.status()).toBe(200);
        expect(response.headers()['content-type']).toContain(
          'application/json'
        );
        return (await response.json()).kind;
      })
    );
    expect(kinds.sort()).toEqual(['duplicate', 'recorded']);
    const duplicate = await post(
      make({ subject: 'changed' }),
      true,
      'fresh-event-id'
    );
    expect(duplicate.status()).toBe(409);
    expect(await duplicate.json()).toEqual({ kind: 'conflict' });
    expect(inboundRows.size).toBe(1);
    expect(inboundRows.get(inboundProvider)?.subject).toBe(data.subject);
    expect(inboundRows.get(inboundProvider)?.sender).toBe(
      'sender@example.test'
    );
    const beforeGuest = calls.length;
    expect(
      (
        await context.request.get(base + '/admin/mail', { maxRedirects: 0 })
      ).status()
    ).toBe(302);
    expect(
      (
        await context.request.get(base + '/admin/mail/' + inboundProvider, {
          headers: { Cookie: cookie('member') },
        })
      ).status()
    ).toBe(403);
    expect(calls.slice(beforeGuest)).not.toContain(inboundPath);
    await context.addCookies([
      { name: 'sb-access-token', value: 'synthetic-admin', url: base },
    ]);
    if (test.info().project.name.includes('mobile'))
      await page.setViewportSize({ width: 390, height: 844 });
    const response = await page.goto(base + '/admin/mail');
    expect(response?.status()).toBe(200);
    expect(response?.headers()['cache-control']).toBe('no-store');
    await expect(page.getByRole('link', { name: data.subject })).toBeVisible();
    await expect(page.locator('img[src="x"]')).toHaveCount(0);
    await page.getByRole('link', { name: data.subject }).click();
    await expect(
      page.getByText('Kirja sisu pole praegu saadaval.', { exact: false })
    ).toBeVisible();
    await expect(page.locator('img[src="x"]')).toHaveCount(0);
    expect(await page.content()).not.toContain('private');
  } finally {
    inboundRows.clear();
  }
});

test('manual reply is opt-in, bound to the project and replay-safe without mail', async ({
  context,
  page,
  request,
}) => {
  test.setTimeout(90000);
  await context.addCookies([
    { name: 'sb-access-token', value: 'synthetic-admin', url: base },
  ]);
  if (test.info().project.name.includes('mobile'))
    await page.setViewportSize({ width: 390, height: 844 });
  const projectUrl = base + '/admin/projects/' + id;
  const endpoint = projectUrl + '/manual-replies';
  const headers = { origin: base, cookie: cookie('admin') };
  const form = {
    id: '39a9605c-dd1e-4bb5-b950-441adef657bc',
    lead: fixtureLead.id,
    sender: fixtureLead.email,
    recipient: 'sender@example.test',
    receivedDate: '2026-12-22',
    subject: 'Manual synthetic reply',
    body: 'Received plain text only <script>non-executable</script>',
    confirmed: 'yes',
  };
  manualRecords.clear();
  const from = calls.length;
  try {
    await page.goto(projectUrl);
    const panel = page.locator('project-manual-reply');
    if (!manualReplyConfigured) {
      await expect(panel).toHaveCount(0);
      expect((await request.post(endpoint, { headers, form })).status()).toBe(
        404
      );
      expect(calls.slice(from)).not.toContain(manualReplyRpc);
      expect(calls.slice(from)).not.toContain(manualReplyPath);
      return;
    }
    await expect(panel).toBeVisible();
    for (const [invalidHeaders, invalidForm, expected] of [
      [{ ...headers, cookie: cookie('member') }, form, 403],
      [{ ...headers, origin: 'https://elsewhere.example.test' }, form, 403],
      [headers, { ...form, recipient: 'other@example.test' }, 400],
      [headers, { ...form, confirmed: 'no' }, 400],
      [headers, { ...form, receivedDate: '2026-02-31' }, 400],
      [headers, { ...form, body: 'x'.repeat(8001) }, 400],
      [headers, { ...form, actor: id }, 400],
    ] as const) {
      expect(
        (
          await request.post(endpoint, {
            headers: invalidHeaders,
            form: invalidForm,
          })
        ).status()
      ).toBe(expected);
    }
    expect(calls.slice(from)).not.toContain(manualReplyRpc);
    expect(
      (
        await request.post(endpoint, {
          headers,
          form: { ...form, sender: 'other@example.test' },
        })
      ).status()
    ).toBe(409);
    expect(manualRecords.size).toBe(0);
    manualHistoryUnavailable = true;
    await page.reload();
    await expect(
      page.getByText('Manual reply history is unavailable.')
    ).toBeVisible();
    await expect(
      page.getByText('Existing message', { exact: true })
    ).toBeVisible();
    await expect(panel).toHaveCount(0);
    manualHistoryUnavailable = false;
    await page.reload();
    await panel.getByLabel('Date received (Tallinn)').fill(form.receivedDate);
    await panel.getByLabel('Received subject').fill(form.subject);
    await panel.getByLabel('Received plain text').fill(form.body);
    await panel.getByRole('checkbox').press('Space');
    await expect(panel.getByRole('checkbox')).toBeChecked();
    manualLoseResponse = true;
    await expect(
      panel.getByRole('button', { name: 'Record reply' })
    ).toBeEnabled();
    await panel.getByRole('button', { name: 'Record reply' }).press('Enter');
    await expect(panel.getByRole('status')).toContainText(
      'outcome unconfirmed'
    );
    expect(manualRecords.size).toBe(1);
    await expect(panel.getByLabel('Received plain text')).toBeDisabled();
    await panel
      .getByRole('button', { name: 'Retry same record' })
      .press('Enter');
    await expect(panel.getByRole('status')).toContainText(
      'Reply recorded manually. No email was sent.'
    );
    expect(manualRecords.size).toBe(1);
    await page.reload();
    const history = page.locator('#manual-reply-history');
    await expect(
      history.getByText(form.subject, { exact: true })
    ).toBeVisible();
    await expect(history.getByText(form.body, { exact: true })).toBeVisible();
    await expect(history.locator('script')).toHaveCount(0);
    await expect(
      history.getByText('Reported sender: ' + form.sender, { exact: true })
    ).toBeVisible();
    await expect(
      history.getByText('Administrator observations only', { exact: false })
    ).toBeVisible();
    await expect(
      page.getByText('Existing message', { exact: true })
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth
      )
    ).toBe(true);
    expect(
      calls.slice(from).filter((call) => call === manualReplyRpc)
    ).toHaveLength(3);
    expect(
      calls
        .slice(from)
        .some(
          (call) => call.includes('/rpc/claim_') || call.includes('/rpc/save_')
        )
    ).toBe(false);
  } finally {
    manualRecords.clear();
    manualHistoryUnavailable = false;
    manualLoseResponse = false;
  }
});

test('quote draft composer requires both opt-in flags and coherent read', async ({
  request,
}) => {
  resetQuoteReadFixture();
  resetQuoteWriteFixture();
  quoteReadResult = {
    kind: 'ok',
    history: [],
    hasMore: false,
    latestScope: null,
  };
  try {
    const response = await request.get(base + '/admin/projects/' + id, {
      headers: { Cookie: cookie('admin') },
    });
    expect(response.status()).toBe(200);
    const html = await response.text();
    expect(html.includes('eventnexus-quote-composer')).toBe(
      quoteReadConfigured && quoteWriteConfigured
    );
    expect(html).not.toContain('synthetic-server-key');
    expect(html).not.toContain(quoteToken);
    expect(quoteWriteCalls).toEqual([]);
  } finally {
    resetQuoteReadFixture();
    resetQuoteWriteFixture();
  }
});

if (quoteReadConfigured && quoteWriteConfigured) {
  for (const kind of [
    'success',
    'lost save reply',
    'held',
    'unknown history',
    'revision',
  ] as const) {
    test(`quote draft composer: ${kind}`, async ({ page, context }) => {
      resetQuoteReadFixture();
      resetQuoteWriteFixture();
      quoteReadResult =
        kind === 'unknown history'
          ? { kind: 'unavailable' }
          : kind === 'revision'
            ? quoteFixture()
            : { kind: 'ok', history: [], hasMore: false, latestScope: null };
      if (kind === 'held') quoteWriteMode = 'held';
      const unexpected = await guardQuoteBrowser(page, context);
      // This interception uses the actual same-origin Astro route for both
      // attempts; deliberately lose only the first returned save response.
      if (kind === 'lost save reply') {
        let lost = false;
        await page.route('**/quote-draft-write', async (route) => {
          const values = new URLSearchParams(route.request().postData() ?? '');
          if (!lost && values.get('action') === 'save') {
            lost = true;
            const response = await route.fetch();
            expect(response.status()).toBe(200);
            return route.abort();
          }
          return route.continue();
        });
      }
      try {
        const response = await page.goto(base + '/admin/projects/' + id, {
          waitUntil: 'domcontentloaded',
        });
        expect(response?.status()).toBe(200);
        expect(response?.headers()['cache-control']).toBe('no-store');
        expect(await response?.text()).not.toContain('synthetic-server-key');
        const composer = page.locator('eventnexus-quote-composer');
        if (kind === 'unknown history') {
          await expect(composer).toHaveCount(0);
          await expect(
            page.getByRole('heading', {
              name: 'Internal quote preparation unavailable',
            })
          ).toBeVisible();
          expect(quoteWriteCalls).toEqual([]);
          return;
        }
        await expect(composer).toBeVisible();
        const button = composer.getByRole('button', {
          name: 'Save internal draft',
        });
        const amount = composer.getByRole('textbox', { name: /Draft total/ });
        const scope = composer.getByRole('textbox', { name: /Internal scope/ });
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth
          )
        ).toBe(true);
        await expect(button).toBeEnabled();
        expect(quoteWriteCalls).toEqual([]);
        // Invalid fractional cents never reaches mint.
        await amount.fill('12.345');
        await scope.fill('<script>synthetic</script>  ');
        await button.click();
        await expect(composer.getByRole('status')).toContainText(
          'positive EUR amount'
        );
        expect(quoteWriteCalls).toEqual([]);
        await amount.fill('1250,07');
        await button.click();
        const args = {
          ...quoteWriteExpected,
          p_expected_version: kind === 'revision' ? 1 : 0,
        };
        if (kind === 'held') {
          await expect(composer.getByRole('status')).toContainText(
            'preparation was rejected'
          );
          expect(quoteWriteCalls).toEqual([{ path: quoteMintRpc, args }]);
          await expect(button).toBeDisabled();
          await expect(scope).toHaveValue('');
        } else {
          const exact = {
            path: quoteSaveRpc,
            args: {
              ...args,
              p_token: quoteToken,
              p_total_minor: '125007',
              p_scope: '<script>synthetic</script>  ',
            },
          };
          if (kind === 'lost save reply') {
            await expect(composer.getByRole('status')).toContainText(
              'Save outcome not confirmed'
            );
            await expect(amount).toBeDisabled();
            await expect(scope).toBeDisabled();
            await expect(page.locator('[data-quote-history]')).toBeEmpty();
            await composer
              .getByRole('button', { name: 'Retry exact save' })
              .click();
          }
          await expect(composer.getByRole('status')).toContainText(
            `version ${args.p_expected_version + 1} saved for independent review`
          );
          await expect(composer.getByRole('button')).toBeDisabled();
          await expect(
            page.getByRole('region', { name: 'Internal quote drafts' })
          ).toHaveCount(0);
          await expect(page.locator('[data-quote-history]')).toBeEmpty();
          await expect(amount).toHaveValue('');
          await expect(scope).toHaveValue('');
          expect(quoteWriteCalls).toEqual([
            { path: quoteMintRpc, args },
            exact,
            ...(kind === 'lost save reply' ? [exact] : []),
          ]);
        }
        expect(
          await page.evaluate(() =>
            JSON.stringify([localStorage, sessionStorage])
          )
        ).not.toContain(quoteToken);
        expect(unexpected).toEqual([]);
      } finally {
        resetQuoteReadFixture();
        resetQuoteWriteFixture();
      }
    });
  }
}

const ownerConfirmExpected = {
  p_actor_id: id,
  p_project_id: id,
  p_expected_lead_id: fixtureLead.id,
  p_expected_version: 1,
  p_review_binding: ownerReviewBinding,
};
const ownerConfirmForm = {
  leadId: fixtureLead.id,
  expectedVersion: '1',
  reviewBinding: ownerReviewBinding,
  confirmation: 'commercial-only',
};
function resetOwnerFixture() {
  ownerMode = 'pending';
  ownerCalls = [];
  resetQuoteReadFixture();
}
test('owner commercial confirmation requires all opt-in flags and exact verified admin', async ({
  request,
}) => {
  resetOwnerFixture();
  const path = base + '/admin/projects/' + id;
  try {
    const headers = { Cookie: cookie('admin'), Origin: base };
    const page = await request.get(path, { headers });
    expect(page.status()).toBe(200);
    const enabled =
      ownerConfirmConfigured && quoteReadConfigured && quoteWriteConfigured;
    expect(
      (await page.text()).includes('Owner commercial draft confirmation')
    ).toBe(enabled);
    const response = await request.post(path + '/quote-owner-confirmation', {
      form: ownerConfirmForm,
      headers,
    });
    if (!enabled) {
      expect(response.status()).toBe(404);
      expect(ownerCalls).toEqual([]);
      return;
    }
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({ kind: 'confirmed', version: 1 });
    expect(ownerCalls.at(-1)).toEqual({
      path: ownerConfirmRpc,
      args: ownerConfirmExpected,
    });
  } finally {
    resetOwnerFixture();
  }
});

if (ownerConfirmConfigured && quoteReadConfigured && quoteWriteConfigured) {
  test('owner commercial confirmation denies ordinary admin, forged actor and cross-origin before mutation', async ({
    request,
  }) => {
    resetOwnerFixture();
    const path = base + '/admin/projects/' + id;
    const headers = { Cookie: cookie('admin'), Origin: base };
    try {
      ownerMode = 'forbidden';
      expect((await request.get(path, { headers })).status()).toBe(200);
      const denied = await request.post(path + '/quote-owner-confirmation', {
        form: ownerConfirmForm,
        headers,
      });
      expect(denied.status()).toBe(403);
      ownerCalls = [];
      expect(
        (
          await request.post(path + '/quote-owner-confirmation', {
            form: { ...ownerConfirmForm, actor: id },
            headers,
          })
        ).status()
      ).toBe(400);
      expect(
        (
          await request.post(path + '/quote-owner-confirmation', {
            form: ownerConfirmForm,
            headers: { ...headers, Origin: 'https://example.test' },
          })
        ).status()
      ).toBe(403);
      expect(ownerCalls).toEqual([]);
    } finally {
      resetOwnerFixture();
    }
  });
  for (const mode of [
    'pending',
    'confirmed',
    'forbidden',
    'malformed',
    'lost reply',
  ] as const) {
    test(`owner commercial confirmation browser: ${mode}`, async ({
      page,
      context,
    }) => {
      resetOwnerFixture();
      ownerMode = mode === 'lost reply' ? 'pending' : mode;
      const unexpected = await guardQuoteBrowser(page, context);
      if (mode === 'lost reply') {
        let lost = false;
        await page.route('**/quote-owner-confirmation', async (route) => {
          if (!lost) {
            lost = true;
            const response = await route.fetch();
            expect(response.status()).toBe(200);
            return route.abort();
          }
          return route.continue();
        });
      }
      try {
        const result = await page.goto(base + '/admin/projects/' + id, {
          waitUntil: 'domcontentloaded',
        });
        expect(result?.status()).toBe(200);
        expect(result?.headers()['cache-control']).toBe('no-store');
        const panel = page.getByRole('region', {
          name: 'Owner commercial draft confirmation',
        });
        if (mode === 'forbidden' || mode === 'malformed') {
          await expect(panel).toHaveCount(0);
          expect(ownerCalls.filter((c) => c.path === ownerConfirmRpc)).toEqual(
            []
          );
          return;
        }
        await expect(panel).toBeVisible();
        await expect(
          panel.getByText('Synthetic <script>owner-fixture</script>')
        ).toBeVisible();
        await expect(panel.locator('script')).toHaveCount(0);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth
          )
        ).toBe(true);
        expect(await result?.text()).not.toContain('synthetic-server-key');
        if (mode === 'confirmed') {
          await expect(panel.getByRole('button')).toHaveCount(0);
          await expect(panel.getByRole('status')).toContainText(
            'Commercial confirmation recorded'
          );
          return;
        }
        const check = panel.getByRole('checkbox');
        const button = panel.getByRole('button', {
          name: 'Confirm internal draft',
        });
        await expect(button).toBeDisabled();
        await check.check();
        await button.click();
        if (mode === 'lost reply') {
          await expect(panel.getByRole('status')).toContainText(
            'outcome is not known'
          );
          await panel
            .getByRole('button', { name: 'Retry exact confirmation' })
            .click();
        }
        await expect(panel.getByRole('status')).toContainText(
          'Commercial confirmation recorded'
        );
        await expect(panel.getByRole('button')).toBeDisabled();
        const expected = { path: ownerConfirmRpc, args: ownerConfirmExpected };
        expect(ownerCalls.filter((c) => c.path === ownerConfirmRpc)).toEqual(
          mode === 'lost reply' ? [expected, expected] : [expected]
        );
        expect(unexpected).toEqual([]);
      } finally {
        resetOwnerFixture();
      }
    });
  }
}

if (ownerConfirmConfigured && quoteReadConfigured && quoteWriteConfigured) {
  test('owner commercial confirmation browser: new draft clears previously visible owner review', async ({
    page,
    context,
  }) => {
    resetOwnerFixture();
    resetQuoteWriteFixture();
    quoteReadResult = quoteFixture();
    const unexpected = await guardQuoteBrowser(page, context);
    try {
      await page.goto(base + '/admin/projects/' + id, {
        waitUntil: 'domcontentloaded',
      });
      const ownerPanel = page.getByRole('region', {
        name: 'Owner commercial draft confirmation',
      });
      await expect(ownerPanel).toBeVisible();
      const composer = page.locator('eventnexus-quote-composer');
      await expect(composer).toBeVisible();
      await composer
        .getByRole('textbox', { name: /Draft total/ })
        .fill('20.01');
      await composer
        .getByRole('textbox', { name: /Internal scope/ })
        .fill('Synthetic revised scope');
      await composer
        .getByRole('button', { name: 'Save internal draft' })
        .click();
      await expect(composer.getByRole('status')).toContainText(
        'version 2 saved for independent review'
      );
      await expect(ownerPanel).toHaveCount(0);
      expect(
        ownerCalls.filter((call) => call.path === ownerConfirmRpc)
      ).toEqual([]);
      expect(unexpected).toEqual([]);
    } finally {
      resetOwnerFixture();
      resetQuoteWriteFixture();
    }
  });
}

function resetWorkingFixture() {
  workingMode = 'eligible';
  workingVersion = 1;
  workingCalls = [];
  resetOwnerFixture();
  ownerMode = 'forbidden';
  resetQuoteReadFixture();
}
test('owner working quote lane requires all four flags and verified actor', async ({
  request,
}) => {
  resetWorkingFixture();
  const path = base + '/admin/projects/' + id;
  try {
    const headers = { Cookie: cookie('admin'), Origin: base };
    const page = await request.get(path, { headers });
    expect(page.status()).toBe(200);
    const enabled =
      workingConfigured &&
      ownerConfirmConfigured &&
      quoteReadConfigured &&
      quoteWriteConfigured;
    expect((await page.text()).includes('Owner internal quote workspace')).toBe(
      enabled
    );
    const form = {
      action: 'admit',
      leadId: fixtureLead.id,
      admissionBinding: workingBinding,
      admission: 'internal-working-only',
    };
    const reply = await request.post(path + '/quote-working', {
      form,
      headers,
    });
    if (!enabled) {
      expect(reply.status()).toBe(404);
      expect(workingCalls).toEqual([]);
    } else {
      expect(reply.status()).toBe(200);
      expect(await reply.json()).toEqual({ kind: 'admitted' });
      expect(workingCalls.at(-1)).toEqual({
        path: workingAdmitRpc,
        args: {
          p_actor_id: id,
          p_project_id: id,
          p_expected_lead_id: fixtureLead.id,
          p_admission_binding: workingBinding,
        },
      });
      workingCalls = [];
      expect(
        (
          await request.post(path + '/quote-working', {
            form: { ...form, actor: id },
            headers,
          })
        ).status()
      ).toBe(400);
      expect(
        (
          await request.post(path + '/quote-working', {
            form,
            headers: { ...headers, Origin: 'https://example.test' },
          })
        ).status()
      ).toBe(403);
      expect(workingCalls).toEqual([]);
    }
  } finally {
    resetWorkingFixture();
  }
});
if (
  workingConfigured &&
  ownerConfirmConfigured &&
  quoteReadConfigured &&
  quoteWriteConfigured
) {
  for (const mode of [
    'eligible',
    'empty',
    'pending',
    'confirmed',
    'forbidden',
  ] as const) {
    test(`owner working quote lane browser: ${mode}`, async ({
      page,
      context,
    }) => {
      resetWorkingFixture();
      workingMode = mode;
      workingVersion = mode === 'empty' ? 0 : 1;
      const unexpected = await guardQuoteBrowser(page, context);
      if (mode === 'empty' || mode === 'pending') {
        let lost = false;
        await page.route('**/quote-working', async (route) => {
          const fields = new URLSearchParams(route.request().postData() ?? '');
          if (
            !lost &&
            (mode === 'empty'
              ? fields.get('action') === 'save'
              : fields.has('confirmation'))
          ) {
            lost = true;
            const reply = await route.fetch();
            expect(reply.status()).toBe(200);
            return route.abort();
          }
          return route.continue();
        });
      }
      try {
        const reply = await page.goto(base + '/admin/projects/' + id, {
          waitUntil: 'domcontentloaded',
        });
        expect(reply?.status()).toBe(200);
        expect(reply?.headers()['cache-control']).toBe('no-store');
        const workspace = page.getByRole('region', {
          name: 'Owner internal quote workspace',
        });
        if (mode === 'forbidden') {
          await expect(workspace).toHaveCount(0);
          expect(workingCalls.filter((c) => c.path !== workingReadRpc)).toEqual(
            []
          );
          return;
        }
        await expect(workspace).toBeVisible();
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth
          )
        ).toBe(true);
        expect(await reply?.text()).not.toContain('synthetic-server-key');
        expect(await reply?.text()).not.toContain(quoteToken);
        if (mode === 'eligible') {
          const button = workspace.getByRole('button', {
            name: 'Open quote workspace',
          });
          await expect(button).toBeDisabled();
          await workspace.getByRole('checkbox').check();
          await button.click();
          await expect(workspace.getByRole('status')).toContainText(
            'Workspace opened'
          );
          expect(
            workingCalls.filter((c) => c.path === workingAdmitRpc)
          ).toHaveLength(1);
        } else if (mode === 'pending') {
          await expect(
            workspace.locator('eventnexus-quote-composer')
          ).toHaveCount(0);
          const review = workspace.getByRole('region', {
            name: 'Owner commercial draft confirmation',
          });
          await expect(
            review.getByText('Synthetic <script>working-fixture</script>')
          ).toBeVisible();
          await review.getByRole('checkbox').check();
          await review
            .getByRole('button', { name: 'Confirm internal draft' })
            .click();
          await expect(review.getByRole('status')).toContainText(
            'outcome is not known'
          );
          await review
            .getByRole('button', { name: 'Retry exact confirmation' })
            .click();
          await expect(review.getByRole('status')).toContainText(
            'Commercial confirmation recorded'
          );
          const confirms = workingCalls.filter(
            (c) => c.path === workingConfirmRpc
          );
          expect(confirms).toHaveLength(2);
          expect(confirms[0]).toEqual(confirms[1]);
        } else {
          const composer = workspace.locator('eventnexus-quote-composer');
          await expect(composer).toBeVisible();
          if (mode === 'confirmed')
            await expect(
              workspace.getByRole('region', {
                name: 'Owner commercial draft confirmation',
              })
            ).toBeVisible();
          await composer
            .getByRole('textbox', { name: /Draft total/ })
            .fill('20.01');
          await composer
            .getByRole('textbox', { name: /Internal scope/ })
            .fill('Synthetic revision');
          await composer
            .getByRole('button', { name: 'Save internal draft' })
            .click();
          if (mode === 'empty') {
            await expect(composer.getByRole('status')).toContainText(
              'Save outcome not confirmed'
            );
            await composer
              .getByRole('button', { name: 'Retry exact save' })
              .click();
          }
          await expect(composer.getByRole('status')).toContainText(
            `version ${mode === 'empty' ? 1 : 2} saved for owner commercial acknowledgement`
          );
          expect(
            workingCalls.filter((c) => c.path === workingMintRpc)
          ).toHaveLength(1);
          const saves = workingCalls.filter((c) => c.path === workingSaveRpc);
          expect(saves).toHaveLength(mode === 'empty' ? 2 : 1);
          if (mode === 'empty') expect(saves[0]).toEqual(saves[1]);
          await expect(
            workspace.getByRole('region', {
              name: 'Owner commercial draft confirmation',
            })
          ).toHaveCount(0);
        }
        expect(unexpected).toEqual([]);
      } finally {
        resetWorkingFixture();
      }
    });
  }
}
