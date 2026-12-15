const { test } = require('@playwright/test');
const { loginAsUser } = require('../../utils/helpers');

// RECON: how does "WAM Report is not accessible to CI" actually manifest? Hidden nav item,
// a redirect, an error page, or something else? Needed before building spec 94's assertion.
test('RECON: CI login - is WAM report nav item visible at all?', async ({ browser }) => {
  test.setTimeout(2 * 60 * 1000);
  const context = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
  const page = await context.newPage();
  const dashboard = await loginAsUser(page, process.env.REPORT_USER_ROLE_CI_EMAIL, process.env.BULK_USER_DEFAULT_PASSWORD);
  await dashboard.goToDashboard();
  await dashboard.revealNavIfCollapsed('Dashboard');

  const reportsParent = dashboard.navItem('Reports');
  const reportsVisible = await reportsParent.isVisible({ timeout: 3000 }).catch(() => false);
  console.log('Reports parent nav visible for CI:', reportsVisible);
  if (reportsVisible) {
    await reportsParent.click();
    await page.waitForTimeout(500);
    for (const name of ['RFI status report', 'NC status report', 'SO mapping report', 'WAM report', 'User Login Report']) {
      const visible = await dashboard.navItem(name).isVisible({ timeout: 2000 }).catch(() => false);
      console.log(`  "${name}" nav item visible:`, visible);
    }
  }

  // Also try navigating directly by URL, in case the nav item is just hidden but the route
  // itself still works (or shows an explicit "not authorized" page).
  await page.goto(`${process.env.BASE_URL}/reports/wam`);
  await page.waitForTimeout(2000);
  console.log('Direct URL to /reports/wam -> landed at:', page.url());
  const bodyText = await page.locator('body').innerText().catch(() => '');
  console.log('Body text (first 300 chars):', bodyText.slice(0, 300).replace(/\n+/g, ' | '));

  await context.close();
});
