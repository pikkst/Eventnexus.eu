import { expect, test } from '@playwright/test';

test('admin entry renders and protects the workspace before sign-in', async ({
  page,
}) => {
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/login\/?$/);
  await expect(
    page.getByRole('heading', { name: 'Admin sign-in' })
  ).toBeVisible();

  const response = await page.request.post('/api/admin/auth/login', {
    form: { email: 'admin@example.test' },
    maxRedirects: 0,
    headers: { Origin: new URL(page.url()).origin },
  });
  expect(response.status()).toBe(303);
  expect(response.headers().location).toBe(
    '/admin/login?error=invalid_request'
  );
  expect(response.headers()['set-cookie']).toBeUndefined();
});

test('inbox rejects anonymous access before displaying any result', async ({
  page,
}) => {
  const response = await page.request.get('/admin/leads?reference=invalid', {
    maxRedirects: 0,
  });
  expect(response.status()).toBe(302);
  expect(response.headers().location).toBe('/admin/login');
  expect(response.headers()['cache-control']).toBe('no-store');
  expect(await response.text()).toBe('');
});

test('inquiry detail redirects signed-out visitors without caching or disclosing data', async ({
  page,
}) => {
  const response = await page.request.get(
    '/admin/leads/c5b29f09-13b1-4f3e-b13b-a34333f057ed',
    { maxRedirects: 0 }
  );
  expect(response.status()).toBe(302);
  expect(response.headers().location).toBe('/admin/login');
  expect(response.headers()['cache-control']).toBe('no-store');
  expect(await response.text()).toBe('');
});
