const { test, expect } = require('@playwright/test');
const { drsEnv, loginSuperAdmin } = require('../utils/drs-ui');
const PackagesConfiguratorPage = require('../../drs-setting/PackagesConfiguratorPage');

// Round 37 - one-off action, user-authorized (2026-12-15): discard the
// wrongly-sourced "All sites v4" draft (drafted from "All sites v2" instead
// of "All sites v1" - app owner wants the All-sites root built from v1 so
// the resulting PC/QC/PE/QE codes stay a clean, easy-to-follow root set).
const ENV = drsEnv();

test('round37. discard the All sites v4 draft', async ({ browser }) => {
  test.setTimeout(3 * 60 * 1000);
  const context = await browser.newContext({ viewport: { width: 1700, height: 1100 } });
  const page = await context.newPage();
  try {
    await loginSuperAdmin(page, ENV);
    const pc = new PackagesConfiguratorPage(page, ENV.baseUrl);
    await pc.goto();
    await pc.selectProjectTypeAndSite('All sites');
    await pc.chooseVersion('All sites v4');
    await expect(page.getByRole('button', { name: 'Discard draft' })).toBeVisible({ timeout: 15000 });
    await page.getByRole('button', { name: 'Discard draft' }).click();
    // Expect a confirmation dialog, same shape as lockVersion's.
    const dialog = page.getByRole('dialog');
    await dialog.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
    if (await dialog.isVisible().catch(() => false)) {
      const html = await dialog.evaluate((el) => el.outerHTML);
      console.log('DIALOG:', html.slice(0, 800));
      const confirmBtn = dialog.getByRole('button', { name: /discard/i }).last();
      await confirmBtn.click();
    }
    await page.waitForTimeout(2000);
    const labels = await pc.optionLabels('Catalog version');
    console.log('VERSIONS AFTER DISCARD:', JSON.stringify(labels));
    expect(labels.some((l) => /All sites v4/i.test(l)), 'All sites v4 still listed after discard').toBe(false);
  } finally {
    await context.close();
  }
});
