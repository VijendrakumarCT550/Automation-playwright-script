const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { drsEnv, loginSuperAdmin } = require('../drs/utils/drs-ui');
const { DrsProjectPage, buildLocationCsv, writeCsv } = require('../drs/pages/DrsProjectPage');
const CAT = require('./cat-data');
const catState = require('./cat-state');

// ===========================================================================
// Catalog-Release — 04. THE 16 WORK AREAS.
//
// One fresh Work Location under the current run's project, 16 Work Areas
// (WA01..WA16 - cat-data.js's `workAreaCatalogMap`), 500 Work Sections each
// (same headroom convention as every other suite).
//
// THIS is the step that sets the project's Cluster/Site (Location
// Configuration) - round 38/39 finding, 2026-12-15: the Packages
// Configurator's Site dropdown only lists a site once a project has this
// step committed, not merely once the bare project record exists (CAT02's
// site-catalog build failed twice before this was understood - once right
// after CAT00's site creation, once again right after CAT03's bare project
// creation). CAT02 is retried after this stage.
//
// Needs CAT03_project_setup. Run:
//   npx cross-env DRS_ENV=dev playwright test --project=catalog-release tests/Catalog-Release/CAT04_work_areas.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const SECTIONS_PER_AREA = 500;
const OUT = path.resolve(__dirname, '../../drs-explore/catalog-release');
const WORK_AREAS = Object.keys(CAT.workAreaCatalogMap);

test('CAT04. import the 16 Work Areas under a fresh Work Location', async ({ browser }) => {
  test.setTimeout(10 * 60 * 1000);

  const run = catState.currentRun(ENV);
  if (!run) throw new Error('no Catalog-Release run recorded - run CAT00_site_setup first');
  expect(run.project, `no project recorded for this run - run CAT03_project_setup first`).toBeTruthy();

  if (run.workLocation && (run.workAreas || []).length === WORK_AREAS.length) {
    console.log(`  ${run.project.name}: Work Areas already imported (${run.workAreas.join(', ')}) under ${run.workLocation}`);
    return;
  }

  const workLocation = run.workLocation || `${run.site}-WL-${run.project.tag}`;
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  try {
    await loginSuperAdmin(page, ENV);
    const projects = new DrsProjectPage(page, ENV.baseUrl);

    fs.mkdirSync(OUT, { recursive: true });
    const csvPath = writeCsv(
      path.join(OUT, `work-areas-${run.project.tag}.csv`),
      buildLocationCsv({
        cluster: CAT.cluster,
        site: run.site,
        workLocation,
        workAreas: 0,
        linearAreas: false,
        extraAreas: WORK_AREAS.map((name) => ({ name, sections: SECTIONS_PER_AREA })),
      }),
    );

    await projects.gotoLocationStep(run.project.id);
    await projects.chooseClusterSite(CAT.cluster, run.site);
    const res = await projects.importCsv(csvPath);
    console.log(`  import -> HTTP ${res.status}: ${res.body.slice(0, 200)}`);
    expect(res.status, `import answered ${res.status}: ${res.body.slice(0, 300)}`).toBeLessThan(300);

    await projects.gotoLocationStep(run.project.id);
    const wl = projects.treeItem(workLocation, 1);
    await wl.waitFor({ state: 'visible', timeout: 30000 });
    if ((await wl.getAttribute('aria-expanded')) !== 'true') { await wl.click(); await page.waitForTimeout(1500); }
    for (const wa of WORK_AREAS) {
      await expect(projects.treeItem(wa, 2), `${wa} not in the tree after import`).toBeVisible({ timeout: 30000 });
    }

    catState.patchCurrentRun(ENV, { workLocation, workAreas: WORK_AREAS, sectionsPerArea: SECTIONS_PER_AREA });
    console.log(`  ${run.project.name}: imported ${WORK_AREAS.join(', ')} (${SECTIONS_PER_AREA} sections each) under ${workLocation}`);
  } finally {
    await context.close();
  }
});
