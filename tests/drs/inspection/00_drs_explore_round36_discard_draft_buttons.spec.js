const { test } = require('@playwright/test');
const { drsEnv, loginSuperAdmin } = require('../utils/drs-ui');
const PackagesConfiguratorPage = require('../../drs-setting/PackagesConfiguratorPage');

// Round 36 - one-off inspection: find the Discard-draft control so we can
// discard the wrongly-sourced "All sites v4" draft (app owner, 2026-12-15:
// drafted from "All sites v2" by mistake, should have been "All sites v1";
// user explicitly authorized discarding it). Never used Discard before -
// dump every visible button name on the open draft's page before acting.
const ENV = drsEnv();

test('round36. list buttons on the All sites v4 draft', async ({ browser }) => {
  test.setTimeout(3 * 60 * 1000);
  const context = await browser.newContext({ viewport: { width: 1700, height: 1100 } });
  const page = await context.newPage();
  try {
    await loginSuperAdmin(page, ENV);
    const pc = new PackagesConfiguratorPage(page, ENV.baseUrl);
    await pc.goto();
    await pc.selectProjectTypeAndSite('All sites');
    await pc.chooseVersion('All sites v4');
    const buttons = await page.getByRole('button').all();
    const names = [];
    for (const b of buttons) names.push((await b.textContent())?.trim());
    console.log('BUTTONS:', JSON.stringify(names.filter(Boolean)));
  } finally {
    await context.close();
  }
});
