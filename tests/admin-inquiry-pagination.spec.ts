import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';

test.describe.configure({ mode: 'default' });
const adminId = 'c5b29f09-13b1-4f3e-b13b-a34333f057ed';
const memberId = '01234567-89ab-cdef-0123-456789abcdef';
const rows = Array.from({ length: 28 }, (_, index) => {
  const n = 28 - index;
  return {
    id: '00000000-0000-4000-8000-' + String(n).padStart(12, '0'),
    project_title:
      n === 28 ? 'Inquiry 28 <script>not executable</script>' : 'Inquiry ' + n,
    status: 'new',
    created_at: '2026-12-19T13:00:00Z',
    email: 'not-for-inbox@example.test',
  };
});
let mode: 'ready' | 'down' = 'ready';
const leadRequests: URL[] = [];
const linkRequests: URL[] = [];
const writeAttempts: string[] = [];
const linkedProjects = [
  { id: 'aaaaaaaa-0000-4000-8000-000000000028', lead_id: rows[0].id },
  { id: 'aaaaaaaa-0000-4000-8000-000000000001', lead_id: rows[27].id },
];
const detailFields = {
  full_name: 'Synthetic client',
  email: 'only-for-detail@example.test',
  phone_or_channel: null,
  company_name: null,
  region: null,
  project_type: 'landing_page',
  idea_description: 'Synthetic inquiry scope',
  target_users: null,
  problem_to_solve: null,
  desired_outcome: null,
  timeline: null,
  budget_range: null,
  project_status: null,
  extra_notes: null,
  required_features: [],
  technical_needs: [],
  integrations: [],
};
let linksMode: 'ready' | 'down' | 'malformed' = 'ready';
const stub = createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1');
  const json = (body: unknown, status = 200) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (req.method !== 'GET') {
    writeAttempts.push(req.method || 'unknown');
    return json({}, 403);
  }
  if (url.pathname === '/auth/v1/user') {
    const marker = req.headers.authorization;
    if (marker === 'Bearer synthetic-admin')
      return json({ id: adminId, email: 'admin@example.test' });
    if (marker === 'Bearer synthetic-member')
      return json({ id: memberId, email: 'member@example.test' });
    return json({}, 401);
  }
  if (url.pathname === '/rest/v1/profiles') {
    if (
      req.headers.apikey !== 'synthetic-server-key' ||
      url.searchParams.get('select') !== 'role'
    )
      return json({}, 403);
    if (url.searchParams.get('id') === 'eq.' + adminId)
      return json({ role: 'admin' });
    if (url.searchParams.get('id') === 'eq.' + memberId)
      return json({ role: 'user' });
    return json({}, 404);
  }
  if (url.pathname === '/rest/v1/project_leads') {
    leadRequests.push(url);
    if (req.headers.apikey !== 'synthetic-server-key') return json({}, 403);
    if (mode === 'down') return json({}, 503);
    const id = url.searchParams.get('id');
    if (url.searchParams.get('select')?.includes('full_name,email')) {
      if (!id || url.searchParams.get('limit') !== '1') return json({}, 400);
      return json(
        rows
          .filter((row) => id === 'eq.' + row.id)
          .map((row) => ({ ...row, ...detailFields }))
      );
    }
    if (
      url.searchParams.get('select') !== 'id,created_at,status,project_title' ||
      url.searchParams.get('order') !== 'created_at.desc,id.desc'
    )
      return json({}, 400);
    if (id) {
      if (
        url.searchParams.get('limit') !== '1' ||
        url.searchParams.has('offset')
      )
        return json({}, 400);
      return json(rows.filter((row) => id === 'eq.' + row.id));
    }
    const offset = Number(url.searchParams.get('offset'));
    if (url.searchParams.get('limit') !== '26' || ![0, 25, 50].includes(offset))
      return json({}, 400);
    return json(rows.slice(offset, offset + 26));
  }
  if (
    url.pathname === '/rest/v1/projects' &&
    req.headers.apikey === 'synthetic-server-key'
  ) {
    if (url.searchParams.get('select') === 'id,lead_id') {
      linkRequests.push(url);
      const filter = url.searchParams.get('lead_id') || '';
      const ids =
        filter.startsWith('in.(') && filter.endsWith(')')
          ? filter.slice(4, -1).split(',')
          : [];
      if (
        ids.length < 1 ||
        ids.length > 25 ||
        !ids.every((id) => rows.some((row) => row.id === id)) ||
        url.searchParams.get('limit') !== String(ids.length + 1)
      )
        return json({}, 400);
      if (linksMode === 'down') return json({}, 503);
      if (linksMode === 'malformed')
        return json([
          {
            id: linkedProjects[0].id,
            lead_id: 'ffffffff-0000-4000-8000-000000000099',
          },
        ]);
      return json(
        linkedProjects
          .filter((link) => ids.includes(link.lead_id))
          .map((row) => ({ ...row, admin_notes: 'not-for-inbox-project-note' }))
      );
    }
    if (url.searchParams.get('select')?.includes('lead:project_leads!')) {
      const match = linkedProjects.find(
        (link) => url.searchParams.get('id') === 'eq.' + link.id
      );
      if (!match) return json([]);
      const row = rows.find((lead) => lead.id === match.lead_id)!;
      return json([
        {
          ...match,
          status: 'in_progress',
          created_at: row.created_at,
          updated_at: row.created_at,
          admin_notes: null,
          lead_score: 0,
          project_value_estimate: null,
          next_action: null,
          follow_up_date: null,
          assigned_admin_id: null,
          lead: {
            ...row,
            ...detailFields,
            existing_domain: null,
            existing_url: null,
            existing_repo: null,
            existing_brand_assets: null,
          },
        },
      ]);
    }
    return json([]);
  }
  if (url.pathname === '/rest/v1/project_messages') return json([]);
  return json({ message: 'Unexpected synthetic route' }, 404);
});
let server: ChildProcess | undefined;
let base: string;
let built: boolean;

