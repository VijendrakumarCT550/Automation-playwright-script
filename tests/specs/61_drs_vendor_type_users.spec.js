const { test, expect } = require('@playwright/test');
const { drsEnv, drsSuperAdmin } = require('../config/drs-environments');
const { environmentKey } = require('../config/environments');
const { nextBatchNumber, generateTypedUserIdentity, loadLastCreatedUsers, recordLastCreatedUser } = require('../utils/user-counter-utils');
const UserManagementUsersPage = require('../drs/pages/UserManagementUsersPage');
const PLAN = require('../fixtures/drs/vendor-type-users.json');

// ===========================================================================
// 73 — CREATE A USER OF EVERY KIND FOR EVERY ROLE THAT KIND MAY HOLD.
// docs/cr-drs-user-management-and-assignment-model.md §7 (2026-11-04).
//
// Same job as spec 56, with the vendor-type naming convention (app owner):
//   AGEL  -> AGELuser<role>  every Pulse role except CI / CM;
//   SC    -> SCuser<CIC|CM>  Service Contractor;
//   TPIA  -> TPIAuser<EE|EL|QI|QL>  Third-Party Inspection Agency;
//   TA    -> TAuserQI  Testing Agency (QI only, app owner 2026-11-04);
// + 3 letters + the batch, e.g. AGELuserEEkqz253. Vendor kinds are created
// under the vendor named in tests/fixtures/drs/vendor-type-users.json (spec 72
// makes sure it exists). A prefix already recorded for this env is kept
// (re-runs only create what is missing); USER_BATCH=<n> pins the batch number.
//
// Creation only, Status Active, positive path (DRS setup). Mapping is spec 57
// (tests/fixtures/drs/pulse-user-assignments.json).
// Run: npx cross-env DRS_ENV=dev PULSE_ENV=qa playwright test tests/specs/61_drs_vendor_type_users.spec.js --project=chromium --workers=1
// ===========================================================================

const ENV = drsEnv();
const kinds = ((PLAN[ENV.key] || {}).kinds) || {};
const USERS = Object.entries(kinds).flatMap(([kind, k]) => Object.entries(k.roles).map(([code, role]) => ({
  prefix: `${kind}user${code}`, kind, role, userType: k.userType, vendor: k.vendor || null,
})));

test.describe.configure({ mode: 'serial' });

test.describe(`DRS User Management (${ENV.key}) - users of every vendor kind and role`, () => {
  let context, um, batchNumber, recorded;

  test.beforeAll(async ({ browser }) => {
    const pulseKey = environmentKey();
    if (!ENV.pairedPulse.includes(pulseKey)) {
      throw new Error(`PULSE_ENV "${pulseKey}" is not paired with DRS_ENV "${ENV.key}" (${ENV.pairedPulse.join(', ')})`);
    }
    recorded = loadLastCreatedUsers({ env: pulseKey });
    context = await browser.newContext();
    um = new UserManagementUsersPage(await context.newPage(), ENV.userManagementUrl);
    await um.login(drsSuperAdmin());
    batchNumber = process.env.USER_BATCH ? Number(process.env.USER_BATCH) : null; // drawn on the first create
  });
  test.afterAll(async () => { if (context) await context.close(); });

  for (const u of USERS) {
    test(`${u.prefix}: ${u.kind} ${u.role}`, async () => {
      test.setTimeout(5 * 60 * 1000);
      const existing = recorded[u.prefix];
      if (existing && existing.role === u.role) {
        console.log(`  ${u.prefix}: already recorded - ${existing.name}`);
        expect(await um.findUser(existing.email), `${existing.email} is recorded but not in Users`).not.toBeNull();
        return;
      }
      if (batchNumber == null) batchNumber = nextBatchNumber();
      const identity = generateTypedUserIdentity(u.prefix, batchNumber);
      const res = await um.createUser({ userType: u.userType, vendor: u.vendor, ...identity });
      console.log(`  ${u.prefix}: ${identity.name} <${identity.email}>${u.vendor ? ` under ${u.vendor}` : ''} -> ${res.status}`);
      expect(res.status, `create request for ${identity.email}`).toBeLessThan(400);

      const row = await um.findUser(identity.email);
      expect(row, `${identity.email} should be listed in Users after the create`).not.toBeNull();
      expect(row.name).toBe(identity.name);
      expect(row.status).toBe('Active');

      recordLastCreatedUser(u.prefix, {
        ...identity, role: u.role, kind: u.kind, userType: u.userType, vendor: u.vendor,
        baseUrl: process.env.BASE_URL,
        createdIn: `drs-${ENV.key} user management`,
        roleGranted: false,
        createdAt: new Date().toISOString(),
      });
    });
  }
});
