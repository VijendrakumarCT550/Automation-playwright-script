const { test } = require('@playwright/test');
const { drsEnv, loginSuperAdmin } = require('../utils/drs-ui');
const PackagesConfiguratorPage = require('../../drs-setting/PackagesConfiguratorPage');

// Round 38 - one-off inspection: CAT02 failed to find "Catalog-01" in the
// Packages Configurator's Site dropdown right after CAT00 created it. Dump
// what IS offered (Project Type -> Solar first) to see if it's a sync delay,
// a missing-project gate, or something else.
const ENV = drsEnv();

test('round38. list Site options in Packages Configurator', async ({ browser }) => {
  test.setTimeout(3 * 60 * 1000);
  const context = await browser.newContext({ viewport: { width: 1700, height: 1100 } });
  const page = await context.newPage();
  try {
    await loginSuperAdmin(page, ENV);
    const pc = new PackagesConfiguratorPage(page, ENV.baseUrl);
    await pc.goto();
    await pc.choose('Project Type', 'Solar');
    const labels = await pc.optionLabels('Site');
    console.log('SITE OPTIONS:', JSON.stringify(labels));
    console.log('Has Catalog-01?', labels.some((l) => /catalog-01/i.test(l)));
  } finally {
    await context.close();
  }
});
