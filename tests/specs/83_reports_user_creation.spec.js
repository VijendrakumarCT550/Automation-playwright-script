const { test, expect } = require('@playwright/test');
const { drsEnv, drsSuperAdmin } = require('../config/drs-environments');
const { environmentKey } = require('../config/environments');
const { nextBatchNumber, generateUserIdentity, recordLastCreatedUser } = require('../utils/user-counter-utils');
const UserManagementUsersPage = require('../drs/pages/UserManagementUsersPage');
const drsData = require('../drs/drs-data');
const PLAN = require('../fixtures/drs/pulse-user-assignments.json');
const { REPORTS_ROLE_CONFIGS } = require('../fixtures/drs/reports-role-configs');

// ===========================================================================
// 83 — CREATE A DEDICATED USER BATCH FOR THE REPORTS MODULE GROUND.
// docs/reports-module-automation.md.
//
// App owner, 2026-12-01: rather than hunting for whoever happens to already be
// WAM-mapped at the ground (the first attempt — see the doc's findings log),
// create a FRESH batch of users specifically for Reports testing, map them
// (spec 84), and keep them in .env with the REPORT_USER_ROLE_<role>_EMAIL
// naming the app owner asked for. Kept as its OWN prefix set ("...RPT",
// tests/fixtures/drs/reports-role-configs.js) — separate from the CR batch's
// own spec44-role-configs.js, so neither can drift into the other.
//
// Same shape as 44_drs_user_creation.spec.js (its own header comment explains
// the mechanics this mirrors): creation only, positive path, Status=Active, no
// role field on this screen (granted in spec 84). ALWAYS CREATES FRESH — every
// run mints a brand-new user per prefix and overwrites that prefix's entry in
// last-created-users.json, same policy as spec 44.
//
// Run: npx cross-env DRS_ENV=dev PULSE_ENV=test playwright test tests/specs/83_reports_user_creation.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const VENDOR = (PLAN[ENV.key] && PLAN[ENV.key].vendor) || drsData.vendor.name;

test.describe.configure({ mode: 'serial' });

test.describe(`DRS User Management (${ENV.key}) - Reports ground batch`, () => {
  let context, page, um, batchNumber;

  test.beforeAll(async ({ browser }) => {
    const pulseKey = environmentKey();
    if (!ENV.pairedPulse.includes(pulseKey)) {
      throw new Error(`PULSE_ENV "${pulseKey}" is not paired with DRS_ENV "${ENV.key}" (${ENV.pairedPulse.join(', ')})`);
    }
    context = await browser.newContext();
    page = await context.newPage();
    um = new UserManagementUsersPage(page, ENV.userManagementUrl);
    await um.login(drsSuperAdmin());
    batchNumber = process.env.REPORT_USER_BATCH ? Number(process.env.REPORT_USER_BATCH) : nextBatchNumber();
    console.log(`Reports ground user-creation batch number: ${batchNumber}`);
  });

  test.afterAll(async () => {
    if (context) await context.close();
  });

  for (const { prefix, role, userType } of REPORTS_ROLE_CONFIGS) {
    test(`create a ${role} user (${userType}) for the Reports ground`, async () => {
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
        createdIn: `drs-${ENV.key} user management (Reports ground)`,
        roleGranted: false,
        createdAt: new Date().toISOString(),
      });
    });
  }
});
