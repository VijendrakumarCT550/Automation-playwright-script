const { test, expect } = require('@playwright/test');
const { wamPlan, skipUnlessConfirmed, openUserManagement, ensureWamUsers, ensureMapped, readExclusions, ownScope } = require('../utils/drs-wam');

// ===========================================================================
// 70 — WAM (new model): A NEW WORK AREA IS INCLUDED AUTOMATICALLY. (W7)
// docs/cr-drs-user-management-and-assignment-model.md §3 CR2 ("needs a
// dedicated check").
//
// Placement is by Work location and exclusion-only, so a Work Area added to the
// Work location LATER must reach everyone already placed there, untouched.
// The app owner adds the area in DRS (`newWorkArea` in wam-scenarios.json:
// { package, workArea }) after the vendor-type users (spec 73) are mapped; this spec then checks:
//   * User Assignments: each user's exclude list for that package offers the
//     new area, and it is NOT excluded;
//   * Pulse: each user's own create form offers it.
// Nothing is changed. Skips while `newWorkArea` is null.
// Run: npx cross-env DRS_ENV=dev PULSE_ENV=qa playwright test tests/specs/58_drs_wam_new_work_area_auto_included.spec.js --project=chromium --workers=1
// ===========================================================================

test.describe.configure({ mode: 'serial' });
const plan = wamPlan();

test.describe('WAM new model - a new Work Area is auto-included (70)', () => {
  skipUnlessConfirmed(test, plan);
  test.skip(plan && !plan.newWorkArea, 'wam-scenarios.json: newWorkArea is null - add a Work Area in DRS first and name it there');
  let um;
  let users;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(15 * 60 * 1000);
    um = await openUserManagement(browser);
    users = await ensureWamUsers(um.um, plan.pulseUsers);
  });
  test.afterAll(async () => { if (um) await um.context.close(); });

  test('User Assignments: every placed user covers the new area (offered, not excluded)', async () => {
    test.setTimeout(15 * 60 * 1000);
    const { package: pkg, workArea } = plan.newWorkArea;
    for (const user of Object.values(users)) {
      expect(await ensureMapped(um.ua, user, plan.place), `${user.name} must already be placed before the area was added - a fresh add proves nothing here`).toBe(false);
      const { all, excluded } = await readExclusions(um.ua, user, plan.place, pkg);
      expect(all, `${user.name}: the ${pkg} exclude list should offer the new ${workArea}`).toContain(workArea);
      expect(excluded, `${user.name}: the new ${workArea} should be covered, not excluded`).not.toContain(workArea);
    }
  });

  test('Pulse: every placed user\'s create form offers the new area', async ({ browser }) => {
    test.setTimeout(30 * 60 * 1000);
    const { package: pkg, workArea } = plan.newWorkArea;
    for (const user of Object.values(users)) {
      const { areas } = await ownScope(browser, user, plan, { packages: [pkg] });
      expect(areas[pkg], `${user.name}: the new ${workArea} should be offered in Pulse without any re-mapping`).toContain(workArea);
    }
  });
});
