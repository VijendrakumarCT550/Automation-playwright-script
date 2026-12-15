const { test } = require('@playwright/test');
const { drsEnv, loginSuperAdmin, installWriteGuard } = require('../utils/drs-ui');
const PackagesConfiguratorPage = require('../../drs-setting/PackagesConfiguratorPage');

// ROUND 38 (read-only) — after a "server could not be reached, do NOT retry"
// dialog on "Lock Pulse-Site 06 v2 permanently", checks whether the lock
// actually landed server-side before any further automation touches it.
const ENV = drsEnv();

test('check whether Pulse-Site 06 v2 is locked', async ({ page, context }) => {
  test.setTimeout(2 * 60 * 1000);
  const blocked = [];
  await installWriteGuard(context, ENV, blocked);
  await loginSuperAdmin(page, ENV);
  const pc = new PackagesConfiguratorPage(page, ENV.baseUrl);
  await pc.goto();
  await pc.selectProjectTypeAndSite('Pulse-Site 06');
  const offered = await pc.optionLabels('Catalog version');
  console.log(`  Pulse-Site 06 catalog versions offered: ${JSON.stringify(offered)}`);
  if (blocked.length) console.log(`  blocked (should be empty, read-only check): ${JSON.stringify(blocked)}`);
});
