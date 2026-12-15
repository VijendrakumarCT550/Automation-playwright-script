const { test, expect } = require('@playwright/test');
const { drsEnv, loginSuperAdmin } = require('../drs/utils/drs-ui');
const DrsSoConfigPage = require('../drs/pages/DrsSoConfigPage');
const MVG = require('./pds-mvg-data');
const { stateKey, currentProject } = require('./pds-mvg-state');

// ===========================================================================
// Pulse+DRS_Smoke — 05. SO CONFIGURATION.
//
// Ported from tests/specs/cr-multi-vendor-wa/05_so_configuration.spec.js.
// Per Work Area, per package, maps the standard activities (pds-mvg-data.js
// `activities`) onto this suite's own SOs per `workAreaPlan`. One cell = one
// SO, so a package with TWO competing SOs on the same WA splits that
// package's 4 standard activities 2/2 between them ('first' =
// activities[0,1], 'second' = activities[2,3]); a single-SO package ('all')
// gets every activity.
//
// Uses the same BULK EDIT primitives tests/drs/setup/D05_so_configuration
// .spec.js already proved (select cells -> assign SO -> Save), just with
// per-WA/per-SO selection instead of D05's one-SO-per-whole-package.
//
// Needs PDS04_pin_catalog_version. Run:
//   npx cross-env DRS_ENV=dev playwright test --project=pulse-drs-smoke tests/Pulse+DRS_Smoke/PDS05_so_configuration.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const STATE_KEY = stateKey(ENV);
const VERSION = MVG.catalogVersion;

const HALF = { all: (list) => list, first: (list) => list.slice(0, 2), second: (list) => list.slice(2, 4) };

test('PDS05. map every Work Area\'s SO Configuration per the suite\'s plan', async ({ browser }) => {
  test.setTimeout(30 * 60 * 1000);
  const project = currentProject(ENV);
  expect(project, `no project recorded for ${STATE_KEY} - run PDS01_project_setup first`).toBeTruthy();
  // Service Orders are scoped to THIS project (not the shared env record).
  const serviceOrders = project.serviceOrders || {};
  expect(Object.keys(serviceOrders).length, 'no Service Orders recorded on this project - run PDS02_vendors_and_service_orders first').toBeGreaterThan(0);

  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  await loginSuperAdmin(page, ENV);
  const soc = new DrsSoConfigPage(page, ENV.baseUrl);
  try {
    for (const wa of project.workAreas) {
      const plan = MVG.workAreaPlan[wa];
      expect(plan, `no SO Configuration plan for ${wa} in pds-mvg-data.js`).toBeTruthy();
      const byPkg = new Map();
      for (const entry of plan) {
        if (!byPkg.has(entry.pkg)) byPkg.set(entry.pkg, []);
        byPkg.get(entry.pkg).push(entry);
      }

      let opened = false;
      for (const [pkg, entries] of byPkg) {
        const activities = MVG.activities[pkg];
        const tag = `${wa} / ${pkg}`;
        if (opened) await soc.choosePackage(pkg);
        else {
          await soc.open(project.id, { workLocation: project.workLocation, version: VERSION, workAreas: [wa], pkg });
          opened = true;
        }
        await soc.bulkMode();
        const before = await soc.readMatrix([wa]);
        expect(before.columns, `${wa} is not a column on ${VERSION} / ${pkg}`).toContain(wa);
        for (const a of activities) expect(before.rows.map((r) => r.activity), `${tag}: activity "${a}" is not in the matrix`).toContain(a);

        let toSet = 0;
        for (const entry of entries) {
          const soNumber = serviceOrders[entry.so].number;
          const wanted = new Set(HALF[entry.activities](activities));
          const boxes = before.rows
            .filter((r) => wanted.has(r.activity))
            .map((r) => r.cells[before.columns.indexOf(wa)])
            .filter((cell) => !cell.value.startsWith(soNumber))
            .map((cell) => cell.box);
          if (boxes.length) {
            await soc.selectCells(boxes);
            await soc.assignSelected(soNumber);
            await soc.deselectAll();
            toSet += boxes.length;
          }
          console.log(`  ${tag}: ${entry.so} (${soNumber}) <- ${[...wanted].join(', ')}`);
        }
        console.log(`  ${tag}: ${toSet} cell(s) changed`);

        if (toSet) {
          const res = await soc.save();
          expect(res.status, `SO Configuration save (${tag}) answered ${res.status}: ${res.body.slice(0, 300)}`).toBeLessThan(300);
          await soc.open(project.id, { workLocation: project.workLocation, version: VERSION, workAreas: [wa], pkg });
          opened = true;
          await soc.bulkMode();
        }
        const after = toSet ? await soc.readMatrix([wa]) : before;
        for (const entry of entries) {
          const soNumber = serviceOrders[entry.so].number;
          const wanted = HALF[entry.activities](activities);
          for (const a of wanted) {
            const row = after.rows.find((r) => r.activity === a);
            const v = row.cells[after.columns.indexOf(wa)].value;
            expect(v.startsWith(soNumber), `${tag}: "${a}" reads "${v}", expected ${soNumber} (${entry.so})`).toBe(true);
          }
        }
      }
    }
  } finally {
    await context.close();
  }
});
