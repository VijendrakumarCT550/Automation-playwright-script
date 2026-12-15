const { test, expect } = require('@playwright/test');
const { drsEnv, loginSuperAdmin } = require('../drs/utils/drs-ui');
const { DrsProjectPage } = require('../drs/pages/DrsProjectPage');
const MVG = require('./pds-mvg-data');
const { stateKey, currentProject, saveProject } = require('./pds-mvg-state');

// ===========================================================================
// Pulse+DRS_Smoke — 04. PIN EACH WORK AREA TO ITS CATALOG VERSION.
//
// Ported from tests/specs/cr-multi-vendor-wa/04_pin_catalog_version.spec.js.
// An imported Work Area carries no catalog version until pinned, and SO
// Configuration/the RFI/NC create forms only offer a Work Area that has one.
// All 5 Work Areas pin to the SAME dedicated version cr-multi-vendor-wa
// already uses (pds-mvg-data.js `catalogVersion`, "Pulse-Site 06 v3") - a
// shared DRS master, not bound to one project.
//
// PINS ARE PERMANENT ONCE SET - a Work Area pinned to the wrong version can
// never be repinned, only abandoned.
//
// Sub-versions: the tree badge reads the resolved sub-version
// ("Pulse-Site 06 v3.1"), not the bare label a pin is made with - never
// exact-string compare.
//
// Needs PDS03_work_areas. Run:
//   npx cross-env DRS_ENV=dev playwright test --project=pulse-drs-smoke tests/Pulse+DRS_Smoke/PDS04_pin_catalog_version.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const STATE_KEY = stateKey(ENV);

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const onMainVersion = (badge, label) => badge === label || new RegExp(`^${escapeRegExp(label)}\\.\\d+$`).test(badge);

test('PDS04. pin every Work Area to the default catalog version', async ({ browser }) => {
  test.setTimeout(10 * 60 * 1000);
  const project = currentProject(ENV);
  expect(project, `no project recorded for ${STATE_KEY} - run PDS01_project_setup first`).toBeTruthy();
  expect(project.workAreas && project.workAreas.length, `no Work Areas recorded - run PDS03_work_areas first`).toBeTruthy();

  const label = MVG.catalogVersion;
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  try {
    await loginSuperAdmin(page, ENV);
    const projects = new DrsProjectPage(page, ENV.baseUrl);

    await projects.gotoLocationStep(project.id);
    const wl = projects.treeItem(project.workLocation, 1);
    await wl.waitFor({ state: 'visible', timeout: 30000 });
    if ((await wl.getAttribute('aria-expanded')) !== 'true') { await wl.click(); await page.waitForTimeout(1000); }

    let changed = 0;
    for (const wa of project.workAreas) {
      const current = await projects.workAreaVersionBadge(wa, { label: true });
      if (onMainVersion(current, label)) {
        console.log(`  ${wa}: already ${current || label}`);
        continue;
      }
      expect(current, `${wa} is already pinned to "${current}", planned "${label}" - not changing a pin`).toBe('');
      const res = await projects.pinWorkAreaVersion(project.workLocation, wa, label.match(/v\d+$/)[0], label);
      console.log(`  ${wa}: ${res.method} -> HTTP ${res.status}`);
      expect(res.status, `pin for ${wa}: ${res.body.slice(0, 300)}`).toBeLessThan(300);
      changed += 1;
      await projects.collapseWorkArea(wa);
    }
    console.log(`  pinned ${changed} Work Area(s)`);

    await projects.gotoLocationStep(project.id);
    const wl2 = projects.treeItem(project.workLocation, 1);
    await wl2.waitFor({ state: 'visible', timeout: 30000 });
    if ((await wl2.getAttribute('aria-expanded')) !== 'true') { await wl2.click(); await page.waitForTimeout(1500); }
    const pinned = {};
    for (const wa of project.workAreas) {
      const badge = await projects.workAreaVersionBadge(wa, { label: true });
      expect(onMainVersion(badge, label), `${wa}: tree shows "${badge}" after pinning ${label}`).toBe(true);
      pinned[wa] = badge;
    }
    saveProject(ENV, { ...project, pinned, catalogVersion: label });
  } finally {
    await context.close();
  }
});
