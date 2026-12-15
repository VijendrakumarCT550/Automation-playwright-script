const { test, expect } = require('@playwright/test');
const {
  wamPlan, skipUnlessConfirmed, openUserManagement, ensureWamUsers, ensureMapped, ensureExclusion, readExclusions,
  ownScope, offeredToCreators,
} = require('../utils/drs-wam');

// ===========================================================================
// 63 — WAM (new model): CLEARING AN EXCLUSION GIVES THE SCOPE BACK, AT BOTH
// LEVELS, FOR EVERY KIND OF USER. (W2)
// docs/cr-drs-user-management-and-assignment-model.md §7, CR2.
//
// The reverse of spec 62. Precondition, set by the spec: every vendor-type
// user is mapped at `place` with `excludeArea` (Civil BL05) and every Work
// Area of `excludePackage` (Electrical) EXCLUDED. The exclusions are cleared
// (the chip's x on the card, then Save), and in Pulse, for `pulseUsers`:
//   * their own create form offers BL05 and Electrical's Work Areas again;
//   * a creator's picker for their role offers them there again.
// For `drsOnlyUsers` (EL / QL / CM) only the saved card is checked.
// A BEFORE look proves both were absent. Leaves nothing excluded.
// Positive path only. Data: tests/fixtures/drs/wam-scenarios.json.
// Run: npx cross-env DRS_ENV=dev PULSE_ENV=qa playwright test tests/specs/51_drs_wam_reinclude_work_area.spec.js --project=chromium --workers=1
// ===========================================================================

test.describe.configure({ mode: 'serial' });
const plan = wamPlan();

test.describe('WAM new model - re-include an excluded Work Area and package (63)', () => {
  skipUnlessConfirmed(test, plan);
  let um;
  let pulseUsers;
  let allUsers;
  let electricalArea; // an Electrical Work Area the pickers are read at (from the card)

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(40 * 60 * 1000);
    um = await openUserManagement(browser);
    pulseUsers = Object.values(await ensureWamUsers(um.um, plan.pulseUsers));
    allUsers = [...pulseUsers, ...Object.values(await ensureWamUsers(um.um, plan.drsOnlyUsers))];
    for (const user of allUsers) {
      await ensureMapped(um.ua, user, plan.place);
      await ensureExclusion(um.ua, user, plan.place, plan.areaPackage, [plan.excludeArea], true);
      await ensureExclusion(um.ua, user, plan.place, plan.excludePackage, 'ALL', true);
    }
    electricalArea = (await readExclusions(um.ua, pulseUsers[0], plan.place, plan.excludePackage)).excluded[0];
    expect(electricalArea, `${plan.excludePackage} should have a Work Area at ${plan.place.workLocation}`).toBeTruthy();
  });
  test.afterAll(async () => { if (um) await um.context.close(); });

  const probes = () => [
    { pkg: plan.areaPackage, workArea: plan.excludeArea },
    { pkg: plan.excludePackage, workArea: electricalArea },
  ];

  test(`before: ${plan && plan.excludeArea} and ${plan && plan.excludePackage} are excluded - not on the forms, not in the pickers`, async ({ browser }) => {
    test.setTimeout(60 * 60 * 1000);
    for (const user of pulseUsers) {
      const { packages, areas } = await ownScope(browser, user, plan);
      expect(packages, `${user.name}: ${plan.place.workLocation} should be offered at all`).not.toBeNull();
      expect(areas[plan.areaPackage], `${user.name}: the excluded ${plan.excludeArea} should not be offered yet`).not.toContain(plan.excludeArea);
      expect(areas[plan.excludePackage] || [], `${user.name}: no ${plan.excludePackage} Work Area should be offered yet`).toEqual([]);
    }
    // The .env creators are not excluded, so their forms still reach both areas.
    const offered = await offeredToCreators(browser, pulseUsers, probes(), plan);
    for (const [probe, result] of Object.entries(offered)) {
      for (const user of pulseUsers) {
        expect(result[user.name], `${user.name} should not be offered at the excluded ${probe} yet`).toBe(false);
      }
    }
  });

  test(`clear the ${plan && plan.excludeArea} and ${plan && plan.excludePackage} exclusions for every user, Save`, async () => {
    test.setTimeout(40 * 60 * 1000);
    for (const user of allUsers) {
      await ensureExclusion(um.ua, user, plan.place, plan.areaPackage, [plan.excludeArea], false);
      await ensureExclusion(um.ua, user, plan.place, plan.excludePackage, 'ALL', false);
    }
  });

  test(`after: ${plan && plan.excludeArea} and ${plan && plan.excludePackage} are back on each form and in the pickers`, async ({ browser }) => {
    test.setTimeout(60 * 60 * 1000);
    for (const user of pulseUsers) {
      const { areas } = await ownScope(browser, user, plan);
      expect(areas[plan.areaPackage], `${user.name}: ${plan.excludeArea} should be offered again`).toContain(plan.excludeArea);
      expect(areas[plan.excludePackage], `${user.name}: ${plan.excludePackage} should be offered again`).not.toBeNull();
      expect(areas[plan.excludePackage], `${user.name}: ${electricalArea} should be offered again`).toContain(electricalArea);
    }
    const offered = await offeredToCreators(browser, pulseUsers, probes(), plan);
    for (const [probe, result] of Object.entries(offered)) {
      for (const user of pulseUsers) {
        expect(result[user.name], `${user.name} should be offered to a creator at ${probe} again`).toBeTruthy();
      }
    }
  });
});
