// Optional explicit offline browser proof. Run after installing repo dev dependencies:
// node scripts/proofs/pay001-quote-preview.browser.mjs [local chromium executable]
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import {
  renderSyntheticQuotePreview as render,
  syntheticQuoteFixture as fixture,
} from './pay001-quote-preview.local.mjs';

const browser = await chromium.launch({
  ...(process.argv[2] ? { executablePath: process.argv[2] } : {}),
  args: [
    '--disable-background-networking',
    '--disable-sync',
    '--disable-component-update',
    '--disable-default-apps',
  ],
});
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    offline: true,
  });
  const requests = [];
  await context.route('**/*', (route) => {
    requests.push(route.request().url());
    return route.abort();
  });
  const page = await context.newPage();
  const f = fixture();
  f.rows[0].scope =
    'S'.repeat(3900) +
    '<img src="https://example.invalid/leak" onerror="alert(1)"><script>bad()</script>';
  await page.setContent(await render(f).text());
  assert.equal(await page.locator('.scope').textContent(), f.rows[0].scope);
  assert.equal(await page.locator('img,script,form,button,input,a').count(), 0);
  assert.equal(
    await page.getByText('€3,000.75', { exact: true }).isVisible(),
    true
  );
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth
    ),
    true
  );
  await page.keyboard.press('Tab');
  assert.equal(
    await page.evaluate(() => document.activeElement?.tagName),
    'BODY'
  );
  f.binding.readState = 'restricted';
  await page.setContent(await render(f).text());
  assert.equal(
    await page.getByRole('status').textContent(),
    'Internal quote draft preview is unavailable.'
  );
  assert.equal(await page.locator('.scope,.history').count(), 0);
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth
    ),
    true
  );
  f.session = null;
  await page.setContent(await render(f).text());
  assert.equal(await page.getByRole('status').textContent(), 'Access denied.');
  assert.equal(await page.locator('.scope,.history').count(), 0);
  assert.deepEqual(requests, []);
  await context.close();
  console.log(
    '390px browser proof passed: escaped long text, no overflow/actions, restricted/forbidden states, zero network requests.'
  );
} finally {
  await browser.close();
}
