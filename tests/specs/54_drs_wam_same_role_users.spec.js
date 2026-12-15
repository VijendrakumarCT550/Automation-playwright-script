const { test, expect } = require('@playwright/test');
const { wamPlan, skipUnlessConfirmed, openUserManagement, ensureWamUsers, ensureMapped, isMapped, offeredToCreators } = require('../utils/drs-wam');

// ===========================================================================
// 66 — WAM (new model): SEVERAL USERS OF ONE ROLE, OF DIFFERENT KINDS, ON ONE
// WORK AREA. (W5)
// docs/cr-drs-user-management-and-assignment-model.md §7, CR3.
//
// The old model evicted: one CI / one QI per row, and a cap of 3 elsewhere.
// Now any number of users of a role can sit on the same place, whatever their
// kind (spec 73):
//   * EE: AGELuserEE + TPIAuserEE, beside the .env flow EE;
//   * QI: AGELuserQI + TAuserQI, beside the .env flow QI.
// All are mapped at `place`; none evicts another (each re-read in User
// Assignments), and the creator's pickers at `probeArea` offer every one.
//
// 2026-11-24: TPIAuserEE / TAuserQI RESTORED - the TPIA/TA vendor role-grant
// 400 ("Unknown vendor") is fixed (confirmed live via spec 57/62/63/64/65),
// see docs/bug-report-tpia-ta-vendor-role-assignment.md and
// wam-scenarios.json. This again demonstrates "several DIFFERENT kinds on one
// role" for both EE and QI, not just one extra same-role user.
//
// That a record then goes ONLY to the user picked is already proven by spec
// 61 (decoy routing), so it is not repeated here. Positive path only.
// Run: npx cross-env DRS_ENV=dev PULSE_ENV=qa playwright test tests/specs/54_drs_wam_same_role_users.spec.js --project=chromium --workers=1
// ===========================================================================

test.describe.configure({ mode: 'serial' });
const plan = wamPlan();
const GROUPS = {
  'Execution Engineer': { prefixes: ['AGELuserEE', 'TPIAuserEE'], flowName: process.env.EE_NAME },
  'Quality Inspector': { prefixes: ['AGELuserQI', 'TAuserQI'], flowName: process.env.QI_NAME },
};

test.describe('WAM new model - several users of one role on one place (66)', () => {
  skipUnlessConfirmed(test, plan);
  let um;
  const users = {}; // role -> [user]

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(15 * 60 * 1000);
    um = await openUserManagement(browser);
    for (const [role, { prefixes }] of Object.entries(GROUPS)) users[role] = Object.values(await ensureWamUsers(um.um, prefixes));
  });
  test.afterAll(async () => { if (um) await um.context.close(); });

  for (const role of Object.keys(GROUPS)) {
    test(`${role}: every kind mapped at the place; none evicts another`, async () => {
      test.setTimeout(15 * 60 * 1000);
      for (const user of users[role]) await ensureMapped(um.ua, user, plan.place);
      for (const user of users[role]) {
        expect(await isMapped(um.ua, user, plan.place), `${user.name} should still hold ${role} here after all were mapped`).toBe(true);
      }
    });
  }

  test(`the pickers at ${plan && plan.probeArea} offer every EE and every QI, of every kind`, async ({ browser }) => {
    test.setTimeout(30 * 60 * 1000);
    // The .env flow users ride along as name-only entries of their role.
    const probeUsers = Object.entries(GROUPS).flatMap(([role, { flowName }]) => [
      ...users[role],
      ...(flowName ? [{ name: flowName, role }] : []),
    ]);
    const offered = Object.values(await offeredToCreators(browser, probeUsers, [{ pkg: plan.areaPackage, workArea: plan.probeArea }], plan))[0];
    for (const user of probeUsers) {
      expect(offered[user.name], `${user.name} (${user.role}) should be offered - several users of a role on one place is allowed (CR3)`).toBeTruthy();
    }
  });
});
