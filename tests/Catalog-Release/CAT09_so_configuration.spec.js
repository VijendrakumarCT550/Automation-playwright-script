const { test, expect } = require('@playwright/test');
const { drsEnv, loginSuperAdmin } = require('../drs/utils/drs-ui');
const DrsSoConfigPage = require('../drs/pages/DrsSoConfigPage');
const CAT = require('./cat-data');
const catState = require('./cat-state');

// ===========================================================================
// Catalog-Release — 09. SO CONFIGURATION (full coverage, one vendor).
//
// Found necessary (app owner, 2026-12-15, "have you performed SO mapping
// against new SO?"): CAT07's WAM attempt for CI/CM consistently failed to
// show a place card for the Work Location, even with a bare Service Order
// already on the project - a vendor's place only renders once their SO is
// actually CONFIGURED (mapped to at least one Work Area/activity), not
// merely created. Since this ground has only ONE vendor/SO (no competition
// to split activities between, unlike Pulse+DRS_Smoke's multi-vendor model),
// every activity of both packages, on every catalog-mapped Work Area
// (WA01-10), is assigned to our one SO - full coverage, no splitting.
// WA11-16 have no catalog pinned, so SO Configuration has nothing to map
// there (CAT05's own plan - left as is).
//
// Grouped by catalog VERSION (SO Configuration's matrix is opened per
// version): All-Sites v4 covers WA01,02,05,06,09; Catalog-01 v1 covers
// WA03,04,07,08,10 (cat-data.js workAreaCatalogMap).
//
// Needs CAT05_pin_catalog_versions, CAT08_service_order. Run:
//   npx cross-env DRS_ENV=dev playwright test --project=catalog-release tests/Catalog-Release/CAT09_so_configuration.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const PACKAGES = ['Civil', 'Electrical'];

test('CAT09. map every catalog-mapped Work Area\'s activities to the one SO', async ({ browser }) => {
  test.setTimeout(30 * 60 * 1000);

  const run = catState.currentRun(ENV);
  expect(run, 'no Catalog-Release run recorded - run CAT00_site_setup first').toBeTruthy();
  expect(run.serviceOrder, 'no Service Order recorded - run CAT08_service_order first').toBeTruthy();
  expect(run.pinned, 'no pinned Work Areas recorded - run CAT05_pin_catalog_versions first').toBeTruthy();

  const soNumber = run.serviceOrder.number;
  const groups = {
    [run.allSiteCatalog.label]: Object.entries(CAT.workAreaCatalogMap).filter(([, v]) => v === 'all-site').map(([wa]) => wa),
    [run.siteCatalog.label]: Object.entries(CAT.workAreaCatalogMap).filter(([, v]) => v === 'site').map(([wa]) => wa),
  };

  const context = await browser.newContext({ viewport: { width: 1700, height: 1100 } });
  const page = await context.newPage();
  await loginSuperAdmin(page, ENV);
  const soc = new DrsSoConfigPage(page, ENV.baseUrl);
  const configured = { ...(run.soConfigured || {}) };
  try {
    for (const [version, workAreas] of Object.entries(groups)) {
      let opened = false;
      for (const pkg of PACKAGES) {
        const tag = `${version} / ${pkg}`;
        const doneKey = `${version}|${pkg}`;
        if (configured[doneKey]) {
          console.log(`  ${tag}: already configured`);
          continue;
        }

        if (opened) await soc.choosePackage(pkg);
        else {
          await soc.open(run.project.id, { workLocation: run.workLocation, version, workAreas, pkg });
          opened = true;
        }
        await soc.bulkMode();
        const before = await soc.readMatrix(workAreas);
        for (const wa of workAreas) expect(before.columns, `${wa} is not a column on ${tag}`).toContain(wa);

        const boxes = [];
        for (const row of before.rows) {
          for (const col of workAreas) {
            const cell = row.cells[before.columns.indexOf(col)];
            if (!cell.value.startsWith(soNumber)) boxes.push(cell.box);
          }
        }
        console.log(`  ${tag}: ${boxes.length} cell(s) to assign across ${before.rows.length} activities x ${workAreas.length} Work Area(s)`);

        if (boxes.length) {
          await soc.selectCells(boxes);
          await soc.assignSelected(soNumber);
          await soc.deselectAll();
          const res = await soc.save();
          expect(res.status, `SO Configuration save (${tag}) answered ${res.status}: ${res.body.slice(0, 300)}`).toBeLessThan(300);
          await soc.open(run.project.id, { workLocation: run.workLocation, version, workAreas, pkg });
          opened = true;
          await soc.bulkMode();
        }

        const after = boxes.length ? await soc.readMatrix(workAreas) : before;
        for (const row of after.rows) {
          for (const col of workAreas) {
            const cell = row.cells[after.columns.indexOf(col)];
            expect(cell.value.startsWith(soNumber), `${tag}: "${row.activity}" / ${col} should read ${soNumber}, reads "${cell.value}"`).toBe(true);
          }
        }
        configured[doneKey] = true;
        catState.patchCurrentRun(ENV, { soConfigured: configured });
      }
    }
    console.log(`\n  SO Configuration done for ${Object.keys(configured).length} (version, package) pair(s)`);
  } finally {
    await context.close();
  }
});
