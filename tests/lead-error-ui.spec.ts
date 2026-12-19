import { expect, test } from '@playwright/test';

const requestId = 'c5b29f09-13b1-4f3e-b13b-a34333f057ed';

for (const scenario of ['server failure', 'unexpected HTML response']) {
  test(`contact form stays filled after ${scenario}`, async ({ page }) => {
    await page.route('**/api/submit-lead', async (route) => {
      if (scenario === 'server failure') {
        await route.fulfill({
          status: 500,
          headers: { 'X-Request-ID': requestId },
          json: { error: 'Do not expose a server message here' },
        });
      } else {
        await route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: '<html>Unexpected gateway response</html>',
        });
      }
    });

    await page.goto('/et/contact/');
    await page.locator('#toggle-contact-only').click();
    await page.locator('#contactName').fill('Test Client');
    await page.locator('#contactEmail').fill('contact@example.test');
    await page
      .locator('#contactMessage')
      .fill(
        'A synthetic contact request that must remain visible after failure.'
      );

    const dialogPromise = page.waitForEvent('dialog');
    const submit = page.locator('#send-contact-btn').click();
    const dialog = await dialogPromise;
    const message = dialog.message();
    await dialog.accept();
    await submit;

    expect(message).toBe(
      scenario === 'server failure'
        ? `Saatmine ebaõnnestus (${requestId})`
        : 'Saatmine ebaõnnestus'
    );
    await expect(page.locator('#contactEmail')).toHaveValue(
      'contact@example.test'
    );
    await expect(page.locator('#form-success')).toBeHidden();
  });
}