test.beforeAll(async ({}, testInfo) => {
  test.setTimeout(60_000);
  built =
    testInfo.config.metadata.inquiryFixture === 'built' ||
    process.env.EVENTNEXUS_TEST_INBOX_BUILT === '1';
  stub.listen(0, '127.0.0.1');
  await once(stub, 'listening');
  const port = (stub.address() as AddressInfo).port;
  const bindings = {
    SUPABASE_URL: 'http://127.0.0.1:' + port,
    PUBLIC_SUPABASE_URL: 'http://127.0.0.1:' + port,
    PUBLIC_SUPABASE_ANON_KEY: 'synthetic-anon-key',
    SUPABASE_SERVICE_ROLE_KEY: 'synthetic-server-key',
    SUPABASE_MOCK_MODE: 'false',
  };
  const env = {
    ...process.env,
    ...bindings,
    ASTRO_TELEMETRY_DISABLED: '1',
    NO_PROXY: '127.0.0.1,localhost',
    no_proxy: '127.0.0.1,localhost',
    WRANGLER_SEND_METRICS: 'false',
    CLOUDFLARE_API_TOKEN: '',
    CLOUDFLARE_ACCOUNT_ID: '',
  };
  const args = built
    ? [
        'node_modules/wrangler/bin/wrangler.js',
        'pages',
        'dev',
        'dist',
        '--ip',
        '127.0.0.1',
        '--port',
        '0',
        '--persist-to',
        '.wrangler/inquiry-pagination-proof',
        ...Object.entries(bindings).flatMap(([key, value]) => [
          '--binding',
          key + '=' + value,
        ]),
      ]
    : [
        'node_modules/astro/astro.js',
        'dev',
        '--host',
        '127.0.0.1',
        '--port',
        '0',
      ];
  server = spawn(process.execPath, args, {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  base = await new Promise<string>((resolve, reject) => {
    let output = '';
    const timer = setTimeout(
      () => reject(new Error('Inquiry fixture startup timed out')),
      35000
    );
    function consume(chunk: Buffer) {
      output = (output + chunk.toString()).slice(-8000);
      const match = output.match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (match && Number(match[1]) > 0) {
        clearTimeout(timer);
        resolve(match[0]);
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
      reject(
        new Error('Inquiry fixture exited: ' + code + ' ' + output.slice(-1200))
      );
    });
  });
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

test('inquiry list pages older submissions with bounded rows and real project inquiry links', async ({
  page,
  context,
}, testInfo) => {
  mode = 'ready';
  linksMode = 'ready';
  leadRequests.length = 0;
  linkRequests.length = 0;
  writeAttempts.length = 0;
  if (testInfo.project.name.includes('mobile'))
    await page.setViewportSize({ width: 390, height: 844 });
  await context.addCookies([
    { name: 'sb-access-token', value: 'synthetic-admin', url: base },
  ]);
  const response = await page.goto(base + '/admin/leads');
  expect(response?.headers()['cache-control']).toBe('no-store');
  expect(response?.headers()['x-robots-tag']).toBe('noindex');
  expect(response?.headers()['referrer-policy']).toBe('same-origin');
  expect(await response?.text()).not.toContain('not-for-inbox@example.test');
  const list = page.locator('section > ul');
  await expect(list.getByRole('listitem')).toHaveCount(25);
  await expect(
    list.getByRole('link', { name: 'Open linked project' })
  ).toHaveAttribute('href', '/admin/projects/' + linkedProjects[0].id);
  await expect(
    list.getByText('No linked project', { exact: true })
  ).toHaveCount(24);
  await expect(
    list.getByText('Inquiry status: new', { exact: false })
  ).toHaveCount(25);
  expect(linkRequests.map((url) => url.searchParams.get('lead_id'))).toEqual([
    'in.(' +
      rows
        .slice(0, 25)
        .map((row) => row.id)
        .join(',') +
      ')',
  ]);
  expect(await response?.text()).not.toContain('not-for-inbox-project-note');
  await expect(list.getByRole('link').first()).toHaveText(
    'Inquiry 28 <script>not executable</script>'
  );
  await expect(
    list.getByRole('link', { name: 'Inquiry 4', exact: true })
  ).toBeVisible();
  await expect(
    list.getByRole('link', { name: 'Inquiry 3', exact: true })
  ).toHaveCount(0);
  const next = page.getByRole('link', { name: 'Next page' });
  await expect(next).toHaveAttribute('href', '/admin/leads?page=2');
  if (built) {
    await expect(page.locator('astro-dev-toolbar')).toHaveCount(0);
    if (testInfo.project.name.includes('mobile')) await next.tap();
    else await next.click();
  } else {
    // The development-only floating Astro toolbar can overlay pagination on mobile.
    await next.focus();
    await page.keyboard.press('Enter');
  }
  await expect(page).toHaveURL(base + '/admin/leads?page=2');
  await expect(list.getByRole('listitem')).toHaveCount(3);
  await expect(
    list.getByRole('link', { name: 'Open linked project' })
  ).toHaveAttribute('href', '/admin/projects/' + linkedProjects[1].id);
  await expect(
    list.getByText('No linked project', { exact: true })
  ).toHaveCount(2);
  expect(linkRequests.map((url) => url.searchParams.get('limit'))).toEqual([
    '26',
    '4',
  ]);
  expect(linkRequests[1].searchParams.get('lead_id')).toBe(
    'in.(' +
      rows
        .slice(25)
        .map((row) => row.id)
        .join(',') +
      ')'
  );
  expect(writeAttempts).toHaveLength(0);
  await expect(
    list.getByRole('link', { name: 'Inquiry 1', exact: true })
  ).toHaveAttribute('href', '/admin/leads/' + rows[27].id);
  await expect(page.getByRole('link', { name: 'Next page' })).toHaveCount(0);
  await expect(
    page.getByRole('link', { name: 'Previous page' })
  ).toHaveAttribute('href', '/admin/leads');
  expect(leadRequests.map((url) => url.searchParams.get('offset'))).toEqual([
    '0',
    '25',
  ]);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(page.viewportSize()!.width);
});

test('exact request lookup from older page resets pagination and shows only the matching inquiry', async ({
  page,
  context,
}) => {
  mode = 'ready';
  linksMode = 'ready';
  leadRequests.length = 0;
  linkRequests.length = 0;
  writeAttempts.length = 0;
  await context.addCookies([
    { name: 'sb-access-token', value: 'synthetic-admin', url: base },
  ]);
  await page.goto(base + '/admin/leads?page=2');
  await page.getByLabel('Request ID').fill(rows[27].id);
  await page.getByRole('button', { name: 'Find request' }).click();
  await expect(page).toHaveURL(base + '/admin/leads?reference=' + rows[27].id);
  await expect(page.locator('section > ul').getByRole('listitem')).toHaveCount(
    1
  );
  await expect(
    page.getByRole('link', { name: 'Inquiry 1', exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Inquiry pages' })
  ).toHaveCount(0);
  expect(leadRequests.at(-1)?.searchParams.get('id')).toBe('eq.' + rows[27].id);
  expect(leadRequests.at(-1)?.searchParams.get('limit')).toBe('1');
  expect(linkRequests.at(-1)?.searchParams.get('lead_id')).toBe(
    'in.(' + rows[27].id + ')'
  );
  expect(linkRequests.at(-1)?.searchParams.get('limit')).toBe('2');
  await expect(
    page.getByRole('link', { name: 'Open linked project' })
  ).toHaveAttribute('href', '/admin/projects/' + linkedProjects[1].id);
});

test('inquiry pagination access, validation, empty page and outage remain distinct', async ({
  request,
}) => {
  const headers = { Cookie: 'sb-access-token=synthetic-admin' };
  mode = 'ready';
  linksMode = 'ready';
  leadRequests.length = 0;
  linkRequests.length = 0;
  writeAttempts.length = 0;
  expect(
    (
      await request.get(base + '/admin/leads?page=2', { maxRedirects: 0 })
    ).status()
  ).toBe(302);
  expect(
    (
      await request.get(base + '/admin/leads?page=2', {
        headers: { Cookie: 'sb-access-token=synthetic-member' },
        maxRedirects: 0,
      })
    ).status()
  ).toBe(403);
  for (const query of [
    'page=0',
    'page=1&page=2',
    'reference=bad',
    'page=2&reference=' + rows[0].id,
  ]) {
    const response = await request.get(base + '/admin/leads?' + query, {
      headers,
      maxRedirects: 0,
    });
    expect(response.status()).toBe(400);
    expect(response.headers()['cache-control']).toBe('no-store');
  }
  expect(leadRequests).toHaveLength(0);
  expect(linkRequests).toHaveLength(0);
  const empty = await request.get(base + '/admin/leads?page=3', { headers });
  expect(empty.status()).toBe(200);
  expect(await empty.text()).toContain('No inquiries on this page.');
  expect(linkRequests).toHaveLength(0);
  mode = 'down';
  try {
    const down = await request.get(base + '/admin/leads?page=2', { headers });
    expect(down.status()).toBe(503);
    expect(await down.text()).toContain('The inbox could not be loaded.');
  } finally {
    mode = 'ready';
  }
});

test('linked inquiry detail opens the existing project by GET without a creation form or write', async ({
  page,
  context,
  request,
}, testInfo) => {
  mode = 'ready';
  linksMode = 'ready';
  leadRequests.length = 0;
  linkRequests.length = 0;
  writeAttempts.length = 0;
  const inquiry = base + '/admin/leads/' + rows[27].id;
  expect((await request.get(inquiry, { maxRedirects: 0 })).status()).toBe(302);
  expect(
    (
      await request.get(inquiry, {
        headers: { Cookie: 'sb-access-token=synthetic-member' },
        maxRedirects: 0,
      })
    ).status()
  ).toBe(403);
  expect(linkRequests).toHaveLength(0);
  if (testInfo.project.name.includes('mobile'))
    await page.setViewportSize({ width: 390, height: 844 });
  await context.addCookies([
    { name: 'sb-access-token', value: 'synthetic-admin', url: base },
  ]);
  const response = await page.goto(inquiry);
  expect(response?.status()).toBe(200);
  expect(response?.headers()['cache-control']).toBe('no-store');
  expect(response?.headers()['referrer-policy']).toBe('same-origin');
  await expect(page.getByRole('heading', { name: 'Inquiry 1' })).toBeVisible();
  await expect(
    page.getByText('Inquiry status: New', { exact: false })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Create or open project' })
  ).toHaveCount(0);
  const link = page.getByRole('link', { name: 'Open linked project' });
  await expect(link).toHaveAttribute(
    'href',
    '/admin/projects/' + linkedProjects[1].id
  );
  expect(linkRequests).toHaveLength(1);
  if (built) {
    await expect(page.locator('astro-dev-toolbar')).toHaveCount(0);
    if (testInfo.project.name.includes('mobile')) await link.tap();
    else await link.click();
  } else {
    await link.focus();
    await page.keyboard.press('Enter');
  }
  await expect(page).toHaveURL(
    base + '/admin/projects/' + linkedProjects[1].id
  );
  await expect(page.getByRole('heading', { name: 'Inquiry 1' })).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Open original inquiry' })
  ).toHaveAttribute('href', '/admin/leads/' + rows[27].id);
  expect(writeAttempts).toHaveLength(0);
  await page.goto(base + '/admin/leads/' + rows[1].id);
  await expect(
    page.getByText('No linked project', { exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Create or open project' })
  ).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(writeAttempts).toHaveLength(0);
});

test('outage or malformed project associations leave inquiries readable without false absence, links or creation', async ({
  request,
}) => {
  const headers = { Cookie: 'sb-access-token=synthetic-admin' };
  mode = 'ready';
  writeAttempts.length = 0;
  try {
    for (const value of ['down', 'malformed'] as const) {
      linksMode = value;
      const list = await request.get(base + '/admin/leads?page=2', { headers });
      expect(list.status()).toBe(200);
      const html = await list.text();
      expect(html).toContain('Inquiry 1');
      expect(html).toContain('Project link status unavailable');
      expect(html).not.toContain('No linked project');
      expect(html).not.toContain('Open linked project');
      expect(html).not.toContain(linkedProjects[1].id);
      const detail = await request.get(base + '/admin/leads/' + rows[27].id, {
        headers,
      });
      expect(detail.status()).toBe(200);
      const body = await detail.text();
      expect(body).toContain('Synthetic inquiry scope');
      expect(body).toContain('Project link status unavailable');
      expect(body).not.toContain('Create or open project');
      expect(body).not.toContain('Open linked project');
    }
    expect(writeAttempts).toHaveLength(0);
  } finally {
    linksMode = 'ready';
  }
});
