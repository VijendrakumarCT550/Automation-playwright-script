const { test } = require('@playwright/test');
const { loginAsUser } = require('../../utils/helpers');
const ReportsPage = require('../../pages/ReportsPage');

// PURE RECON for the Reports module automation plan (docs/reports-module-automation.md).
// App owner's instruction, 2026-12-01: don't create new users for the Group A ground — find
// users ALREADY mapped at Gujarat > Khavda > S05b/A-06c via the WAM report (logged in as
// Admin, whose scope is unrestricted), read their Personnel name, derive <name>@adani.com,
// and store those as fixed .env credentials (password = BULK_USER_DEFAULT_PASSWORD).
//
// Simpler than clicking through one Role filter value at a time (which the first attempt at
// this got wrong — cross-contaminated results): filter ONLY by Cluster/Site/Work Location,
// then DOWNLOAD the whole WAM report for that location and group its own Role column locally.
// One filter + one download per Work Location, reusing ReportsPage.downloadAndParse() exactly
// as already proven for the RFI status report.
const WORK_LOCATIONS = ['S05b', 'A-06c'];

test('RECON: WAM report download, Gujarat > Khavda > S05b/A-06c, grouped by Role', async ({ browser }) => {
  test.setTimeout(10 * 60 * 1000);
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

  for (const workLocation of WORK_LOCATIONS) {
    console.log(`\n========== ${workLocation} ==========`);
    await reports.openFilter();

    await reports.getFilterField(/cluster/i).click();
    await page.waitForTimeout(400);
    await page.locator('[role="listbox"][data-state="open"] [role="option"]', { hasText: 'Gujarat' }).first().click();
    await page.waitForTimeout(400);

    await reports.getFilterField(/site/i).click();
    await page.waitForTimeout(400);
    await page.locator('[role="listbox"][data-state="open"] [role="option"]', { hasText: 'Khavda' }).first().click();
    await page.waitForTimeout(400);

    const wlField = reports.getFilterField(/work ?location/i);
    if (await wlField.isVisible({ timeout: 3000 }).catch(() => false)) {
      await wlField.click();
      await page.waitForTimeout(400);
      const wlOption = page.locator('[role="listbox"][data-state="open"] [role="option"]', { hasText: workLocation }).first();
      if (await wlOption.isVisible({ timeout: 3000 }).catch(() => false)) {
        await wlOption.click();
      } else {
        console.log(`  Work Location option "${workLocation}" not found under Gujarat>Khavda — skipping.`);
        await page.keyboard.press('Escape').catch(() => {});
        await reports.closeFilterIfOpen();
        continue;
      }
      await page.waitForTimeout(400);
    } else {
      console.log('  No Work Location field visible — skipping.');
      await reports.closeFilterIfOpen();
      continue;
    }

    await reports.clickApply();
    const total = await reports.waitForRealTotalCount({ timeout: 10000 });
    console.log(`  Total Count after filter: ${total}`);

    const { rowCount, rows, headers, emptyReport } = await reports.downloadAndParse(`wam_${workLocation}`);
    console.log(`  Downloaded rows: ${rowCount}, headers: ${JSON.stringify(headers)}, emptyReport=${!!emptyReport}`);

    const byRole = {};
    for (const row of rows) {
      const role = row.Role || row.role;
      const personnel = row.Personnel || row.personnel;
      if (!role || !personnel) continue;
      byRole[role] = byRole[role] || new Set();
      byRole[role].add(personnel);
    }
    const summary = Object.fromEntries(Object.entries(byRole).map(([role, set]) => [role, [...set]]));
    console.log(`  Personnel by Role at ${workLocation}:`);
    console.log(JSON.stringify(summary, null, 1));

    // Reset for the next Work Location.
    await reports.openFilter();
    await reports.resetButton.click().catch(() => {});
    await reports.clickApply().catch(() => {});
  }

  await context.close();
});
