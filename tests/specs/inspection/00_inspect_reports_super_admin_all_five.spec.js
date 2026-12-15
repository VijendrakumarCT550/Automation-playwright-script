const { test } = require('@playwright/test');
const { loginAsUser } = require('../../utils/helpers');
const DashboardPage = require('../../pages/DashboardPage');
const ReportsPage = require('../../pages/ReportsPage');

// PURE RECON for the Reports module automation plan (docs/reports-module-automation.md).
// Logs in as the real, pre-provisioned Super Admin (supriya.chaugule@cctech.co.in, per
// DRS_SUPER_ADMIN_EMAIL/DRS_SUPER_ADMIN_PASSWORD in .env — NOT a DRS-granted AGELuserSUPADM,
// which is known-bugged per project_wam_screen_rework_pending) and, for each of the 5 Reports
// nav items, records: whether the nav item is visible, Total Count, and every filter-panel
// field's accessible name — so Group A's 5 specs (RFI/NC/SO mapping/WAM/User Login) can be
// built against confirmed field sets instead of the RFI-only shape ReportsPage.js currently
// documents. Read-only: no filter is ever Applied, no Download is clicked, nothing is created
// or changed.
const REPORTS = ['RFI status report', 'NC status report', 'SO mapping report', 'WAM report', 'User Login Report'];

test('RECON: Super Admin login + all 5 Reports, filter field sets', async ({ browser }) => {
  test.setTimeout(10 * 60 * 1000);
  const context = await browser.newContext({
    permissions: ['geolocation'],
    geolocation: { latitude: 23.0225, longitude: 72.5714 },
  });
  const page = await context.newPage();

  const email = process.env.DRS_SUPER_ADMIN_EMAIL;
  const password = process.env.DRS_SUPER_ADMIN_PASSWORD;
  if (!email || !password) {
    throw new Error('DRS_SUPER_ADMIN_EMAIL / DRS_SUPER_ADMIN_PASSWORD not set in .env');
  }

  console.log(`\n========== LOGIN as Super Admin (${email}) ==========`);
  const dashboard = await loginAsUser(page, email, password);
  await dashboard.goToDashboard();

  const headerText = await page.locator('body').innerText().catch(() => '');
  console.log('Header/role hint present?', /super ?admin/i.test(headerText) ? 'yes (saw "Super Admin" text somewhere)' : 'NOT FOUND in body text');

  await dashboard.revealNavIfCollapsed('Dashboard');
  const reportsParent = dashboard.navItem('Reports');
  await reportsParent.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {
    console.log('!! "Reports" nav item not visible for Super Admin at all.');
  });
  await reportsParent.click().catch(() => {});
  await page.waitForTimeout(800);

  for (const reportName of REPORTS) {
    console.log(`\n========== ${reportName} ==========`);
    const navItem = dashboard.navItem(reportName);
    const visible = await navItem.isVisible({ timeout: 3000 }).catch(() => false);
    console.log('Nav item visible:', visible);
    if (!visible) continue;

    await navItem.click();
    const reports = new ReportsPage(page);
    await reports.waitForLoad(20000).catch((e) => console.log('  waitForLoad failed:', e.message));
    const total = await reports.waitForRealTotalCount({ timeout: 8000 });
    console.log('  Total Count:', total);

    await reports.openFilter().catch((e) => console.log('  openFilter failed:', e.message));
    const comboboxes = await reports.filterPanel.getByRole('combobox').all().catch(() => []);
    const names = [];
    for (const cb of comboboxes) {
      const name = await cb.getAttribute('aria-label').catch(() => null);
      const text = name || (await cb.innerText().catch(() => '')).slice(0, 60);
      names.push(text);
    }
    console.log('  Filter fields (comboboxes), in DOM order:', JSON.stringify(names));

    // Also list any non-combobox inputs (date pickers etc.) inside the panel.
    const textInputs = await reports.filterPanel.locator('input:not([role="combobox"])').all().catch(() => []);
    const inputInfo = [];
    for (const inp of textInputs) {
      const placeholder = await inp.getAttribute('placeholder').catch(() => null);
      const type = await inp.getAttribute('type').catch(() => null);
      inputInfo.push({ placeholder, type });
    }
    console.log('  Other inputs (date/text):', JSON.stringify(inputInfo));

    await reports.closeFilterIfOpen();
  }

  await context.close();
});
