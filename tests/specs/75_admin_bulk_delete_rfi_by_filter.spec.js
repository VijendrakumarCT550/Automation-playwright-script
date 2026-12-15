const { test, expect } = require('@playwright/test');
const { loginAsFlowUser } = require('../utils/helpers');
const { deleteAllByFilter, describeFilter } = require('../utils/request-delete');

// ===========================================================================
// MAINTENANCE UTILITY, not coverage — Super Admin bulk-deletes every RFI
// matching FILTER_DATA below, across the tiles in TILES.
// ===========================================================================
// This is the NAMED EXCEPTION request-delete.js's deleteAllByFilter documents
// (app owner, 2026-11-25/26): the standing rule everywhere else in this suite
// is "delete only the records a run created itself" (app owner, 2026-11-05)
// — this file exists for the one case that rule doesn't cover, ground
// hygiene. A heavily-used location/area/activity can accumulate thousands of
// historical RFIs and run out of usable (checkpoint, Work Section)
// combinations entirely — confirmed live more than once on Wind ground
// (WTG-Mandvi/MP738, WTG-Khavda/KH 52) — and clearing the backlog is the only
// way back to a workable state.
//
// *** DELETES EVERY RFI MATCHING FILTER_DATA, ON EVERY TILE IN TILES — NOT
// JUST RECORDS THIS SUITE CREATED. *** Never run this without being
// deliberate about the filter: AT LEAST ONE field below must be non-null
// (checked below), so a run that forgot to fill anything in fails loudly
// instead of matching — and deleting — the entire deployment's RFIs.
//
// EDIT FILTER_DATA BELOW before running, the same way RFI_DATA is edited in
// 02_rfi_ci.spec.js — null (or leave a key out) for "don't filter on this",
// a bare string for one value, or an ARRAY for several (e.g. workArea:
// ['MP738', 'MP758'] deletes RFIs at EITHER area).
//
// The dialog CASCADES some fields (a dependent one reads "Select X first"
// until its prerequisite is chosen: workArea needs workLocation, subPackage
// needs package, subActivity needs activity) — set the prerequisite too if
// you want the dependent field to actually narrow anything; a dependent
// value given without its prerequisite is silently a no-op for that one
// field (see request-delete.js's applyFilter).
//
// Usage:
//   $env:PULSE_ENV="dev"
//   npx playwright test tests/specs/75_admin_bulk_delete_rfi_by_filter.spec.js --project=chromium --workers=1
// ===========================================================================
test.describe.configure({ mode: 'serial' });

// ---- EDIT THIS before running --------------------------------------------
const FILTER_DATA = {
  cluster:              null,
  site:                 null,
  projectType:          null,
  workLocation:         'WTG-Mandvi',
  workArea:             null,          // e.g. ['MP738', 'MP758'] for several
  package:              null,
  subPackage:           null,
  activity:             null,
  subActivity:          null,
  workSection:          null,
};

// Which tiles to sweep — an RFI is deletable from either; the Filter dialog
// does not persist across a tab switch, so each tile needs its own pass.
const TILES = ['pending-with-others', 'approved'];
// ---------------------------------------------------------------------------

let context, page;
const findings = [];
function note(msg) { findings.push(msg); console.log(`  ${msg}`); }

test.beforeAll(async ({ browser }) => {
  test.setTimeout(5 * 60 * 1000);
  const hasAnyFilter = Object.values(FILTER_DATA).some(
    (v) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0)
  );
  expect(
    hasAnyFilter,
    'FILTER_DATA has no field set — this is a destructive, deployment-wide delete-by-filter ' +
    'utility and will not run unfiltered. Fill in at least one field before running.'
  ).toBeTruthy();
  expect(process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD, 'ADMIN_EMAIL / ADMIN_PASSWORD must be set in .env').toBeTruthy();

  context = await browser.newContext();
  page = await context.newPage();
  await loginAsFlowUser(page, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD, { navigateToMyTasks: false });

  console.log(
    `\n=== Bulk-deleting EVERY RFI matching ${describeFilter(FILTER_DATA)}, on ${process.env.BASE_URL} ===\n` +
    `    tiles: ${TILES.join(', ')}\n` +
    `    *** this deletes ALL matching RFIs, not just ones this suite created ***\n`
  );
});

test.afterAll(async () => {
  console.log('\n--- bulk-delete findings ---');
  for (const f of findings) console.log(`  ${f}`);
  if (context) await context.close();
});

test('delete every RFI matching FILTER_DATA, across its tiles', async () => {
  test.setTimeout(60 * 60 * 1000);
  let grandTotal = 0;
  for (const tile of TILES) {
    const deleted = await deleteAllByFilter(page, 'rfi', tile, FILTER_DATA, { note });
    note(`${tile}: deleted ${deleted} RFI(s)`);
    grandTotal += deleted;
  }
  note(`TOTAL: ${grandTotal} RFI(s) deleted`);
  expect(grandTotal, 'at least the run should complete without throwing, even if 0 were found').toBeGreaterThanOrEqual(0);
});
