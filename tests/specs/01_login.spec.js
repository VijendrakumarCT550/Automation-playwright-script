// ===========================================================================
// 01 v2 — CI / EE / QI LOGIN ON THE NEW ASSIGNMENT MODEL.
// Copy of 01_login.spec.js. Since 2026-11-02 BOTH read CI / EE / QI from .env
// (helpers.roleCredentialsFor here), where the app owner sets the CR batch
// (DRS-created, DRS-mapped by specs 56/57) for pulse-qa - so this v2 differs
// only in running solely on a new-model environment (it skips without the rfi
// block of tests/fixtures/pulse-create-data.json).
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/01_login.spec.js --workers=1
// ===========================================================================
const { test, expect } = require('@playwright/test');
const fs = require('fs');
const LoginPage      = require('../pages/LoginPage');
const DashboardPage  = require('../pages/DashboardPage');
const { roleCredentialsFor } = require('../utils/helpers');
const { createData: _v2Data, envAssignees } = require('../utils/create-data');
const _v2 = _v2Data() || {};
test.skip(!(_v2.rfi), 'v2 = new assignment model: needs the rfi block for this PULSE_ENV in tests/fixtures/pulse-create-data.json');


test.describe('Login - all roles', () => {

  // Full login sequence including the NN% loading screen.
  // The spinner can take 3–5 minutes; we wait for a real dashboard element
  // rather than polling percentages.
  async function loginAndWaitForDashboard(page, email, password) {
    const loginPage = new LoginPage(page);
    await loginPage.goto();
    await loginPage.login(email, password);

    // login() already waits for URL to leave /login and networkidle.
    // Now wait for the post-login loading spinner to finish by watching
    // for the first element that only appears on the loaded dashboard.
    const dashboard = new DashboardPage(page);
    await dashboard.waitForLoad();
  }

  test('CI user can login and reach dashboard', async ({ page }) => {
    await loginAndWaitForDashboard(page, roleCredentialsFor('CI').email, roleCredentialsFor('CI').password);

    fs.mkdirSync('test-results', { recursive: true });
    fs.writeFileSync('test-results/ci_dashboard.html', await page.content());
    await page.screenshot({ path: 'test-results/ci_dashboard.png', fullPage: true });

    console.log('CI post-login URL:', page.url());

    const navItems = await page.$$eval(
      'nav a, [class*="sidebar"] a, [class*="nav"] a',
      els => els.map(el => el.innerText.trim()).filter(Boolean)
    );
    console.log('CI NAV ITEMS:', navItems);

    const buttons = await page.$$eval('button', els =>
      els.map(el => el.innerText.trim()).filter(Boolean)
    );
    console.log('CI BUTTONS:', buttons);

    await expect(page).not.toHaveURL(/.*\/login.*/i);
    // waitForLoad() may land on /dashboard or /my-tasks depending on cache state;
    // accept any landmark content from either page
    const appContent = page.locator('text=RFI Distribution')
      .or(page.locator('text=Create RFI'))
      .or(page.locator('text=Pending with me'));
    await expect(appContent.first()).toBeVisible();
  });

  test('EE user can login and reach dashboard', async ({ page }) => {
    await loginAndWaitForDashboard(page, roleCredentialsFor('EE').email, roleCredentialsFor('EE').password);

    fs.writeFileSync('test-results/ee_dashboard.html', await page.content());
    await page.screenshot({ path: 'test-results/ee_dashboard.png', fullPage: true });

    console.log('EE post-login URL:', page.url());

    const navItems = await page.$$eval(
      'nav a, [class*="sidebar"] a, [class*="nav"] a',
      els => els.map(el => el.innerText.trim()).filter(Boolean)
    );
    console.log('EE NAV ITEMS:', navItems);

    await expect(page).not.toHaveURL(/.*\/login.*/i);
  });

  test('QI user can login and reach dashboard', async ({ page }) => {
    await loginAndWaitForDashboard(page, roleCredentialsFor('QI').email, roleCredentialsFor('QI').password);

    fs.writeFileSync('test-results/qi_dashboard.html', await page.content());
    await page.screenshot({ path: 'test-results/qi_dashboard.png', fullPage: true });

    console.log('QI post-login URL:', page.url());

    const navItems = await page.$$eval(
      'nav a, [class*="sidebar"] a, [class*="nav"] a',
      els => els.map(el => el.innerText.trim()).filter(Boolean)
    );
    console.log('QI NAV ITEMS:', navItems);

    await expect(page).not.toHaveURL(/.*\/login.*/i);
  });
});
