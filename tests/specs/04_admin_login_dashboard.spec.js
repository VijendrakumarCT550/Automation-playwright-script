// ===========================================================================
// 04 v2 — ADMIN LOGIN + DASHBOARD ON THE NEW ASSIGNMENT MODEL.
// Copy of 04_admin_login_dashboard.spec.js (unchanged, old model). On the new
// model (CR set 2026-10-27, docs/cr-drs-user-management-and-assignment-model.md)
// users are created in DRS, so Admin is roleUsers.ADMIN from
// tests/fixtures/pulse-create-data.json (spec 56's ADMCR on pulse-qa), not the
// .env account. Skips on an environment without that block.
// Passed on pulse-qa 2026-11-02: widgets and the Admin menu (SO Mapping, Users,
// Configuration) as before; Users is still in Pulse's menu.
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/04_admin_login_dashboard.spec.js --workers=1
// ===========================================================================
const { test, expect } = require('@playwright/test');
const LoginPage     = require('../pages/LoginPage');
const DashboardPage = require('../pages/DashboardPage');
// .env ADMIN, or roleUsers.ADMIN on a new-model env (tests/fixtures/pulse-create-data.json).
const { adminCredentials } = require('../utils/helpers');

const { createData: _v2Data } = require('../utils/create-data');
test.skip(!((_v2Data() || {}).roleUsers), 'v2 = new assignment model: needs a roleUsers block for this PULSE_ENV in tests/fixtures/pulse-create-data.json');

test.describe('Admin - Login and Dashboard (v2, new model)', () => {

  test('Admin can login with a fresh session and reach the dashboard', async ({ browser }) => {
    // Admin is an already-active/online account — login and dashboard load
    // complete within about a minute, no long PWA first-run spinner wait needed
    test.setTimeout(3 * 60 * 1000);

    // Fresh session: new context, no cookies/storage carried over, geolocation pre-granted
    const context = await browser.newContext({
      permissions: ['geolocation'],
      geolocation: { latitude: 23.0225, longitude: 72.5714 },
    });
    await context.clearCookies();
    const page = await context.newPage();

    try {
      const login = new LoginPage(page);
      await login.goto();
      const admin = adminCredentials();
      await login.login(admin.email, admin.password);

      await expect(page).not.toHaveURL(/.*\/login.*/i);

      const dashboard = new DashboardPage(page);
      await dashboard.waitForContentOnly();

      // Core dashboard widgets
      await expect(dashboard.rfiDistributionChart).toBeVisible();
      await expect(dashboard.ncDistributionChart).toBeVisible();
      await expect(dashboard.tatSummaryChart).toBeVisible();
      await expect(dashboard.trendAnalysisChart).toBeVisible();
      await expect(dashboard.detailRecordsTab).toBeVisible();

      // Admin-only sidebar links confirm the Admin role loaded (not CI/EE/QI)
      await expect(dashboard.navSOMapping).toBeVisible();
      await expect(dashboard.navUsers).toBeVisible();
      await expect(dashboard.navConfiguration).toBeVisible();
      await expect(dashboard.navAdminRFIUI).toBeVisible();

      // Header shows the Admin role label
      await expect(dashboard.userRoleLabel).toBeVisible();

      await page.screenshot({ path: 'test-results/admin_dashboard.png', fullPage: true });
    } finally {
      await context.close();
    }
  });
});
