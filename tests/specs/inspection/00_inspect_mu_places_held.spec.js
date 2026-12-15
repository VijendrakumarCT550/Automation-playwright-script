const { test } = require('@playwright/test');
const { drsEnv, drsSuperAdmin } = require('../../config/drs-environments');
const UserAssignmentsPage = require('../../drs/pages/UserAssignmentsPage');

// RECON: app owner flagged that Management User (MURPT) appears mapped at THREE levels at once
// (Khavda site, S05b work location, S05b>BL01 work area) — which would be redundant/illogical
// since S05b and BL01 are both already subsets of Khavda. Reading the EXACT "Roles held" state
// directly from User Assignments to see what's actually recorded, before concluding anything.
const ENV = drsEnv();

test('RECON: Management User (MURPT) - exact Roles Held entries', async ({ browser }) => {
  test.setTimeout(2 * 60 * 1000);
  const context = await browser.newContext();
  const page = await context.newPage();
  const ua = new UserAssignmentsPage(page, ENV.userManagementUrl);
  await ua.login(drsSuperAdmin());

  const email = process.env.REPORT_USER_ROLE_MU_EMAIL;
  await ua.openUser(email);
  const held = await ua.readRolesHeld();
  console.log(`Roles held for ${email}:`);
  console.log(JSON.stringify(held, null, 2));
  await ua.closeModal();

  await context.close();
});
