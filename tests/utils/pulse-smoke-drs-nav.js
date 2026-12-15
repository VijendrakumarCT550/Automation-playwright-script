// Pulse-Smoke's own route into DRS User Management (app owner, 2026-12-09):
// NOT a direct hit on the DRS URL (that's what tests/utils/drs-wam.js's
// openUserManagement does, and every other suite still uses it that way) —
// here we log into PULSE itself as Admin, click the "Users" sidebar item
// (same real user action tests/specs/81_users_tab_new_tab.spec.js proves
// opens a NEW browser tab/popup onto whichever of auth-mgmt-dev/auth-mgmt-uat
// is paired with the current DRS env), and continue the whole user-creation
// / WAM flow INSIDE that popup. Same destination, but reached the way a real
// Admin actually would, not a shortcut URL.
const { drsEnv, drsSuperAdmin } = require('../config/drs-environments');
const { DRS_DESKTOP_CONTEXT } = require('./drs-wam');
const { adminCredentials } = require('./helpers');
const LoginPage = require('../pages/LoginPage');
const DashboardPage = require('../pages/DashboardPage');
const UserAssignmentsPage = require('../drs/pages/UserAssignmentsPage');
const UserManagementUsersPage = require('../drs/pages/UserManagementUsersPage');

// Returns { context, page (Pulse), popup (DRS User Management), ua, um }.
// `context` is the ONE Pulse Admin context both pages (Pulse tab + the DRS
// popup) belong to — closing it closes both.
async function openPulseSmokeUserManagement(browser) {
  const env = drsEnv();
  const context = await browser.newContext(DRS_DESKTOP_CONTEXT);
  const page = await context.newPage();

  const admin = adminCredentials();
  const login = new LoginPage(page);
  await login.goto();
  await login.login(admin.email, admin.password);

  const dashboard = new DashboardPage(page);
  await dashboard.waitForContentOnly();

  const popup = await dashboard.clickUsersAndGetNewTab();
  const ua = new UserAssignmentsPage(popup, env.userManagementUrl);
  const um = new UserManagementUsersPage(popup, env.userManagementUrl);
  // login() goes straight through if the popup already arrived authenticated
  // (a stored session sends /login straight onward); fills the form otherwise.
  await um.login(drsSuperAdmin());

  return { context, page, popup, ua, um };
}

module.exports = { openPulseSmokeUserManagement };
