const { test } = require('@playwright/test');
const { loginAsUser } = require('../../utils/helpers');
const { openReport } = require('../../utils/reports-flow');

// RECON: Management User's unfiltered RFI status Total Count was IDENTICAL to Cluster Admin's
// (51,551) in spec 91's first run — MU is only WAM-mapped at Gujarat>Khavda>S05b>BL01, so its
// own total should be tiny like the other scoped roles, not cluster-wide. Checking whether MU
// can see data at a Work Location it is NOT mapped to (A-06c) — if yes, that's a real scope gap
// (or deliberate broader design), not just an unfiltered-view quirk.
test('RECON: Management User - can it see A-06c (not its own WAM place)?', async ({ browser }) => {
  test.setTimeout(3 * 60 * 1000);
  const context = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
  const page = await context.newPage();
  const dashboard = await loginAsUser(page, process.env.REPORT_USER_ROLE_MU_EMAIL, process.env.BULK_USER_DEFAULT_PASSWORD);

  const reports = await openReport(dashboard, page, 'RFI status report');
  const unfilteredTotal = await reports.waitForRealTotalCount({ timeout: 10000 });
  console.log(`MU unfiltered Total Count: ${unfilteredTotal}`);

  await reports.openFilter();
  await reports.selectDropdownOption(reports.getFilterField(/cluster/i), 'Gujarat');
  await reports.selectDropdownOption(reports.getFilterField(/site/i), 'Khavda');
  await reports.selectDropdownOption(reports.getFilterFieldByPlaceholder('Select Work Location'), 'A-06c');
  await reports.clickApply();
  const a06cTotal = await reports.waitForRealTotalCount({ timeout: 10000 });
  console.log(`MU Total Count filtered to A-06c (NOT MU's own WAM place): ${a06cTotal}`);

  await reports.openFilter();
  await reports.resetButton.click();
  await reports.clickApply();
  await reports.openFilter();
  await reports.selectDropdownOption(reports.getFilterField(/cluster/i), 'Gujarat');
  await reports.selectDropdownOption(reports.getFilterField(/site/i), 'Khavda');
  await reports.selectDropdownOption(reports.getFilterFieldByPlaceholder('Select Work Location'), 'S05b');
  await reports.clickApply();
  const s05bTotal = await reports.waitForRealTotalCount({ timeout: 10000 });
  console.log(`MU Total Count filtered to S05b (MU's OWN WAM place): ${s05bTotal}`);

  await context.close();
});
