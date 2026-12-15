const { test, expect } = require('../config/test-base');
const { loginAsUser } = require('../utils/helpers');
const { openReport, pickFirstOption, SO_MAPPING_FIELDS } = require('../utils/reports-flow');
const GROUND = require('../fixtures/pulse-smoke/so-mapping-ground.json');

// ===========================================================================
// Pulse-Smoke, Stage 5 — SO MAPPING REPORT CHECK.
//
// Downloads the SO mapping report for each Work Location this chain uses, and
// checks it per PACKAGE (Civil / Electrical) rather than as one undivided
// list — the two packages at a Work Location each carry their OWN Service
// Order, even where both land on the same vendor (app owner, 2026-12-09):
//   S05b   Civil=4810023149  Electrical=4810023552
//   A-06c  Civil=4810024058  Electrical=4810025226
// both vendor 270319 - M S Chouhan Infraventures Pvt Ltd (GROUND.vendor).
//
// SCOPE, per the app owner (2026-12-09): this is NOT a full audit of every
// mapped row. The only thing that can actually BLOCK the RFI/NC flow is a
// package with NO Service Order mapped at all - that is the one thing this
// stage hard-fails on. Whether the mapped vendor/SO matches GROUND above is
// informational only (logged per row), to catch a mismatch EARLY and loudly
// without stopping a chain that can still create RFI/NC just fine against
// whatever vendor is actually mapped. A dedicated DRS-side mapping check (and
// its Pulse-report visibility) is planned separately, not built yet - this
// stage's `so-mapping-ground.json` fixture is the stored reference it will
// use once it exists.
//
// READ-ONLY: this does not change any mapping, only reports on what is
// already there. Fixing a mismatch is a Pulse+DRS_Smoke concern (app owner,
// 2026-12-09), not this folder's.
//
// NOT serial: each Work Location's check is independent (its own fresh
// session, no shared state) - one failing must not skip the other's check.
// ===========================================================================

const PACKAGES = ['Civil', 'Electrical'];
const workLocationField = SO_MAPPING_FIELDS.find((f) => f.key === 'workLocation');

test.describe('Pulse-Smoke Stage 5 - SO mapping report, per-package prerequisite check', () => {
  for (const workLocation of Object.keys(GROUND.workLocations)) {
    test(`${workLocation}: every package used by this chain has a Service Order mapped`, async ({ browser }) => {
      test.setTimeout(3 * 60 * 1000);
      const context = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
      const page = await context.newPage();
      const dashboard = await loginAsUser(page, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);

      const reports = await openReport(dashboard, page, 'SO mapping report');
      await reports.openFilter();
      const picked = await pickFirstOption(reports, workLocationField.locator(reports), workLocation);
      expect(picked, `Work Location filter should have picked "${workLocation}"`).toBe(workLocation);
      await reports.clickApply();
      const total = await reports.waitForRealTotalCount();

      const { rowCount, rows, headers, emptyReport } = await reports.downloadAndParse(`ps05_so_mapping_${workLocation}`);
      console.log(`\n${workLocation}: Total Count=${total}, downloaded rowCount=${rowCount}, emptyReport=${emptyReport}`);

      expect(emptyReport ? 0 : rowCount, `${workLocation} should have at least one SO mapping row`).toBeGreaterThan(0);
      expect(rowCount, `${workLocation}: downloaded row count should equal Total Count`).toBe(total);
      for (const col of ['Package', 'Service Order', 'Vendor', 'Work Area', 'Activity']) {
        expect(headers, `${workLocation}: downloaded report should have a "${col}" column`).toContain(col);
      }

      const blockers = [];
      for (const pkg of PACKAGES) {
        const pkgRows = rows.filter((r) => String(r.Package || '').trim() === pkg);
        console.log(`\n  ${workLocation} / ${pkg}: ${pkgRows.length} mapped row(s)`);
        if (!pkgRows.length) {
          blockers.push(`${workLocation}/${pkg}: no SO mapping rows at all - RFI/NC creation for this package will be blocked`);
          continue;
        }

        const unmapped = pkgRows.filter((r) => !String(r['Service Order'] || '').trim());
        if (unmapped.length) {
          blockers.push(`${workLocation}/${pkg}: ${unmapped.length} activity row(s) with NO Service Order mapped`);
          for (const u of unmapped) console.log(`    [BLOCKER - no SO] ${JSON.stringify(u)}`);
        }

        // Informational only, per the app owner: does the mapped vendor/SO match
        // the stored reference ground? Logged, never asserted.
        const expected = GROUND.workLocations[workLocation][pkg];
        const offGround = pkgRows.filter((r) =>
          String(r['Service Order'] || '').trim() !== expected.serviceOrder ||
          !String(r.Vendor || '').toUpperCase().includes(GROUND.vendor.split(' ').slice(0, 2).join(' ').toUpperCase())
        );
        console.log(
          `    expected: SO ${expected.serviceOrder}, vendor "${GROUND.vendor}" - ` +
          `${pkgRows.length - offGround.length}/${pkgRows.length} row(s) match`
        );
        if (offGround.length) {
          console.log(`    [info - off reference ground, flow is NOT blocked by this] ${offGround.length} row(s), e.g.:`);
          for (const r of offGround.slice(0, 5)) {
            console.log(`      Work Area=${r['Work Area']} Activity=${r.Activity} SO=${r['Service Order']} Vendor=${r.Vendor}`);
          }
        }
      }

      expect(blockers, `${workLocation}: no package used by this chain should be left with zero Service Order mapped`).toEqual([]);
      await context.close();
    });
  }
});

