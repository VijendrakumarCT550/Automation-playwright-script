const { test, expect } = require('@playwright/test');
const { drsEnv, drsSuperAdmin } = require('../config/drs-environments');
const { environmentKey } = require('../config/environments');
const { nextBatchNumber, generateUserIdentity, recordLastCreatedUser } = require('../utils/user-counter-utils');
const UserManagementUsersPage = require('../drs/pages/UserManagementUsersPage');
const drsData = require('../drs/drs-data');
const PLAN = require('../fixtures/drs/pulse-user-assignments.json');
const ROLE_CONFIGS = require('../fixtures/drs/spec44-role-configs');

// ===========================================================================
// 56 — CREATE PULSE USERS IN DRS COMMON USER MANAGEMENT (CR1).
// docs/cr-drs-user-management-and-assignment-model.md §7.
//
// Since the CR set of 2026-10-27 every Pulse user, all roles, is created in the
// User Management app (auth-mgmt-<env>), not in Pulse's Add User. This is the
// successor of 12_user_management.spec.js for environments on the new model
// (drs-dev + pulse-qa): the same eleven roles, one user each, one shared batch
// number.
//
// Creation only - positive path, Status = Active (an Inactive user is not
// offered for mapping). The form has no role field: the role this user is FOR
// is recorded in last-created-users.json and granted by the next step, User
// Assignments (role -> place). No negative cases here by design: this is DRS
// setup, and the test time belongs to Pulse (app owner, 2026-11-02).
//
// ALWAYS CREATES FRESH (app owner, 2026-11-26): every run mints a brand-new
// user per role/prefix - never skipped, never reused - and records it,
// overwriting the previous entry for that prefix in last-created-users.json.
// Spec 45 reads that same per-prefix entry, so it always maps whichever user
// THIS run (the most recent one) just created.
//
// Users are recorded under the PULSE env they are for (pulse-qa), with their
// own "CR" prefixes so they never overwrite spec 12's bare keys, the smoke
// profiles' CISL/EESL/... or the integration suite's CIDRS/EEDRS/...
//
// The create request is POST <auth-mgmt>/api/v1/Personnels (measured 2026-11-02).
//
// Run: npx cross-env DRS_ENV=dev PULSE_ENV=qa playwright test tests/specs/44_drs_user_creation.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();

// Vendor users must belong to the vendor MAPPED AT THE PLACES spec 57 puts them
// on: User Assignments' "Pick a user" only offers vendor users of the place's
// vendor (2026-11-02 - our CI/CM under AUTOMATION SERVICE CONTRACTOR could not
// be found on S05b / A-06c, which carry M S CHOUHAN INFRAVENTURES). So the
// vendor is set beside the places, in pulse-user-assignments.json; our own D01
// contractor is only the fallback.
const VENDOR = (PLAN[ENV.key] && PLAN[ENV.key].vendor) || drsData.vendor.name;

// One login and one batch number for the whole file (see spec 12 for why serial).
test.describe.configure({ mode: 'serial' });

test.describe(`DRS User Management (${ENV.key}) - create one user per Pulse role`, () => {
  let context, page, um, batchNumber;

  test.beforeAll(async ({ browser }) => {
    // The users are FOR a Pulse env paired with this DRS env (drs-dev <-> pulse-qa).
    const pulseKey = environmentKey();
    if (!ENV.pairedPulse.includes(pulseKey)) {
      throw new Error(`PULSE_ENV "${pulseKey}" is not paired with DRS_ENV "${ENV.key}" (${ENV.pairedPulse.join(', ')})`);
    }
    context = await browser.newContext();
    page = await context.newPage();
    um = new UserManagementUsersPage(page, ENV.userManagementUrl);
    await um.login(drsSuperAdmin());
    // USER_BATCH=<n> finishes a partly-created batch under its own number.
    batchNumber = process.env.USER_BATCH ? Number(process.env.USER_BATCH) : nextBatchNumber();
    console.log(`User creation batch number: ${batchNumber}`);
  });

  test.afterAll(async () => {
    if (context) await context.close();
  });

  for (const { prefix, role, userType } of ROLE_CONFIGS) {
    test(`create a ${role} user (${userType})`, async () => {
      test.setTimeout(5 * 60 * 1000);
      const identity = generateUserIdentity(prefix, batchNumber);
      const vendor = userType === 'VENDOR' ? VENDOR : null;

      const res = await um.createUser({ userType, vendor, ...identity });
      console.log(`  ${role}: ${identity.name} <${identity.email}> -> ${res.url} ${res.status}`);
      expect(res.status, `create request for ${identity.email}`).toBeLessThan(400);

      const row = await um.findUser(identity.email);
      expect(row, `${identity.email} should be listed in Users after the create`).not.toBeNull();
      expect(row.name).toBe(identity.name);
      expect(row.status).toBe('Active');

      recordLastCreatedUser(prefix, {
        ...identity, role, userType, vendor,
        baseUrl: process.env.BASE_URL,
        createdIn: `drs-${ENV.key} user management`,
        roleGranted: false, // set by the User Assignments step
        createdAt: new Date().toISOString(),
      });
    });
  }
});
