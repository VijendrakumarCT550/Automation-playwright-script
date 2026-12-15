const { test, expect } = require('../config/test-base');
const { loginAsFlowUser } = require('../utils/helpers');
const { deleteAllByFilter } = require('../utils/request-delete');

// ===========================================================================
// Pulse-Smoke, Stage 4 — CLEAN GROUND. Deletes EVERY RFI and NC at S05b,
// before anything else in the chain creates a single record there — this
// chain's RFI/NC flow and every other feature stage that reuses S05b's same
// few Work Areas run after run (SO mapping, WAM, dashboard, etc).
//
// *** DELETES EVERY RFI/NC AT S05b, NOT JUST RECORDS THIS CHAIN CREATED. ***
// App owner's own instruction for this suite, 2026-12-09: start the RFI/NC
// flow from zero so no stale record (an exhausted Work Section, a lingering
// draft that blocks a Work Section, etc.) throws a validation error partway
// through a later stage.
//
// A-06c DELIBERATELY EXCLUDED (app owner, 2026-12-10): every A-06c-based
// Pulse-Smoke stage (PS11-21, PS22/23's multi-role ground) already picks its
// own FRESH, never-reused Work Area there (BL02, BL03, ...) — none of them
// depend on A-06c being wiped first. Wiping it anyway would destroy PS22's
// fixed multi-role users' 32 seeded records (and PS23's dashboard ground)
// every single chain run, forcing a full ~2-3h reseed each time the whole
// suite runs — this chain is expected to run 2-3x/day after a deployment, so
// that cost needs to be paid once, not every run. Item 13's own "dashboard
// record ground setup" stage, when built, owns resetting whatever specific
// A-06c ground IT needs — not this one.
// ===========================================================================
test.describe.configure({ mode: 'serial' });

const WORK_LOCATIONS = ['S05b'];
const TILES = ['pending-with-others', 'approved'];

test.describe('Pulse-Smoke Stage 4 - Clean S05b ground', () => {
  test(`delete every RFI and NC at ${WORK_LOCATIONS.join(' / ')}`, async ({ browser }) => {
    test.setTimeout(60 * 60 * 1000);
    expect(process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD, 'ADMIN_EMAIL / ADMIN_PASSWORD must be set in .env').toBeTruthy();

    const context = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
    const page = await context.newPage();
    await loginAsFlowUser(page, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD, { navigateToMyTasks: false });

    const totals = {};
    for (const workLocation of WORK_LOCATIONS) {
      let rfiDeleted = 0;
      let ncDeleted = 0;
      for (const tile of TILES) {
        rfiDeleted += await deleteAllByFilter(page, 'rfi', tile, { workLocation }, { note: (m) => console.log(`  [${workLocation}/rfi/${tile}] ${m}`) });
        ncDeleted += await deleteAllByFilter(page, 'nc', tile, { workLocation }, { note: (m) => console.log(`  [${workLocation}/nc/${tile}] ${m}`) });
      }
      totals[workLocation] = { rfiDeleted, ncDeleted };
      console.log(`\n${workLocation} cleared: ${rfiDeleted} RFI(s), ${ncDeleted} NC(s) deleted.`);
    }

    await context.close();

    console.log('\n--- Pulse-Smoke PS02 totals ---');
    for (const [workLocation, t] of Object.entries(totals)) {
      console.log(`  ${workLocation}: ${t.rfiDeleted} RFI(s), ${t.ncDeleted} NC(s)`);
    }
  });
});
