const { test, expect } = require('@playwright/test');
const { drsEnv, loginSuperAdmin } = require('../utils/drs-ui');
const PackagesConfiguratorPage = require('../../drs-setting/PackagesConfiguratorPage');
const catState = require('../../Catalog-Release/cat-state');

// ROUND 43 — Release 1 "renaming" family (package-configurator-sub-versions-
// brief.md: "A rename changes the current (sub-)version IN PLACE and makes no
// new version at all"). Before writing a real spec: how does the UI actually
// let you rename a node on a LOCKED version, and does the badge really stay
// put? Uses Catalog-Release's OWN site-specific catalog ("Catalog-02 v1",
// isolated to our own test site - NOT the shared "All sites" chain) so a
// real write here has the smallest possible blast radius, and renames the
// node BACK to its original name at the end so the ground is left clean for
// CAT10/CAT11's RFI/NC specs (which reference these sub-activity names by
// their ORIGINAL text).
const ENV = drsEnv();

test('renaming a locked catalog node: how, and does the version badge move?', async ({ page }) => {
  test.setTimeout(5 * 60 * 1000);
  const run = catState.currentRun(ENV);
  expect(run.siteCatalog && run.siteCatalog.status === 'locked', 'Catalog-Release site catalog not locked').toBe(true);

  const SITE = run.site;
  const LABEL = run.siteCatalog.label; // e.g. "Catalog-02 v1"
  const CODE = run.siteCatalog.codes.Civil[0]; // e.g. "PC10"
  const NODE = `${CODE}.1.1 Sub Activity`;
  const RENAMED = `${NODE} RENAMED-R43`;

  await loginSuperAdmin(page, ENV);
  const pc = new PackagesConfiguratorPage(page, ENV.baseUrl);
  await pc.goto();
  await pc.selectProjectTypeAndSite(SITE);
  await pc.chooseVersion(LABEL);

  const lockedBanner = await pc.isLockedVersion();
  console.log(`  "${LABEL}": isLockedVersion() = ${lockedBanner}`);

  await pc.expand(`${CODE} Sub Package`);
  await pc.expand(`${CODE}.1 Activity`);
  await pc.select(NODE);

  const panel = pc.editPanel();
  const panelVisible = await panel.isVisible().catch(() => false);
  console.log(`  edit panel visible on a locked version: ${panelVisible}`);

  // Dump every visible textbox/label in the panel, before touching anything.
  const nameBox = panel.getByRole('textbox').first();
  const nameBefore = await nameBox.inputValue().catch(() => null);
  const saveBtn = panel.getByRole('button', { name: 'Save', exact: true });
  const saveDisabled = await saveBtn.isDisabled().catch(() => null);
  console.log(`  name field value: "${nameBefore}", Save disabled: ${saveDisabled}`);

  // Dump full panel text so any change-log/reason prompt or locked-field
  // notice is visible even if untargeted by a specific locator.
  const panelText = (await panel.innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 600);
  console.log(`  panel text: "${panelText}"`);

  if (saveDisabled) {
    console.log('  Save is disabled on a locked version - renaming may need a different trigger (edit icon / kebab menu). Stopping here, no write attempted.');
    return;
  }

  // ---- attempt the real rename ----
  await nameBox.fill(RENAMED);
  const response = page.waitForResponse(
    (r) => ['POST', 'PUT', 'PATCH'].includes(r.request().method()) && /\/api\/v1\//.test(r.url()),
    { timeout: 20000 },
  ).catch(() => null);
  await saveBtn.click();
  const res = await response;
  if (res) console.log(`  save -> ${res.request().method()} HTTP ${res.status()} ${(await res.text().catch(() => '')).slice(0, 200)}`);
  await page.waitForTimeout(1500);

  const renamedNodeVisible = await pc.hasSoon(RENAMED, 8000);
  const oldNodeStillThere = await pc.has(NODE);
  console.log(`  tree shows "${RENAMED}": ${renamedNodeVisible}; still shows old name "${NODE}": ${oldNodeStillThere}`);

  // Re-check the version label/badge offered for this site - should be
  // UNCHANGED (no new sub-version) per the brief.
  await pc.goto();
  await pc.selectProjectTypeAndSite(SITE);
  const offered = await pc.optionLabels('Catalog version');
  console.log(`  versions offered for "${SITE}" after the rename: ${JSON.stringify(offered)}`);

  // ---- rename back, to leave the ground clean ----
  await pc.chooseVersion(LABEL);
  await pc.expand(`${CODE} Sub Package`);
  await pc.expand(`${CODE}.1 Activity`);
  await pc.select(RENAMED);
  const panel2 = pc.editPanel();
  await panel2.getByRole('textbox').first().fill(NODE);
  await panel2.getByRole('button', { name: 'Save', exact: true }).click();
  await page.waitForTimeout(1500);
  const restored = await pc.hasSoon(NODE, 8000);
  console.log(`  renamed back to "${NODE}": ${restored}`);
});
