const { test, expect } = require('@playwright/test');
const { openUserManagement } = require('../utils/drs-wam');
const { generateUserIdentity } = require('../utils/user-counter-utils');
const CAT = require('./cat-data');
const catState = require('./cat-state');
const { drsEnv } = require('../drs/utils/drs-ui');

// ===========================================================================
// Catalog-Release — 06. USERS (the 11-role visibility ladder).
//
// Creates every role in cat-data.js's `userRoster` - the full "CI/EE/QI/CM
// up to Cluster Admin" ladder the app owner asked for (ADM/CAD/SAD/PAD on
// top of PM/EL/QL/EE/QI/CI/CM), ONE user per role, same shape as
// tests/fixtures/pulse-smoke/roles.js's own proven 11-role set. CI/CM reuse
// the existing "CR-MVG Civil Vendor 1" DRS-wide vendor master (found by name
// live - no state lookup needed, vendors are not project-scoped).
//
// Placeless/roleless at creation - CAT07_wam grants role+place separately.
// A user has no edit/delete, so this is resumable: an already-recorded user
// (by roster key) is left alone, never recreated.
//
// Run:
//   npx cross-env DRS_ENV=dev playwright test --project=catalog-release tests/Catalog-Release/CAT06_users.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const roster = Object.entries(CAT.userRoster);

test('CAT06. create every role in the visibility-ladder roster (found or created once)', async ({ browser }) => {
  test.setTimeout(20 * 60 * 1000);

  const run = catState.currentRun(ENV);
  expect(run, 'no Catalog-Release run recorded - run CAT00_site_setup first').toBeTruthy();

  const { context, um } = await openUserManagement(browser);
  try {
    const recordedUsers = { ...(run.users || {}) };
    let batch = Date.now() % 100000;
    let created = 0;

    for (const [key, u] of roster) {
      if (recordedUsers[key]) {
        console.log(`  ${key}: already exists (${recordedUsers[key].name})`);
        continue;
      }
      const identity = generateUserIdentity(u.prefix, batch);
      const res = await um.createUser({
        userType: u.userType, vendor: u.vendorName || null,
        name: identity.name, email: identity.email, phone: identity.phone,
      });
      console.log(`  ${key}: create "${identity.name}" (${u.role}${u.vendorName ? `, ${u.vendorName}` : ''}) -> HTTP ${res.status}`);
      expect(res.status, `${key} create answered ${res.status}: ${(res.body || '').slice(0, 300)}`).toBeLessThan(400);

      const found = await um.findUser(identity.email, { status: 'All' });
      expect(found, `${key} "${identity.name}" not found after a ${res.status}`).not.toBeNull();

      recordedUsers[key] = {
        name: identity.name, email: identity.email, role: u.role, userType: u.userType,
        vendor: u.vendorName || null, createdAt: new Date().toISOString(),
      };
      catState.patchCurrentRun(ENV, { users: recordedUsers });
      created += 1;
    }
    console.log(`\n  created ${created} / ${roster.length} user(s) this run (${roster.length - created} already existed)`);
    expect(Object.keys(catState.currentRun(ENV).users || {}).length).toBe(roster.length);
  } finally {
    await context.close();
  }
});
