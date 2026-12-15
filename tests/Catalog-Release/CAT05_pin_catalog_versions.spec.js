const { test, expect } = require('@playwright/test');
const { drsEnv, loginSuperAdmin } = require('../drs/utils/drs-ui');
const { DrsProjectPage } = require('../drs/pages/DrsProjectPage');
const CAT = require('./cat-data');
const catState = require('./cat-state');

// ===========================================================================
// Catalog-Release — 05. PIN EACH MAPPED WORK AREA TO ITS CATALOG.
//
// cat-data.js's `workAreaCatalogMap` decides, per Work Area:
//   'all-site' -> the All-Sites version CAT01 built+locked (run.allSiteCatalog)
//   'site'     -> the site-specific version CAT02 built+locked (run.siteCatalog)
//   null       -> left UNPINNED on purpose (WA11-16: WA11/12 for the
//                 visibility-without-mapping edge case, WA13-16 reserved for
//                 the manual-override specs, which pin/move them explicitly
//                 as part of what they're testing).
//
// PINS ARE PERMANENT ONCE SET (same as every other suite's pin stage) - a
// Work Area pinned to the wrong version can never be repinned, only
// abandoned. Resumable: a Work Area already on its planned version (main OR
// a sub-version of it) is left alone; one already pinned to something ELSE
// throws rather than silently skip or repin.
//
// Needs CAT01_all_site_catalog, CAT02_site_catalog, CAT04_work_areas. Run:
//   npx cross-env DRS_ENV=dev playwright test --project=catalog-release tests/Catalog-Release/CAT05_pin_catalog_versions.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const onMainVersion = (badge, label) => badge === label || new RegExp(`^${escapeRegExp(label)}\\.\\d+$`).test(badge);

test('CAT05. pin every mapped Work Area to its planned catalog version', async ({ browser }) => {
  test.setTimeout(10 * 60 * 1000);

  const run = catState.currentRun(ENV);
  expect(run, 'no Catalog-Release run recorded - run CAT00_site_setup first').toBeTruthy();
  expect(run.workAreas && run.workAreas.length, 'no Work Areas recorded - run CAT04_work_areas first').toBeTruthy();
  expect(run.allSiteCatalog && run.allSiteCatalog.status === 'locked', 'All-Sites catalog not locked yet - run CAT01 first').toBe(true);
  expect(run.siteCatalog && run.siteCatalog.status === 'locked', 'site catalog not locked yet - run CAT02 first').toBe(true);

  const labelFor = { 'all-site': run.allSiteCatalog.label, site: run.siteCatalog.label };
  const planned = Object.entries(CAT.workAreaCatalogMap).filter(([, v]) => v !== null);

  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  try {
    await loginSuperAdmin(page, ENV);
    const projects = new DrsProjectPage(page, ENV.baseUrl);

    await projects.gotoLocationStep(run.project.id);
    const wl = projects.treeItem(run.workLocation, 1);
    await wl.waitFor({ state: 'visible', timeout: 30000 });
    if ((await wl.getAttribute('aria-expanded')) !== 'true') { await wl.click(); await page.waitForTimeout(1000); }

    let changed = 0;
    for (const [wa, scope] of planned) {
      const label = labelFor[scope];
      const current = await projects.workAreaVersionBadge(wa, { label: true });
      if (onMainVersion(current, label)) {
        console.log(`  ${wa}: already ${current || label}`);
        continue;
      }
      expect(current, `${wa} is already pinned to "${current}", planned "${label}" - not changing a pin`).toBe('');
      const res = await projects.pinWorkAreaVersion(run.workLocation, wa, label.match(/v\d+$/)[0], label);
      console.log(`  ${wa}: ${res.method} -> HTTP ${res.status}`);
      expect(res.status, `pin for ${wa}: ${res.body.slice(0, 300)}`).toBeLessThan(300);
      changed += 1;
      await projects.collapseWorkArea(wa);
    }
    console.log(`  pinned ${changed} Work Area(s)`);

    await projects.gotoLocationStep(run.project.id);
    const wl2 = projects.treeItem(run.workLocation, 1);
    await wl2.waitFor({ state: 'visible', timeout: 30000 });
    if ((await wl2.getAttribute('aria-expanded')) !== 'true') { await wl2.click(); await page.waitForTimeout(1500); }
    const pinned = {};
    for (const [wa, scope] of planned) {
      const label = labelFor[scope];
      const badge = await projects.workAreaVersionBadge(wa, { label: true });
      expect(onMainVersion(badge, label), `${wa}: tree shows "${badge}" after pinning ${label}`).toBe(true);
      pinned[wa] = badge;
    }
    catState.patchCurrentRun(ENV, { pinned });
  } finally {
    await context.close();
  }
});
