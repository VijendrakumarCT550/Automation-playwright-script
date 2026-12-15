const { test } = require('@playwright/test');
const { loginAsUser } = require('../../utils/helpers');

// RECON: confirm the full restriction matrix for EL, QL, CM (CI/EE/QI already confirmed) across
// SO mapping report / WAM report / User Login Report, before building specs 93-95.
const CHECKS = [
  { role: 'EL', envKey: 'REPORT_USER_ROLE_EL_EMAIL' },
  { role: 'QL', envKey: 'REPORT_USER_ROLE_QL_EMAIL' },
  { role: 'CM', envKey: 'REPORT_USER_ROLE_CM_EMAIL' },
];
const REPORTS = ['SO mapping report', 'WAM report', 'User Login Report'];

test('RECON: EL/QL/CM nav-item visibility for SO mapping/WAM/User Login reports', async ({ browser }) => {
  test.setTimeout(5 * 60 * 1000);
  for (const { role, envKey } of CHECKS) {
    const context = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
    const page = await context.newPage();
    const dashboard = await loginAsUser(page, process.env[envKey], process.env.BULK_USER_DEFAULT_PASSWORD);
    await dashboard.goToDashboard();
    await dashboard.revealNavIfCollapsed('Dashboard');
    const reportsParent = dashboard.navItem('Reports');
    if (await reportsParent.isVisible({ timeout: 3000 }).catch(() => false)) {
      await reportsParent.click();
      await page.waitForTimeout(500);
    }
    console.log(`\n${role}:`);
    for (const name of REPORTS) {
      const visible = await dashboard.navItem(name).isVisible({ timeout: 2000 }).catch(() => false);
      console.log(`  "${name}" visible: ${visible}`);
    }
    await context.close();
  }
});
