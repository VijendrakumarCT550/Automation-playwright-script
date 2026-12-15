const { test, expect } = require('@playwright/test');
const { loginAsFlowUser } = require('../utils/helpers');
const DashboardPage = require('../pages/DashboardPage');

// ===========================================================================
// 81 — USERS TAB OPENS IN A NEW BROWSER TAB (new feature, app owner confirmed
// live 2026-12-01, on both pulse-qa and pulse-test). Clicking "Users" in the
// sidebar hands off to the DRS "User Management" app in a NEW browser tab,
// the same shape as DRS's own profile-menu hand-off
// (docs/drs-pulse-integration.md). NOT a bug: the destination hostname is
// whichever of auth-mgmt-dev / auth-mgmt-uat is paired with the current DRS
// env — never asserted as a single hardcoded host.
//
// Read-only nav check: no RFI/NC/user ground is created or consumed.
//
// Run: npx cross-env PULSE_ENV=test playwright test tests/specs/81_users_tab_new_tab.spec.js --workers=1 --project=chromium
// ===========================================================================

const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;
const CI_EMAIL = 'CICRyzeUser298@adani.com';

test('Users tab opens auth-mgmt in a new browser tab', async ({ page }) => {
  test.setTimeout(5 * 60 * 1000);
  await loginAsFlowUser(page, CI_EMAIL, PASSWORD);
  const dashboard = new DashboardPage(page);
  await dashboard.goToDashboard().catch(() => {});

  const popup = await dashboard.clickUsersAndGetNewTab();
  expect(popup, 'clicking Users should open a new browser tab').toBeTruthy();

  const url = popup.url();
  console.log(`  Users tab popup landed on: ${url}`);
  expect(url, 'the popup should land on either auth-mgmt-dev or auth-mgmt-uat').toMatch(/^https:\/\/auth-mgmt-(dev|uat)\./);

  await popup.close();
});
