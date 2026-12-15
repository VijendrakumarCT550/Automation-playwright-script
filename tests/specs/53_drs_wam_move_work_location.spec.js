const { test, expect } = require('@playwright/test');
const {
  wamPlan, skipUnlessConfirmed, where, openUserManagement, ensureWamUsers, ensureMapped, ensureNotMapped, ownScope,
} = require('../utils/drs-wam');

// ===========================================================================
// 65 — WAM (new model): MOVE A USER TO ANOTHER WORK LOCATION. (W4)
// docs/cr-drs-user-management-and-assignment-model.md §7, CR2.
//
// Every vendor-type user holding a package role (spec 73) is placed on
// `moveTo` (A16c) and removed from `place` (A-06c). Reopening both places
// proves the move. In Pulse, the `pulseUsers` among them (EE / QI) then see
// the new Work location on their own create form and not the old one; a
// BEFORE look proves the opposite.
//
// SC users (CI / CM, under M S CHOUHAN) are LEFT OUT: a vendor user can only
// be placed where their vendor holds the SO, and at A16c that is SHREEJI
// (Civil, 4810023236) and PRATIBHA (Electrical, 4810026931) - app owner,
// 2026-11-04. Skips while `moveTo` is null.
// afterAll moves the users back to `place`. Positive path only.
// Run: npx cross-env DRS_ENV=dev PULSE_ENV=qa playwright test tests/specs/53_drs_wam_move_work_location.spec.js --project=chromium --workers=1
// ===========================================================================

test.describe.configure({ mode: 'serial' });
const plan = wamPlan();

test.describe('WAM new model - move a user to another Work location (65)', () => {
  skipUnlessConfirmed(test, plan);
  test.skip(plan && !plan.moveTo, 'wam-scenarios.json: moveTo is null - name a second Work location the package roles can be placed on');
  let um;
  let users;
  let pulseUsers;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(20 * 60 * 1000);
    um = await openUserManagement(browser);
    const isSc = (prefix) => /^SCuser/.test(prefix);
    pulseUsers = Object.values(await ensureWamUsers(um.um, plan.pulseUsers.filter((p) => !isSc(p))));
    users = [...pulseUsers, ...Object.values(await ensureWamUsers(um.um, plan.drsOnlyUsers.filter((p) => !isSc(p))))];
    for (const user of users) {
      await ensureMapped(um.ua, user, plan.place);
      await ensureNotMapped(um.ua, user, plan.moveTo);
    }
  });
  test.afterAll(async () => {
    test.setTimeout(30 * 60 * 1000); // moves 9 users back (2 Saves each)
    if (!um) return;
    for (const user of users || []) {
      await ensureMapped(um.ua, user, plan.place).catch((e) => console.log(`  afterAll: ${user.name} back to ${where(plan.place)}: ${e.message}`));
      await ensureNotMapped(um.ua, user, plan.moveTo).catch((e) => console.log(`  afterAll: ${user.name} off ${where(plan.moveTo)}: ${e.message}`));
    }
    await um.context.close();
  });

  const offers = (list, wl) => list.some((w) => w.includes(wl));

  test('before: each user is offered the old Work location, not the new one', async ({ browser }) => {
    test.setTimeout(40 * 60 * 1000);
    for (const user of pulseUsers) {
      const { workLocations } = await ownScope(browser, user, plan);
      expect(offers(workLocations, plan.place.workLocation), `${user.name}: ${plan.place.workLocation} should be offered`).toBe(true);
      expect(offers(workLocations, plan.moveTo.workLocation), `${user.name}: ${plan.moveTo.workLocation} should not be offered yet`).toBe(false);
    }
  });

  test(`move every non-SC user to ${plan && plan.moveTo && where(plan.moveTo)}`, async () => {
    test.setTimeout(30 * 60 * 1000);
    for (const user of users) {
      await ensureMapped(um.ua, user, plan.moveTo);
      await ensureNotMapped(um.ua, user, plan.place);
    }
  });

  test('after: each user is offered the new Work location and not the old one', async ({ browser }) => {
    test.setTimeout(40 * 60 * 1000);
    for (const user of pulseUsers) {
      const { workLocations } = await ownScope(browser, user, plan, { workLocation: plan.moveTo.workLocation });
      expect(offers(workLocations, plan.moveTo.workLocation), `${user.name}: ${plan.moveTo.workLocation} should be offered after the move`).toBe(true);
      expect(offers(workLocations, plan.place.workLocation), `${user.name}: ${plan.place.workLocation} must not be offered after the move`).toBe(false);
    }
  });
});
