const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { drsEnv, loginSuperAdmin } = require('../drs/utils/drs-ui');
const state = require('../drs/utils/drs-state');
const MVG = require('./pds-mvg-data');
const { DrsProjectPage, buildLocationCsv, writeCsv } = require('../drs/pages/DrsProjectPage');
const { stateKey, currentProject, saveProject } = require('./pds-mvg-state');

// ===========================================================================
// Pulse+DRS_Smoke — 03. THE 5 WORK AREAS.
//
// Ported from tests/specs/cr-multi-vendor-wa/03_work_areas.spec.js. One
// fresh Work Location under the suite's own project, with 5 Work Areas
// (PDSWA1..PDSWA5), 500 Work Sections each (enough headroom for many
// repeated 9-TC RFI runs over time - the engine permanently consumes one
// section per checkpoint/resubmit). No vendors/SOs/users attached yet.
//
// Needs PDS01_project_setup. Run:
//   npx cross-env DRS_ENV=dev playwright test --project=pulse-drs-smoke tests/Pulse+DRS_Smoke/PDS03_work_areas.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const STATE_KEY = stateKey(ENV);
const SECTIONS_PER_AREA = 500;
const OUT = path.resolve(__dirname, '../../drs-explore/pds-smoke');

const WORK_AREAS = ['PDSWA1', 'PDSWA2', 'PDSWA3', 'PDSWA4', 'PDSWA5'];

test('PDS03. import the 5 Work Areas under a fresh Work Location', async ({ browser }) => {
  test.setTimeout(10 * 60 * 1000);
  const project = currentProject(ENV);
  expect(project, `no project recorded for ${STATE_KEY} - run PDS01_project_setup first`).toBeTruthy();

  if (project.workLocation && (project.workAreas || []).length === WORK_AREAS.length) {
    console.log(`  ${project.name}: Work Areas already imported (${project.workAreas.join(', ')}) under ${project.workLocation}`);
    return;
  }

  const workLocation = project.workLocation || `PDS-Smoke-WL-${project.tag}`;
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  try {
    await loginSuperAdmin(page, ENV);
    const projects = new DrsProjectPage(page, ENV.baseUrl);

    fs.mkdirSync(OUT, { recursive: true });
    const csvPath = writeCsv(
      path.join(OUT, `work-areas-${project.tag}.csv`),
      buildLocationCsv({
        cluster: project.cluster || MVG.cluster,
        site: project.site || MVG.site,
        workLocation,
        workAreas: 0,
        linearAreas: false,
        extraAreas: WORK_AREAS.map((name) => ({ name, sections: SECTIONS_PER_AREA })),
      }),
    );

    await projects.gotoLocationStep(project.id);
    await projects.chooseClusterSite(project.cluster || MVG.cluster, project.site || MVG.site);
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
