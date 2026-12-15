const { test } = require('@playwright/test');
const { loginAsUser } = require('../../utils/helpers');
const ReportsPage = require('../../pages/ReportsPage');

// PURE RECON: nail down the RFI status report's full filter field set, INCLUDING the two
// fields that showed up with no accessible name in the first pass (likely Work Location /
// Work Area, cascade-revealed once Cluster/Site/Package are picked). Read-only: Apply is
// never clicked, nothing is downloaded.
test('RECON: RFI status report filter fields after Cluster/Site/Package picked', async ({ browser }) => {
  test.setTimeout(3 * 60 * 1000);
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

  await reports.selectDropdownOption(reports.getFilterField(/cluster/i), 'Gujarat');
  await reports.selectDropdownOption(reports.getFilterField(/site/i), 'Khavda');

  const comboboxes = await reports.filterPanel.getByRole('combobox').all();
  const names = [];
  for (const cb of comboboxes) {
    const aria = await cb.getAttribute('aria-label').catch(() => null);
    const placeholder = await cb.getAttribute('placeholder').catch(() => null);
    names.push({ aria, placeholder });
  }
  console.log('After Cluster+Site picked, combobox fields (aria-label / placeholder):');
  console.log(JSON.stringify(names, null, 1));

  await reports.selectDropdownOption(reports.getFilterField(/package/i), 'Civil');
  const comboboxes2 = await reports.filterPanel.getByRole('combobox').all();
  const names2 = [];
  for (const cb of comboboxes2) {
    const aria = await cb.getAttribute('aria-label').catch(() => null);
    const placeholder = await cb.getAttribute('placeholder').catch(() => null);
    names2.push({ aria, placeholder });
  }
  console.log('\nAfter Cluster+Site+Package=Civil picked, combobox fields:');
  console.log(JSON.stringify(names2, null, 1));

  await context.close();
});
