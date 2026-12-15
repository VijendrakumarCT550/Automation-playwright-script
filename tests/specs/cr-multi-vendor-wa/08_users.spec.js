const { test, expect } = require('@playwright/test');
const { drsEnv } = require('../../drs/utils/drs-ui');
const { openUserManagement } = require('../../utils/drs-wam');
const state = require('../../drs/utils/drs-state');
const { generateUserIdentity } = require('../../utils/user-counter-utils');
const MVG = require('./cr-mvg-data');
const { stateKey } = require('./cr-mvg-state');

// ===========================================================================
// CR MULTI-VENDOR WA GROUND — 08. USERS (41, doc §4).
// docs/cr-multi-vendor-wa-ground.md §4.
//
// Creates every user in cr-mvg-data.js userRoster: CI as a VENDOR user of its
// roster entry's vendor, EE/QI as plain AGEL users. Placeless/roleless at
// creation (CR2 model) - 09_wam grants role+place separately.
//
// A user has no edit/delete, so this is resumable: an already-recorded user
// (by roster key) is left alone, never recreated.
//
// Needs 02_vendors_and_service_orders (for CI vendors). Run:
//   npx cross-env DRS_ENV=dev playwright test --project=chromium tests/specs/cr-multi-vendor-wa/08_users.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const STATE_KEY = stateKey(ENV);
const ROLE_LABEL = { CI: 'Contractor Incharge', EE: 'Execution Engineer', QI: 'Quality Inspector' };

const roster = Object.values(MVG.userRoster).flat();

test('08. create every user in the 41-user roster (found or created once)', async ({ browser }) => {
  test.setTimeout(30 * 60 * 1000);
  const vendors = state.envRecord(STATE_KEY).vendors || {};
  for (const u of roster) {
    if (u.vendorKey) expect(vendors[u.vendorKey], `no recorded vendor "${u.vendorKey}" - run 02_vendors_and_service_orders first`).toBeTruthy();
  }

  const { context, um } = await openUserManagement(browser);
  try {
    const recordedUsers = { ...(state.envRecord(STATE_KEY).users || {}) };
    let batch = Date.now() % 100000;
    let created = 0;

    for (const u of roster) {
      if (recordedUsers[u.key]) {
        console.log(`  ${u.key}: already exists (${recordedUsers[u.key].name})`);
        continue;
      }
      const userType = u.role === 'CI' ? 'VENDOR' : 'AGEL';
      const vendor = u.vendorKey ? vendors[u.vendorKey] : null;
      const identity = generateUserIdentity(u.key, batch);
      const res = await um.createUser({
        userType, vendor: vendor ? vendor.name : null,
        name: identity.name, email: identity.email, phone: identity.phone,
      });
      console.log(`  ${u.key}: create "${identity.name}" (${ROLE_LABEL[u.role]}${vendor ? `, ${vendor.name}` : ''}) -> HTTP ${res.status}`);
      expect(res.status, `${u.key} create answered ${res.status}: ${(res.body || '').slice(0, 300)}`).toBeLessThan(400);

      const found = await um.findUser(identity.email, { status: 'All' });
      expect(found, `${u.key} "${identity.name}" not found after a ${res.status}`).not.toBeNull();

      recordedUsers[u.key] = {
        name: identity.name, email: identity.email, role: ROLE_LABEL[u.role], userType,
        vendor: vendor ? vendor.name : null, workArea: u.workArea || null, createdAt: new Date().toISOString(),
      };
      state.updateEnv(STATE_KEY, { users: recordedUsers });
      created += 1;
    }
    console.log(`\n  created ${created} / ${roster.length} user(s) this run (${roster.length - created} already existed)`);
    expect(Object.keys(state.envRecord(STATE_KEY).users || {}).length).toBe(roster.length);
  } finally {
    await context.close();
  }
});
