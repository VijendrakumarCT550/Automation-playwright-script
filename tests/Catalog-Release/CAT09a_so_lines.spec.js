const { test, expect } = require('@playwright/test');
const { drsEnv, loginSuperAdmin } = require('../drs/utils/drs-ui');
const DrsServiceOrderPage = require('../drs/pages/DrsServiceOrderPage');
const catState = require('./cat-state');

// ===========================================================================
// Catalog-Release — 09a. SO LINES (line SHELLS only).
//
// Needed to generate a WMC (app owner, 2026-12-15: "we need to generate
// WMC"). Adds line shells to this run's one SO, GROUPED TWO SUB-ACTIVITIES
// PER LINE (app owner's own instruction: "in group of two sub activity SO
// line mapping perform"), mirroring Pulse+DRS_Smoke's pds-mvg-data.js
// soLinePlan() exactly (lineNumber/serviceItemNo step 10, quantity/actualQty
// 100, priceUnit 1, uom 'EA') - only the SCOPE is this run's own: every
// sub-activity of OUR OWN reserved codes (CAT01/CAT02's codes), never the
// whole accumulated "All sites" chain other suites/runs have built onto the
// same shared catalog.
//
// This stage only adds the LINE SHELLS; CAT09b_so_line_mapping assigns the
// actual sub-activities to each line (a separate DRS screen/step) - same
// split as PDS06/PDS07.
//
// Needs CAT01/CAT02 (catalogs locked) and CAT08 (the run's SO). Run:
//   npx cross-env DRS_ENV=dev playwright test --project=catalog-release tests/Catalog-Release/CAT09a_so_lines.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();

// Every sub-activity of this run's OWN codes, combo-by-combo (all-site then
// site, Civil then Electrical) so a line's pair never straddles two catalog
// versions - each combo yields 8 sub-activities (2 codes x 2 activities x 2
// sub-activities), an even count, so pairing never splits across combos.
function buildLinePlan(run) {
  const combos = [
    { version: run.allSiteCatalog.label, codes: run.allSiteCatalog.codes },
    { version: run.siteCatalog.label, codes: run.siteCatalog.codes },
  ];
  const subs = [];
  for (const combo of combos) {
    for (const pkg of ['Civil', 'Electrical']) {
      for (const code of combo.codes[pkg]) {
        for (const a of [1, 2]) {
          for (const s of [1, 2]) {
            subs.push({ version: combo.version, name: `${code}.${a}.${s} Sub Activity` });
          }
        }
      }
    }
  }
  const lines = [];
  for (let i = 0; i < subs.length; i += 2) {
    const pair = subs.slice(i, i + 2);
    lines.push({
      lineNumber: (lines.length + 1) * 10,
      serviceItemNo: (lines.length + 1) * 10,
      quantity: 100, actualQty: 100, priceUnit: 1, uom: 'EA',
      version: pair[0].version,
      subActivities: pair.map((p) => p.name),
    });
  }
  return lines;
}

test('CAT09a. add line shells to the run\'s SO, grouped 2 sub-activities per line', async ({ browser }) => {
  test.setTimeout(20 * 60 * 1000);
  const run = catState.currentRun(ENV);
  expect(run, 'no Catalog-Release run recorded - run CAT00 first').toBeTruthy();
  expect(run.serviceOrder, 'no SO recorded - run CAT08 first').toBeTruthy();
  expect(run.allSiteCatalog && run.allSiteCatalog.status === 'locked', 'all-site catalog not locked - run CAT01 first').toBe(true);
  expect(run.siteCatalog && run.siteCatalog.status === 'locked', 'site catalog not locked - run CAT02 first').toBe(true);

  if (run.soLines && run.soLines.linesAdded) {
    console.log(`  SO ${run.serviceOrder.number}: lines already added (${run.soLines.lines.length})`);
    return;
  }

  const plan = buildLinePlan(run);
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  try {
    await loginSuperAdmin(page, ENV);
    const sop = new DrsServiceOrderPage(page, ENV.baseUrl);
    await sop.gotoList(run.project.id);
    const res = await sop.addLines(run.serviceOrder.number, plan);
    console.log(`  SO ${run.serviceOrder.number}: added ${plan.length} line(s) -> ${res.method} HTTP ${res.status}`);
    expect(res.status, `addLines answered ${res.status}: ${res.body.slice(0, 300)}`).toBeLessThan(300);

    catState.patchCurrentRun(ENV, { soLines: { linesAdded: true, lines: plan } });
  } finally {
    await context.close();
  }
});
