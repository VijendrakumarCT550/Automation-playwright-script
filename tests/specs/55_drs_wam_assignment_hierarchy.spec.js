const { test, expect } = require('@playwright/test');
const { wamPlan, skipUnlessConfirmed, ensureWamUser } = require('../utils/drs-wam');
const { drsEnv, drsSuperAdmin } = require('../config/drs-environments');
const { loadLastCreatedUsers } = require('../utils/user-counter-utils');
const UserManagementUsersPage = require('../drs/pages/UserManagementUsersPage');
const UserAssignmentsPage = require('../drs/pages/UserAssignmentsPage');

// ===========================================================================
// 67 — WAM (new model): WHO MAY GRANT WHICH ROLES. (W6)
// docs/cr-drs-user-management-and-assignment-model.md §7, CR2 (open question 5).
//
// REWORKED 2026-11-23 (round 34 inspection): "which roles can I grant" is no
// longer a page-level list independent of any user - the Role dropdown in the
// per-user modal is filtered by the TARGET's own type/vendor category too
// (AGEL: every role but Contractor Incharge/Contractor Manager; a Service
// Contractor vendor: CI/CM only). So this now reads the dropdown against TWO
// targets per login: an AGEL user (for the AGEL-eligible role set) and a
// Service Contractor vendor user (for CI/CM). The expectations are still
// data: wam-scenarios.json `hierarchy`, one entry per login:
// { login: <prefix> | "superAdmin", canGrant: [roles] | "ALL", cannotGrant }.
//
// 2026-11-23 finding, RESOLVED 2026-11-25: round 34 already showed the Super
// Admin login IS offered Admin and Super Admin for an AGEL target (this spec
// only reads the dropdown, so it was never failing here) - what actually
// failed was Saving that grant, a bug in our own UserAssignmentsPage.addPlace()
// (fixed; see spec 57). canGrant stays "ALL" (the full AGEL-eligible set).
// Skips while `hierarchy` is empty.
// Run: npx cross-env DRS_ENV=dev PULSE_ENV=qa playwright test tests/specs/55_drs_wam_assignment_hierarchy.spec.js --project=chromium --workers=1
// ===========================================================================

const plan = wamPlan();
const AGEL_ROLES = [
  'Admin', 'Cluster Admin', 'Execution Engineer', 'Execution Lead', 'Management User', 'Plot Admin',
  'Project Manager', 'Quality Inspector', 'Quality Lead', 'Site Admin', 'Site Head', 'Super Admin',
];
const VENDOR_ROLES = ['Contractor Incharge', 'Contractor Manager'];
// Existing WAM-scenario users (spec 73) stand in as the two targets - no new
// user is created just for this check.
const AGEL_TARGET_PREFIX = 'AGELuserEE';
const VENDOR_TARGET_PREFIX = 'SCuserCIC';

test.describe('WAM new model - who may grant which roles (67)', () => {
  skipUnlessConfirmed(test, plan);
  test.skip(plan && !(plan.hierarchy || []).length, 'wam-scenarios.json: hierarchy is empty - the app owner has not given the rules yet');

  let targets;
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(10 * 60 * 1000);
    const context = await browser.newContext();
    const um = new UserManagementUsersPage(await context.newPage(), drsEnv().userManagementUrl);
    await um.login(drsSuperAdmin());
    targets = {
      agel: await ensureWamUser(um, AGEL_TARGET_PREFIX, plan),
      vendor: await ensureWamUser(um, VENDOR_TARGET_PREFIX, plan),
    };
    await context.close();
  });

  const loginFor = (entry) => (entry.login === 'superAdmin'
    ? { ...drsSuperAdmin(), role: 'Super Admin', name: 'Super Admin' }
    : loadLastCreatedUsers({ env: plan.pulseEnv })[entry.login]);

  const check = (entry, kind, target, roleSet) => test(`${entry.login}: offered exactly the roles it may grant (${kind} target)`, async ({ browser }) => {
    test.setTimeout(10 * 60 * 1000);
    const user = loginFor(entry);
    expect(user, `${entry.login}: no user recorded - run spec 73 first`).toBeTruthy();
    const context = await browser.newContext();
    try {
      const ua = new UserAssignmentsPage(await context.newPage(), drsEnv().userManagementUrl);
      await ua.login({ email: user.email, password: user.password || process.env.BULK_USER_DEFAULT_PASSWORD });
      const offered = await ua.offeredRoles(roleSet, target.email);
      console.log(`  ${entry.login} (${user.role}) on ${target.name} (${kind}): offered ${offered.join(', ') || 'nothing'}`);
      const want = entry.canGrant === 'ALL' ? roleSet : (entry.canGrant || []).filter((r) => roleSet.includes(r));
      for (const role of want) {
        expect.soft(offered, `${entry.login} (${user.role}) should be able to grant ${role} (to a ${kind} user)`).toContain(role);
      }
      for (const role of (entry.cannotGrant || []).filter((r) => roleSet.includes(r))) {
        expect.soft(offered, `${entry.login} (${user.role}) must not be able to grant ${role} (to a ${kind} user)`).not.toContain(role);
      }
    } finally {
      await context.close();
    }
  });

  for (const entry of (plan && plan.hierarchy) || []) {
    check(entry, 'AGEL', { get email() { return targets.agel.email; }, get name() { return targets.agel.name; } }, AGEL_ROLES);
    check(entry, 'vendor', { get email() { return targets.vendor.email; }, get name() { return targets.vendor.name; } }, VENDOR_ROLES);
  }
});
