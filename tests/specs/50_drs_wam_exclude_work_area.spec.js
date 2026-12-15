const { test, expect } = require('@playwright/test');
const {
  wamPlan, skipUnlessConfirmed, openUserManagement, ensureWamUsers, ensureMapped, ensureExclusion,
  ownScope, offeredToCreators,
} = require('../utils/drs-wam');

// ===========================================================================
// 62 — WAM (new model): AN EXCLUSION TAKES THE SCOPE AWAY IN PULSE, AT BOTH
// LEVELS, FOR EVERY KIND OF USER. (W1)
// docs/cr-drs-user-management-and-assignment-model.md §7, CR2.
//
// A user placed on a Work location covers every Work Area of every package
// unless excluded (app owner, 2026-11-02). On each user's card, per package:
//   * WORK AREA level - `excludeArea` (BL05) of `areaPackage` (Civil);
//   * PACKAGE level   - every Work Area of `excludePackage` (Electrical).
// Done for every vendor-type user (AGEL / SC / TPIA / TA, spec 73) holding a
// package role at `place`. The effect is read in Pulse for `pulseUsers`
// (CI / EE / QI):
//   * their own create form no longer offers BL05 (the rest of Civil stays),
//     and offers no Electrical Work Area;
//   * a creator's picker for their role no longer offers them at BL05 or at an
//     Electrical Work Area.
// For `drsOnlyUsers` (EL / QL / CM) only the saved exclusion is checked.
// A BEFORE look proves everything was offered, so the absence means something.
//
// Precondition, set by the spec: users mapped at `place`, nothing of BL05 /
// Electrical excluded. Leaves both EXCLUDED (spec 63 clears them).
// Positive path only. Data: tests/fixtures/drs/wam-scenarios.json.
// Run: npx cross-env DRS_ENV=dev PULSE_ENV=qa playwright test tests/specs/50_drs_wam_exclude_work_area.spec.js --project=chromium --workers=1
// ===========================================================================

test.describe.configure({ mode: 'serial' });
const plan = wamPlan();

test.describe('WAM new model - exclude a Work Area and a package (62)', () => {
  skipUnlessConfirmed(test, plan);
  let um;
  let pulseUsers;
  let allUsers;
  let electricalArea; // an Electrical Work Area the pickers are read at

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(40 * 60 * 1000);
    um = await openUserManagement(browser);
    pulseUsers = Object.values(await ensureWamUsers(um.um, plan.pulseUsers));
    allUsers = [...pulseUsers, ...Object.values(await ensureWamUsers(um.um, plan.drsOnlyUsers))];
    for (const user of allUsers) {
      await ensureMapped(um.ua, user, plan.place);
      await ensureExclusion(um.ua, user, plan.place, plan.areaPackage, [plan.excludeArea], false);
      await ensureExclusion(um.ua, user, plan.place, plan.excludePackage, 'ALL', false);
    }
  });
  test.afterAll(async () => { if (um) await um.context.close(); });

  test(`before: each user is offered ${plan && plan.excludeArea} and ${plan && plan.excludePackage}, and offered to a creator there`, async ({ browser }) => {
    test.setTimeout(60 * 60 * 1000);
    for (const user of pulseUsers) {
      const { packages, areas } = await ownScope(browser, user, plan);
      expect(packages, `${user.name}: ${plan.place.workLocation} should be offered at all`).not.toBeNull();
      expect(areas[plan.areaPackage], `${user.name}: ${plan.areaPackage} should be offered`).not.toBeNull();
      expect(areas[plan.areaPackage], `${user.name}: ${plan.excludeArea} should be offered before the exclusion`).toContain(plan.excludeArea);
      expect(areas[plan.excludePackage], `${user.name}: ${plan.excludePackage} should be offered before the exclusion`).not.toBeNull();
      expect(areas[plan.excludePackage].length, `${user.name}: ${plan.excludePackage} should offer Work Areas before the exclusion`).toBeGreaterThan(0);
      electricalArea = electricalArea || areas[plan.excludePackage][0];
    }
    const offered = await offeredToCreators(browser, pulseUsers, [
      { pkg: plan.areaPackage, workArea: plan.excludeArea },
      { pkg: plan.excludePackage, workArea: electricalArea },
    ], plan);
    for (const [probe, result] of Object.entries(offered)) {
      for (const user of pulseUsers) {
        expect(result[user.name], `${user.name} should be offered to a creator at ${probe} before the exclusion`).toBeTruthy();
      }
    }
  });

  test(`exclude ${plan && plan.excludeArea} (${plan && plan.areaPackage}) and all of ${plan && plan.excludePackage} for every user, Save`, async () => {
    test.setTimeout(40 * 60 * 1000);
    for (const user of allUsers) {
      await ensureExclusion(um.ua, user, plan.place, plan.areaPackage, [plan.excludeArea], true);
      await ensureExclusion(um.ua, user, plan.place, plan.excludePackage, 'ALL', true);
    }
  });

  test(`after: ${plan && plan.excludeArea} and ${plan && plan.excludePackage} are gone from each user's form and from the creators' pickers`, async ({ browser }) => {
    test.setTimeout(60 * 60 * 1000);
    for (const user of pulseUsers) {
      const { packages, areas } = await ownScope(browser, user, plan);
      expect(packages, `${user.name}: ${plan.place.workLocation} should still be offered`).not.toBeNull();
      expect(areas[plan.areaPackage], `${user.name}: ${plan.areaPackage} should still be offered`).not.toBeNull();
      expect(areas[plan.areaPackage], `${user.name}: the excluded ${plan.excludeArea} must not be offered`).not.toContain(plan.excludeArea);
      expect(areas[plan.areaPackage].length, `${user.name}: the rest of ${plan.areaPackage} should still be offered`).toBeGreaterThan(0);
      const left = areas[plan.excludePackage] || [];
      expect(left, `${user.name}: no ${plan.excludePackage} Work Area may be offered once the package is excluded`).toEqual([]);
    }
    const offered = await offeredToCreators(browser, pulseUsers, [
      { pkg: plan.areaPackage, workArea: plan.excludeArea },
      { pkg: plan.excludePackage, workArea: electricalArea },
    ], plan);
    for (const [probe, result] of Object.entries(offered)) {
      for (const user of pulseUsers) {
        expect(result[user.name], `${user.name} must not be offered to a creator at the excluded ${probe}`).toBe(false);
      }
    }
  });
});
