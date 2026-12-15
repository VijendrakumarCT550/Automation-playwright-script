const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { drsEnv, loginSuperAdmin } = require('../../drs/utils/drs-ui');
const state = require('../../drs/utils/drs-state');
const DATA = require('../../drs/drs-data');
const { DrsProjectPage, buildLocationCsv, writeCsv } = require('../../drs/pages/DrsProjectPage');
const { stateKey, currentProject, saveProject } = require('./cr-mvg-state');

// ===========================================================================
// CR MULTI-VENDOR WA GROUND — 03. THE 5 WORK AREAS.
// docs/cr-multi-vendor-wa-ground.md §3.
//
// One fresh Work Location under the CR's own project, with 5 Work Areas
// (MVGWA1..MVGWA5 = doc's "WA n".."WA n+4"), 500 Work Sections each (app
// owner, 2026-11-28: enough headroom for many repeated 9-TC RFI runs over
// time - the engine permanently consumes one section per checkpoint/resubmit).
// No vendors/SOs/users attached yet - that is pinning (already done, §2),
// WAM and the matrix runs themselves, all later specs.
//
// Needs 01_project_setup. Run:
//   npx cross-env DRS_ENV=dev playwright test --project=chromium tests/specs/cr-multi-vendor-wa/03_work_areas.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const STATE_KEY = stateKey(ENV);
const SECTIONS_PER_AREA = 500;
const OUT = path.resolve(__dirname, '../../../drs-explore/cr-mvg');

// doc's "WA n".."WA n+4", named distinctly from every other naming scheme in
// the suite (BL<nn>, WA<nn> onboarding, BL<nn> AS-v<n>/S-v<n> catalog areas).
const WORK_AREAS = ['MVGWA1', 'MVGWA2', 'MVGWA3', 'MVGWA4', 'MVGWA5'];

test('03. import the 5 Work Areas under a fresh Work Location', async ({ browser }) => {
  test.setTimeout(10 * 60 * 1000);
  const project = currentProject(ENV);
  expect(project, `no project recorded for ${STATE_KEY} - run 01_project_setup first`).toBeTruthy();

  if (project.workLocation && (project.workAreas || []).length === WORK_AREAS.length) {
    console.log(`  ${project.name}: Work Areas already imported (${project.workAreas.join(', ')}) under ${project.workLocation}`);
    return;
  }

  const workLocation = project.workLocation || `CR-MVG-WL-${project.tag}`;
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  try {
    await loginSuperAdmin(page, ENV);
    const projects = new DrsProjectPage(page, ENV.baseUrl);

    fs.mkdirSync(OUT, { recursive: true });
    const csvPath = writeCsv(
      path.join(OUT, `work-areas-${project.tag}.csv`),
      buildLocationCsv({
        cluster: project.cluster || DATA.cluster,
        site: project.site || DATA.site,
        workLocation,
        workAreas: 0,
        linearAreas: false,
        extraAreas: WORK_AREAS.map((name) => ({ name, sections: SECTIONS_PER_AREA })),
      }),
    );

    await projects.gotoLocationStep(project.id);
    await projects.chooseClusterSite(project.cluster || DATA.cluster, project.site || DATA.site);
    const res = await projects.importCsv(csvPath);
    console.log(`  import -> HTTP ${res.status}: ${res.body.slice(0, 200)}`);
    expect(res.status, `import answered ${res.status}: ${res.body.slice(0, 300)}`).toBeLessThan(300);

    await projects.gotoLocationStep(project.id);
    const wl = projects.treeItem(workLocation, 1);
    await wl.waitFor({ state: 'visible', timeout: 30000 });
    if ((await wl.getAttribute('aria-expanded')) !== 'true') { await wl.click(); await page.waitForTimeout(1500); }
    for (const wa of WORK_AREAS) {
      await expect(projects.treeItem(wa, 2), `${wa} not in the tree after import`).toBeVisible({ timeout: 30000 });
    }

    saveProject(ENV, { ...project, workLocation, workAreas: WORK_AREAS, sectionsPerArea: SECTIONS_PER_AREA });
    console.log(`  ${project.name}: imported ${WORK_AREAS.join(', ')} (${SECTIONS_PER_AREA} sections each) under ${workLocation}`);
  } finally {
    await context.close();
  }
});
