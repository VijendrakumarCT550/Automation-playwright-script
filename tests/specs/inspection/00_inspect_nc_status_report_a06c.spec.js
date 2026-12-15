const { test } = require('@playwright/test');
const { loginAsUser } = require('../../utils/helpers');
const { openReport } = require('../../utils/reports-flow');
const ReportsPage = require('../../pages/ReportsPage');

// RECON: NC status report filtered to Work Location=A-06c, where we KNOW 5 NCs exist (spec 86's
// ground). If Total Count still reads 0 or the table stays empty here, that's a genuine
// reproduction of the "records not visible" bug — not just a real zero at S05b (which has no
// NC activity historically, a legitimate zero, not a bug).
test('RECON: NC status report @ A-06c (known 5 NCs)', async ({ browser }) => {
  test.setTimeout(3 * 60 * 1000);
  const context = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
  const page = await context.newPage();
  const dashboard = await loginAsUser(page, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);

  const reports = await openReport(dashboard, page, 'NC status report');
  await reports.openFilter();
  await reports.selectDropdownOption(reports.getFilterField(/cluster/i), 'Gujarat');
  await reports.selectDropdownOption(reports.getFilterField(/site/i), 'Khavda');
  await reports.selectDropdownOption(reports.getFilterFieldByPlaceholder('Select Work Location'), 'A-06c');
  await reports.clickApply();
  const total = await reports.waitForRealTotalCount({ timeout: 10000 });
  console.log(`Total Count @ A-06c: ${total}`);

  const rowsOnScreen = await page.locator('.rdg-row[role="row"]').count().catch(() => -1);
  console.log(`Rows actually rendered in the grid: ${rowsOnScreen}`);

  if (total > 0) {
    const { rowCount, rows } = await reports.downloadAndParse('nc_a06c_recon');
    console.log(`Downloaded rowCount: ${rowCount}`);
    console.log(JSON.stringify(rows.slice(0, 3), null, 1));
  }

  await context.close();
});
