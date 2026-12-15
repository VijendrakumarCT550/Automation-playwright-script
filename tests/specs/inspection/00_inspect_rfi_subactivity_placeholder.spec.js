const { test } = require('@playwright/test');
const { loginAsUser } = require('../../utils/helpers');
const ReportsPage = require('../../pages/ReportsPage');

test('RECON: RFI status report Sub-Activity field real placeholder, after Activity picked', async ({ browser }) => {
  test.setTimeout(2 * 60 * 1000);
  const context = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
  const page = await context.newPage();
  const dashboard = await loginAsUser(page, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);
  await dashboard.goToDashboard();
  await dashboard.revealNavIfCollapsed('Dashboard');
  await dashboard.navItem('Reports').click();
  await page.waitForTimeout(500);
  await dashboard.navItem('RFI status report').click();

  const reports = new ReportsPage(page);
  await reports.waitForLoad(20000);
  await reports.openFilter();
  await reports.selectDropdownOption(reports.getFilterField(/(?<!sub-)activity/i), 'Stringing');

  const comboboxes = await reports.filterPanel.getByRole('combobox').all();
  const names = [];
  for (const cb of comboboxes) {
    names.push({ aria: await cb.getAttribute('aria-label').catch(() => null), placeholder: await cb.getAttribute('placeholder').catch(() => null) });
  }
  console.log('After Activity=Stringing picked:', JSON.stringify(names, null, 1));
  await context.close();
});