// ===========================================================================
// Pulse-Smoke, stage 5b — PER-SO BLOCK (Work Area) COVERAGE.
//
// App owner, 2026-12-09, from the live /so-mapping screen (screenshots): each
// of the 4 Service Orders above covers BL01 through BL20 (and beyond) at its
// own Work Location, for BOTH Civil and Electrical activities. This downloads
// the SO mapping report filtered by Work Location + Service Order TOGETHER
// (one download per SO, 4 total) and confirms BL01-BL20 all appear mapped -
// the minimum block range this chain's RFI/NC flow may draw from. Extra work
// areas beyond BL20 (or Road1/Road2 etc) are fine and not checked here.
// ===========================================================================
const serviceOrderField = SO_MAPPING_FIELDS.find((f) => f.key === 'serviceOrder');
const EXPECTED_BLOCKS = Array.from({ length: 20 }, (_, i) => `BL${String(i + 1).padStart(2, '0')}`);

const SO_COMBOS = Object.entries(GROUND.workLocations).flatMap(([workLocation, byPackage]) =>
  Object.entries(byPackage).map(([pkg, { serviceOrder }]) => ({ workLocation, pkg, serviceOrder }))
);

test.describe('Pulse-Smoke stage 5b - SO mapping report, BL01-BL20 coverage per Service Order', () => {
  for (const { workLocation, pkg, serviceOrder } of SO_COMBOS) {
    test(`${workLocation} / ${pkg} (SO ${serviceOrder}): BL01-BL20 all mapped`, async ({ browser }) => {
      test.setTimeout(3 * 60 * 1000);
      const context = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
      const page = await context.newPage();
      const dashboard = await loginAsUser(page, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);

      const reports = await openReport(dashboard, page, 'SO mapping report');
      await reports.openFilter();
      const pickedWL = await pickFirstOption(reports, workLocationField.locator(reports), workLocation);
      expect(pickedWL, `Work Location filter should have picked "${workLocation}"`).toBe(workLocation);
      const pickedSO = await pickFirstOption(reports, serviceOrderField.locator(reports), serviceOrder);
      expect(pickedSO, `Service Order filter should have picked an option containing "${serviceOrder}"`).toContain(serviceOrder);
      await reports.clickApply();
      const total = await reports.waitForRealTotalCount();

      const { rowCount, rows, emptyReport } = await reports.downloadAndParse(`ps05b_so_${workLocation}_${pkg}_${serviceOrder}`);
      console.log(`\n${workLocation} / ${pkg} (SO ${serviceOrder}): Total Count=${total}, downloaded rowCount=${rowCount}`);
      expect(emptyReport ? 0 : rowCount, `${workLocation} / ${pkg} (SO ${serviceOrder}) should have at least one mapped row`).toBeGreaterThan(0);
      expect(rowCount, `${workLocation} / ${pkg} (SO ${serviceOrder}): downloaded row count should equal Total Count`).toBe(total);

      const areas = new Set(rows.map((r) => String(r['Work Area'] || '').trim()));
      const missing = EXPECTED_BLOCKS.filter((bl) => !areas.has(bl));
      console.log(`  Work Areas mapped (${areas.size}): ${[...areas].sort().join(', ')}`);
      if (missing.length) console.log(`  [MISSING] ${missing.join(', ')}`);

      expect(missing, `${workLocation} / ${pkg} (SO ${serviceOrder}): BL01-BL20 should all be mapped`).toEqual([]);
      await context.close();
    });
  }
});
