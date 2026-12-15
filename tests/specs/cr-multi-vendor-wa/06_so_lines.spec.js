const { test, expect } = require('@playwright/test');
const { drsEnv, loginSuperAdmin } = require('../../drs/utils/drs-ui');
const state = require('../../drs/utils/drs-state');
const DrsServiceOrderPage = require('../../drs/pages/DrsServiceOrderPage');
const MVG = require('./cr-mvg-data');
const { stateKey, currentProject, saveProject } = require('./cr-mvg-state');

// ===========================================================================
// CR MULTI-VENDOR WA GROUND — 06. SO LINES.
// docs/cr-multi-vendor-wa-ground.md.
//
// Adds each SO's lines (cr-mvg-data.js soLinePlan - derived from
// workAreaPlan, at most 2 sub-activities per line). This stage only adds the
// LINE SHELLS (number/quantity/UOM); 07_so_line_mapping assigns the actual
// sub-activities to each line (a separate DRS screen/step).
//
// Needs 05_so_configuration. Run:
//   npx cross-env DRS_ENV=dev playwright test --project=chromium tests/specs/cr-multi-vendor-wa/06_so_lines.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const STATE_KEY = stateKey(ENV);

test('06. add lines to every SO that needs one', async ({ browser }) => {
  test.setTimeout(20 * 60 * 1000);
  const project = currentProject(ENV);
  expect(project, `no project recorded for ${STATE_KEY} - run 01_project_setup first`).toBeTruthy();
  // Scoped to THIS project, not the shared env record - see
  // 02_vendors_and_service_orders.spec.js's comment on the 2026-11-30 bug.
  const serviceOrders = project.serviceOrders || {};
  const plan = MVG.soLinePlan();

  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  try {
    await loginSuperAdmin(page, ENV);
    const sop = new DrsServiceOrderPage(page, ENV.baseUrl);

    for (const [soKey, lines] of Object.entries(plan)) {
      const so = serviceOrders[soKey];
      expect(so, `no recorded SO "${soKey}" - run 02_vendors_and_service_orders first`).toBeTruthy();
      if (so.linesAdded) {
        console.log(`  ${soKey} (${so.number}): lines already added`);
        continue;
      }
      await sop.gotoList(project.id);
      const res = await sop.addLines(so.number, lines);
      console.log(`  ${soKey} (${so.number}): added ${lines.length} line(s) -> ${res.method} HTTP ${res.status}`);
      expect(res.status, `addLines for ${soKey} (${so.number}) answered ${res.status}: ${res.body.slice(0, 300)}`).toBeLessThan(300);
      serviceOrders[soKey] = { ...so, linesAdded: true, lines };
      project.serviceOrders = serviceOrders;
      saveProject(ENV, project);
    }
  } finally {
    await context.close();
  }
});
