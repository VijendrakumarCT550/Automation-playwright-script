const { test, expect } = require('@playwright/test');
const { drsEnv, loginSuperAdmin } = require('../../drs/utils/drs-ui');
const state = require('../../drs/utils/drs-state');
const DATA = require('../../drs/drs-data');
const { DrsProjectPage } = require('../../drs/pages/DrsProjectPage');
const { currentProject, saveProject } = require('./cr-mvg-state');

// ===========================================================================
// CR MULTI-VENDOR WA GROUND — 01. PROJECT SETUP.
// docs/cr-multi-vendor-wa-ground.md.
//
// A FRESH, DEDICATED DRS project for this ground - never the project the
// Pulse integration suite (tests/integration/IN0x) already runs on. Kept
// completely isolated from tests/drs/setup's D01-D06 state (drs-setup.json's
// "<DRS_ENV>" key, which drsIntegrationProfile() reads as "the newest ready
// project") by recording under its OWN env key, "<DRS_ENV>-cr-mvg" - so this
// CR's project can never be picked up by, or interfere with, that pipeline.
//
// This spec only creates the project record itself (Solar / Merchant / EPC,
// the existing SPV/cluster/site - no new masters needed, D01 already made
// them). Vendors, SOs, Work Areas and users are separate, later specs in this
// folder (one spec per feature step, per the golden rule).
//
// RESUMABLE: a project already recorded for this CR is reused, never
// recreated (a DRS project cannot be deleted).
//
// Run: npx cross-env DRS_ENV=dev playwright test --project=drs tests/specs/cr-multi-vendor-wa/01_project_setup.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();

function newTag() {
  const d = new Date();
  const date = `${String(d.getDate()).padStart(2, '0')}${String(d.getMonth() + 1).padStart(2, '0')}${d.getFullYear()}`;
  const letters = Array.from({ length: 3 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
  return `${date}-${letters}`;
}

test('01. create (or reuse) the dedicated project for the multi-vendor WA ground', async ({ browser }) => {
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
    const name = `CR-MVG-Solar-${tag}`;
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
      cluster: DATA.cluster, site: DATA.site, spv: DATA.spv,
      createdAt: new Date().toISOString(),
    });
  } finally {
    await context.close();
  }
});
