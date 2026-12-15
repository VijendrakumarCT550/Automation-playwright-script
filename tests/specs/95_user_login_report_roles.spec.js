const { test, expect } = require('@playwright/test');
const { loginAsUser } = require('../utils/helpers');
const { openReport, pickFirstOption, USER_LOGIN_FIELDS } = require('../utils/reports-flow');
const { ROLE_MATRIX, scopeViolations } = require('../utils/reports-role-matrix');

// Reports module automation (docs/reports-module-automation.md), Group A role-wise pass 5/5:
// User Login Report. Denied to EL, QL, CI, EE, QI, CM (§2.2 — the widest denial list of the 5
// reports) — manifests as both a hidden nav item and a direct URL redirect to /dashboard.
//
// This report has NO Cluster/Site/Work Location columns at all (confirmed live, original
// 5-report recon — just User, Role, and a date range), so `scopeViolations` has nothing to check
// region-wise for any role here and correctly returns empty rather than a false pass — region
// scope genuinely isn't a dimension this report exposes.
const DENIED_ROLES = ['EL', 'QL', 'CI', 'EE', 'QI', 'CM'];
const REPORT_PATH = '/reports/user-login';

test.describe('User Login Report — role-wise access and data accuracy', () => {
  for (const r of ROLE_MATRIX) {
    if (DENIED_ROLES.includes(r.role)) {
      test(`${r.role} is DENIED access`, async ({ browser }) => {
        test.setTimeout(2 * 60 * 1000);
        const context = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
        const page = await context.newPage();
        const dashboard = await loginAsUser(page, r.email, r.password);
        await dashboard.goToDashboard();
        await dashboard.revealNavIfCollapsed('Dashboard');
        const reportsParent = dashboard.navItem('Reports');
        if (await reportsParent.isVisible({ timeout: 3000 }).catch(() => false)) await reportsParent.click();
        await page.waitForTimeout(500);
        const navVisible = await dashboard.navItem('User Login Report').isVisible({ timeout: 2000 }).catch(() => false);
        expect(navVisible, `${r.role}: "User Login Report" nav item should be hidden`).toBe(false);

        await page.goto(`${process.env.BASE_URL}${REPORT_PATH}`);
        await page.waitForTimeout(2000);
        expect(page.url(), `${r.role}: direct URL to ${REPORT_PATH} should redirect away`).not.toContain(REPORT_PATH);

        await context.close();
      });
      continue;
    }

    test(`${r.role}`, async ({ browser }) => {
      test.setTimeout(3 * 60 * 1000);
      expect(r.email, `${r.role}: email must be set`).toBeTruthy();
      const context = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
      const page = await context.newPage();
      const dashboard = await loginAsUser(page, r.email, r.password);

      const reports = await openReport(dashboard, page, 'User Login Report');
      const total = await reports.waitForRealTotalCount();
      console.log(`\n${r.role} (${r.email}): Total Count = ${total}`);
      expect(total, `${r.role}: Total Count should be readable (>= 0)`).toBeGreaterThanOrEqual(0);

      if (r.scope === 'all') {
        await context.close();
        return;
      }

      const downloadLabel = `userlogin_role_${r.role.replace(/[^a-z0-9]/gi, '_')}`;
      // No practical region-narrowing dimension exists on this report (no Cluster/Site/Work
      // Location fields) — CAD/SAD/MU's own WAM-derived visibility can still be broad (walks
      // their design-element ancestry), so their UNFILTERED download is skipped the same way
      // Admin's is, going straight to the Role-filtered check below. Work-Location-scoped roles
      // (PAD/PM) are narrower by nature here and get both checks, same as every other report.
      if (r.scope === 'workLocation') {
        const { rowCount, rows, emptyReport } = await reports.downloadAndParse(downloadLabel);
        expect(emptyReport ? total === 0 : rowCount === total,
          `${r.role}: downloaded row count (${rowCount}) should equal Total Count (${total})`).toBe(true);
        const violations = scopeViolations(rows, r.scope);
        expect(violations.length, `${r.role}: every row should be within its own region scope ("${r.scope}")`).toBe(0);
      }

      // "Download WITH a filter" — Role is the one reliable field here (User is a confirmed app
      // bug, see spec 90's own finding; not used for a role-wise filter check).
      const roleField = USER_LOGIN_FIELDS.find((f) => f.key === 'role');
      await reports.openFilter();
      const picked = await pickFirstOption(reports, roleField.locator(reports));
      await reports.clickApply();
      const filteredTotal = await reports.waitForRealTotalCount();
      const filtered = await reports.downloadAndParse(`${downloadLabel}_role_${picked.replace(/[^a-z0-9]/gi, '_')}`);
      console.log(`  ${r.role} with filter Role="${picked}": total=${filteredTotal} rowCount=${filtered.rowCount}`);
      expect(filtered.emptyReport ? filteredTotal === 0 : filtered.rowCount === filteredTotal,
        `${r.role} (filtered by Role="${picked}"): downloaded row count (${filtered.rowCount}) should equal Total Count (${filteredTotal})`).toBe(true);

      await context.close();
    });
  }
});
