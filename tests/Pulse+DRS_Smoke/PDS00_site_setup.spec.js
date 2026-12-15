const { test, expect } = require('@playwright/test');
const { drsEnv, loginSuperAdmin } = require('../drs/utils/drs-ui');
const DrsAppSettingsPage = require('../drs/pages/DrsAppSettingsPage');
const MVG = require('./pds-mvg-data');

// ===========================================================================
// Pulse+DRS_Smoke — 00. SITE SETUP.
//
// Creates this suite's OWN dedicated DRS Site ("Pulse-Site 01" under the
// existing "Rajasthan" cluster - pds-mvg-data.js), found-or-created once (a
// Site has no edit/delete). This is deliberately separate from the main
// pipeline's own fixed site (tests/drs/drs-data.js `site`, "Pulse-Site 06" on
// drs-dev) and from cr-multi-vendor-wa's own ground.
//
// Why a dedicated site (app owner, 2026-12-14): cr-multi-vendor-wa pinned its
// Work Areas to "Pulse-Site 06 v3" - a catalog version under the SHARED
// "Pulse-Site 06" site - and that version's Civil activities were later
// renamed in place by the app owner's own manual testing of the new Package
// Configurator catalog-versioning CR (renames change a locked version in
// place, reaching every RFI/NC - see docs brief). Any catalog version under a
// real, shared site stays exposed to that kind of edit at any time. This
// suite's own site keeps its catalog build fully out of that blast radius.
//
// Needs nothing (D01 masters already proved the "Rajasthan" cluster exists).
// Run:
//   npx cross-env DRS_ENV=dev playwright test --project=pulse-drs-smoke tests/Pulse+DRS_Smoke/PDS00_site_setup.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();

test('PDS00. the dedicated Pulse+DRS_Smoke Site exists under its cluster (found or created once)', async ({ browser }) => {
  test.setTimeout(5 * 60 * 1000);
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  try {
    await loginSuperAdmin(page, ENV);
    const settings = new DrsAppSettingsPage(page, ENV.baseUrl);

    if (await settings.siteExists(MVG.cluster, MVG.site)) {
      console.log(`  site already exists: ${MVG.cluster} -> ${MVG.site}`);
      return;
    }
    const res = await settings.createSite(MVG.cluster, MVG.site);
    console.log(`  create site -> HTTP ${res.status} ${res.body.slice(0, 200)}`);
    expect(res.status, `site create answered ${res.status}: ${res.body.slice(0, 300)}`).toBeLessThan(300);
    expect(await settings.siteExists(MVG.cluster, MVG.site), 'site not in the tree after create').toBe(true);
    console.log(`  site created: ${MVG.cluster} -> ${MVG.site}`);
  } finally {
    await context.close();
  }
});
