const { test } = require('@playwright/test');
const { drsEnv, drsSuperAdmin } = require('../../config/drs-environments');
const UserAssignmentsPage = require('../../drs/pages/UserAssignmentsPage');

const ENV = drsEnv();

test('RECON: Management User (MURPT) - Roles Held, re-check after a delay', async ({ browser }) => {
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
