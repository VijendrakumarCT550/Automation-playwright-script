const { test } = require('@playwright/test');
const { drsEnv, loginSuperAdmin, installWriteGuard } = require('../utils/drs-ui');
const state = require('../utils/drs-state');
const { DrsProjectPage } = require('../pages/DrsProjectPage');

// ROUND 40 (read-only) — is an already-pinned Work Area's Catalog version field
// editable, or permanently locked? Checking before deciding whether to re-pin
// the CR multi-vendor WA ground's 5 Work Areas (already pinned to "All sites
// v1") to the new "Pulse-Site 06 v3", or abandon them for fresh ones.
const ENV = drsEnv();

test('is a pinned Work Area\'s Catalog version field editable?', async ({ page, context }) => {
  test.setTimeout(3 * 60 * 1000);
  const blocked = [];
  await installWriteGuard(context, ENV, blocked);
  await loginSuperAdmin(page, ENV);

  const key = `${ENV.key}-cr-mvg`;
  const project = (state.envRecord(key).projects || [])[0];
  const projects = new DrsProjectPage(page, ENV.baseUrl);
  await projects.gotoLocationStep(project.id);
  const wl = projects.treeItem(project.workLocation, 1);
  await wl.waitFor({ state: 'visible', timeout: 30000 });
  if ((await wl.getAttribute('aria-expanded')) !== 'true') { await wl.click(); await page.waitForTimeout(1000); }
  await projects.selectWorkArea(project.workAreas[0]);

  const field = page.getByRole('combobox', { name: /catalog version/i }).first();
  const disabled = await field.isDisabled().catch(() => null);
  const placeholder = await field.getAttribute('placeholder').catch(() => null);
  const value = (await field.inputValue().catch(() => '')) || (await field.innerText().catch(() => ''));
  console.log(`  ${project.workAreas[0]}: Catalog version field - disabled=${disabled}, placeholder="${placeholder}", value="${value}"`);
  if (blocked.length) console.log(`  blocked (should be empty): ${JSON.stringify(blocked)}`);
});
