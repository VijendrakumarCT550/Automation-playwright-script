const { test, expect } = require('@playwright/test');
const { drsEnv, drsSuperAdmin } = require('../../config/drs-environments');
const UserAssignmentsPage = require('../../drs/pages/UserAssignmentsPage');

// Removes the stray bare "Gujarat" (cluster-only) entry that addPlace() double-staged alongside
// the intended "Gujarat > Khavda" one, keeping only the correct Site-level place.
const ENV = drsEnv();
const STRAY_PLACE = { cluster: 'Gujarat' };
const KEEP_PLACE = { cluster: 'Gujarat', site: 'Khavda' };

test('FIX: remove MURPT\'s stray bare-Gujarat entry, keep Gujarat>Khavda only', async ({ browser }) => {
  test.setTimeout(3 * 60 * 1000);
  const context = await browser.newContext();
  const page = await context.newPage();
  const ua = new UserAssignmentsPage(page, ENV.userManagementUrl);
  await ua.login(drsSuperAdmin());

  const email = process.env.REPORT_USER_ROLE_MU_EMAIL;
  await ua.openUser(email);
  await ua.openHeldPlace('Management User', STRAY_PLACE);
  await ua.removeFromPlace();
  const res = await ua.save();
  console.log(`Removed stray Gujarat-only entry: save ${res.status}`);
  expect(res.status).toBeLessThan(400);
  await ua.closeModal();

  await ua.openUser(email);
  const held = await ua.readRolesHeld();
  console.log('Final Roles Held:', JSON.stringify(held));
  expect(held['Management User'], 'should hold exactly ONE place').toHaveLength(1);
  expect(held['Management User'].some((p) => UserAssignmentsPage.placeMatches(p, KEEP_PLACE)),
    'should hold Gujarat>Khavda').toBe(true);
  await ua.closeModal();

  await context.close();
});
