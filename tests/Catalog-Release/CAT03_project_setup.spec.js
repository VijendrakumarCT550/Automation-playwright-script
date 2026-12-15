const { test, expect } = require('@playwright/test');
const { drsEnv, loginSuperAdmin } = require('../drs/utils/drs-ui');
const state = require('../drs/utils/drs-state');
const DATA = require('../drs/drs-data');
const { DrsProjectPage } = require('../drs/pages/DrsProjectPage');
const CAT = require('./cat-data');
const catState = require('./cat-state');

// ===========================================================================
// Catalog-Release — 03. PROJECT SETUP.
//
// MOVED AHEAD OF the site-specific catalog build (round 38 inspection,
// 2026-12-15): the Packages Configurator's Site dropdown only lists sites
// that already have a project under them ("Catalog-01" was invisible there
// right after CAT00 created the bare DRS site - CAT02's first attempt failed
// with "Site has no visible option matching ... Catalog-01"). A project
// must exist first; CAT02 is retried after this stage.
//
// One project per Catalog-Release run, same Solar/Merchant/EPC defaults
// every other suite uses (tests/drs/drs-data.js), same existing SPV (D01
// master, no new one needed). Resumable: a project already recorded for the
// current run is reused, never recreated (a DRS project cannot be deleted).
//
// Cluster/Site is NOT chosen here - createProject()'s own form has no such
// fields (checked against DrsProjectPage.js, 2026-12-15); that happens on
// the Location Configuration step (gotoLocationStep + chooseClusterSite),
// bundled into CAT04's Work Area CSV import, same as every other suite
// (PDS03_work_areas.spec.js's own pattern).
//
// Run:
//   npx cross-env DRS_ENV=dev playwright test --project=catalog-release tests/Catalog-Release/CAT03_project_setup.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();

function newTag() {
  const d = new Date();
  const date = `${String(d.getDate()).padStart(2, '0')}${String(d.getMonth() + 1).padStart(2, '0')}${d.getFullYear()}`;
  const letters = Array.from({ length: 3 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
  return `${date}-${letters}`;
}

test('CAT03. create (or reuse) the current run\'s project', async ({ browser }) => {
  test.setTimeout(5 * 60 * 1000);

  const run = catState.currentRun(ENV);
  if (!run) throw new Error('no Catalog-Release run recorded - run CAT00_site_setup first');
  if (run.project) {
    console.log(`  reusing project ${run.project.name} (${run.project.tag}) -> ${run.project.id}`);
    return;
  }

  const env = state.envRecord(ENV.key);
  expect(env.spv, `DRS masters missing "spv" on ${ENV.key} - run D01_masters first`).toBeTruthy();

  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  try {
    await loginSuperAdmin(page, ENV);
    const projects = new DrsProjectPage(page, ENV.baseUrl);

    const tag = newTag();
    const name = `${run.site}-Solar-${tag}`;
    const res = await projects.createProject({
      name,
      type: DATA.project.type,
      category: DATA.project.category,
      constructionBy: DATA.project.constructionBy,
      spv: DATA.spv,
    });
    expect(res.id, `project create did not return/land an id (HTTP ${res.status}): ${res.body.slice(0, 300)}`).toBeTruthy();
    console.log(`  created ${name} -> ${res.id} (HTTP ${res.status})`);

    catState.patchCurrentRun(ENV, {
      project: { tag, name, id: res.id, cluster: CAT.cluster, site: run.site, spv: DATA.spv, createdAt: new Date().toISOString() },
    });
  } finally {
    await context.close();
  }
});
