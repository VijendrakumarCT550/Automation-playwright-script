const { test } = require('@playwright/test');
const { loginAsUser } = require('../../utils/helpers');
const ReportsPage = require('../../pages/ReportsPage');

test('RECON: WAM report, Management User (Role filter only), find a Gujarat/Khavda CR-batch one', async ({ browser }) => {
  test.setTimeout(6 * 60 * 1000);
  const context = await browser.newContext({
    permissions: ['geolocation'],
    geolocation: { latitude: 23.0225, longitude: 72.5714 },
  });
  const page = await context.newPage();

  const dashboard = await loginAsUser(page, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);
  await dashboard.goToDashboard();
  await dashboard.revealNavIfCollapsed('Dashboard');
  await dashboard.navItem('Reports').click();
  await page.waitForTimeout(500);
  await dashboard.navItem('WAM report').click();

  const reports = new ReportsPage(page);
  await reports.waitForLoad(20000);

  await reports.openFilter();
  await reports.getFilterField(/role/i).click();
  await page.waitForTimeout(400);
  await page.locator('[role="listbox"][data-state="open"] [role="option"]', { hasText: 'Management User' }).first().click();
  await page.waitForTimeout(400);
  await reports.clickApply();
  const total = await reports.waitForRealTotalCount({ timeout: 10000 });
  console.log('Total Management User rows:', total);

  const { rows } = await reports.downloadAndParse('wam_management_user_all');
  console.log('All Management User rows:', JSON.stringify(rows, null, 1));

  await context.close();
});
