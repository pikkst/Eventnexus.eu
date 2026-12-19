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
