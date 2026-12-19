import { expect, test } from '@playwright/test';

const localizedCopy = {
  en: 'official parcel data',
  et: 'ametlikke katastriandmeid',
  ru: 'официальные кадастровые данные',
  de: 'amtliche Katasterdaten',
  fi: 'viralliset kiinteistörekisteritiedot',
};

for (const [locale, copy] of Object.entries(localizedCopy)) {
  test(`Krunditark is listed on the ${locale} homepage and work page`, async ({
    page,
  }) => {
    for (const [path, section] of [
      [`/${locale}/`, '#work'],
      [`/${locale}/work/`, '#categories'],
    ]) {
      const response = await page.goto(path);
      expect(response?.ok()).toBe(true);
      const portfolio = page.locator(section);
      await expect(
        portfolio.getByRole('heading', { name: 'Krunditark', exact: true })
      ).toBeVisible();
      await expect(portfolio.getByText(copy, { exact: false })).toBeVisible();
      await expect(
        portfolio.locator('a[href="https://krunditark.ee/"]')
      ).toBeVisible();
      await expect(
        portfolio.getByRole('heading', { name: 'Rootwise', exact: true })
      ).toBeVisible();
    }
  });
}
