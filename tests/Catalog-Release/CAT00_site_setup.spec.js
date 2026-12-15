const { test, expect } = require('@playwright/test');
const { drsEnv, loginSuperAdmin } = require('../drs/utils/drs-ui');
const DrsAppSettingsPage = require('../drs/pages/DrsAppSettingsPage');
const CAT = require('./cat-data');
const catState = require('./cat-state');

// ===========================================================================
// Catalog-Release — 00. SITE SETUP.
//
// UNLIKE Pulse+DRS_Smoke's PDS00 (found-or-created once), this suite creates
// a NEW site every run: "Catalog-01", then "Catalog-02", ... (app owner,
// 2026-12-15 - the version-lock/override/sub-version feature under test
// mutates catalog state irreversibly, so a run can't safely reuse a prior
// run's site). Picks the next free "Catalog-NN" by scanning the cluster's
// existing sites, creates it, and records it as the new CURRENT run in
// cat-state.js - every later Catalog-Release stage reads that run's site via
// catState.currentRun(ENV).
//
// Run:
//   npx cross-env DRS_ENV=dev playwright test --project=catalog-release tests/Catalog-Release/CAT00_site_setup.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();

test('CAT00. a fresh Catalog-Release Site is created under its cluster and recorded as the current run', async ({ browser }) => {
  test.setTimeout(5 * 60 * 1000);
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  try {
    await loginSuperAdmin(page, ENV);
    const settings = new DrsAppSettingsPage(page, ENV.baseUrl);

    const existing = await settings.listSitesUnderCluster(CAT.cluster);
    const siteName = CAT.nextSiteName(existing);
    console.log(`  existing sites under ${CAT.cluster}: ${existing.join(', ') || '(none)'}`);
    console.log(`  next Catalog-Release site: ${siteName}`);

    expect(await settings.siteExists(CAT.cluster, siteName), `${siteName} already exists - counter logic picked a used name`).toBe(false);

    const res = await settings.createSite(CAT.cluster, siteName);
    console.log(`  create site -> HTTP ${res.status} ${res.body.slice(0, 200)}`);
    expect(res.status, `site create answered ${res.status}: ${res.body.slice(0, 300)}`).toBeLessThan(300);
    expect(await settings.siteExists(CAT.cluster, siteName), 'site not in the tree after create').toBe(true);

    catState.saveRun(ENV, { site: siteName, createdAt: new Date().toISOString() });
    console.log(`  site created and recorded as the current run: ${CAT.cluster} -> ${siteName}`);
  } finally {
    await context.close();
  }
});
