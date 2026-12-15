const { test, expect } = require('@playwright/test');
const { drsEnv, loginSuperAdmin } = require('../drs/utils/drs-ui');
const state = require('../drs/utils/drs-state');
const DATA = require('../drs/drs-data');
const { DrsProjectPage } = require('../drs/pages/DrsProjectPage');
const MVG = require('./pds-mvg-data');
const { currentProject, saveProject } = require('./pds-mvg-state');

// ===========================================================================
// Pulse+DRS_Smoke — 01. PROJECT SETUP.
//
// Ported from tests/specs/cr-multi-vendor-wa/01_project_setup.spec.js (same
// proven model), 2026-12-14, per the Golden Rule's smoke tier: this suite
// runs the full chain fresh from DRS project creation through Pulse RFI/NC
// flows, independent of cr-multi-vendor-wa's own ground.
//
// A FRESH, DEDICATED DRS project for THIS suite - never cr-multi-vendor-wa's
// own project, nor the main integration pipeline's (tests/drs/setup D01-D06).
// Kept isolated by recording under its OWN env key, "<DRS_ENV>-pds-smoke"
// (pds-mvg-state.js) - so this suite's project can never be picked up by, or
// interfere with, either of the others.
//
// This spec only creates the project record itself (Solar / Merchant / EPC,
// the existing SPV - no new SPV master needed, D01 already made it). Cluster/
// site are this suite's OWN dedicated ones (PDS00_site_setup). Vendors, SOs,
// Work Areas and users are separate, later stages in this folder (one stage
// per feature step, per the golden rule).
//
// RESUMABLE: a project already recorded for this suite is reused, never
// recreated (a DRS project cannot be deleted) - "fresh project per full run"
// means the FIRST run of the chain creates one; later runs against the same
// un-abandoned project continue adding to it, exactly like cr-multi-vendor-wa.
//
// Run: npx cross-env DRS_ENV=dev playwright test --project=pulse-drs-smoke tests/Pulse+DRS_Smoke/PDS01_project_setup.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();

function newTag() {
  const d = new Date();
  const date = `${String(d.getDate()).padStart(2, '0')}${String(d.getMonth() + 1).padStart(2, '0')}${d.getFullYear()}`;
  const letters = Array.from({ length: 3 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
  return `${date}-${letters}`;
}

test('PDS01. create (or reuse) the dedicated Pulse+DRS_Smoke project', async ({ browser }) => {
  test.setTimeout(5 * 60 * 1000);

  const existing = currentProject(ENV);
  if (existing) {
    console.log(`  reusing project ${existing.name} (${existing.tag}) -> ${existing.id}`);
    return;
  }

  const env = state.envRecord(ENV.key);
  for (const k of ['spv', 'cluster', 'site']) {
    expect(env[k], `DRS masters missing "${k}" on ${ENV.key} - run D01_masters first`).toBeTruthy();
  }

  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  try {
    await loginSuperAdmin(page, ENV);
    const projects = new DrsProjectPage(page, ENV.baseUrl);

    const tag = newTag();
    const name = `PDS-Smoke-Solar-${tag}`;
    const res = await projects.createProject({
      name,
      type: DATA.project.type,
      category: DATA.project.category,
      constructionBy: DATA.project.constructionBy,
      spv: DATA.spv,
    });
    expect(res.id, `project create did not return/land an id (HTTP ${res.status}): ${res.body.slice(0, 300)}`).toBeTruthy();
    console.log(`  created ${name} -> ${res.id} (HTTP ${res.status})`);

    saveProject(ENV, {
      tag, name, id: res.id,
      cluster: MVG.cluster, site: MVG.site, spv: DATA.spv,
      createdAt: new Date().toISOString(),
    });
  } finally {
    await context.close();
  }
});
