const { test, expect } = require('@playwright/test');
const { loginAsUser } = require('../utils/helpers');
const { openReport, pickFirstOption, SO_MAPPING_FIELDS } = require('../utils/reports-flow');
const { ROLE_MATRIX, scopeViolations } = require('../utils/reports-role-matrix');
const { GROUND } = require('../utils/reports-ground');

// Reports module automation (docs/reports-module-automation.md), Group A role-wise pass 3/5: SO
// mapping report. Unlike RFI/NC, this report has REAL access restrictions (§2.2, confirmed live
// 2026-12-02): denied to CI, EE, QI (same set as WAM Report) — CM is NOT denied, but is
// vendor-scoped (checked separately below). Denial manifests as BOTH the nav item being hidden
// AND a direct URL to /reports/so-mapping redirecting cleanly to /dashboard (confirmed live on
// WAM report for CI; same mechanism assumed here, verified per-role below).
const DENIED_ROLES = ['CI', 'EE', 'QI'];
const REPORT_PATH = '/reports/so-mapping';
// Ground narrowing uses S05b here (not A-06c) — this is the SAME ground specs 88's own
// field-coverage already confirmed has real SO mapping data, no need to switch.
const NARROW_WORK_LOCATION = 'S05b';
// CM's own vendor — same constant every VENDOR-type Reports-ground user (CI, CM) was created
// under (tests/specs/83_reports_user_creation.spec.js's shared VENDOR).
const CM_VENDOR = 'M S CHOUHAN INFRAVENTURES PVT LTD';

test.describe('SO mapping report — role-wise access, scope, vendor-scope and data accuracy', () => {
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
        const navVisible = await dashboard.navItem('SO mapping report').isVisible({ timeout: 2000 }).catch(() => false);
        expect(navVisible, `${r.role}: "SO mapping report" nav item should be hidden`).toBe(false);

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

      const reports = await openReport(dashboard, page, 'SO mapping report');
      const total = await reports.waitForRealTotalCount();
      console.log(`\n${r.role} (${r.email}): Total Count = ${total}`);
      expect(total, `${r.role}: Total Count should be readable (>= 0)`).toBeGreaterThanOrEqual(0);

      if (r.scope === 'all') {
        await context.close();
        return;
      }

      let downloadLabel = `so_role_${r.role.replace(/[^a-z0-9]/gi, '_')}`;
      let narrowedTotal = total;
      if (r.scope === 'cluster' || r.scope === 'site') {
        await reports.openFilter();
        await reports.selectDropdownOption(reports.getFilterField(/cluster/i), GROUND.cluster);
        if (r.scope === 'site') await reports.selectDropdownOption(reports.getFilterField(/site/i), GROUND.site);
        await reports.selectDropdownOption(reports.getFilterFieldByPlaceholder('Work Location'), NARROW_WORK_LOCATION);
        await reports.clickApply();
        narrowedTotal = await reports.waitForRealTotalCount();
        downloadLabel += `_narrowed_${NARROW_WORK_LOCATION}`;
      }

      const { rowCount, rows, emptyReport } = await reports.downloadAndParse(downloadLabel);
      expect(emptyReport ? narrowedTotal === 0 : rowCount === narrowedTotal,
        `${r.role}: downloaded row count (${rowCount}) should equal Total Count (${narrowedTotal})`).toBe(true);

      const violations = scopeViolations(rows, r.scope);
      if (violations.length) console.log(`  ${r.role}: ${violations.length} row(s) OUTSIDE scope:`, JSON.stringify(violations.slice(0, 5)));
      expect(violations.length, `${r.role}: every row should be within its own region scope ("${r.scope}")`).toBe(0);

      // CM's vendor-scope (plan doc §2.2): must see ONLY their own vendor's Service Orders.
      if (r.role === 'CM' && rows.length) {
        const vendorCol = ['Vendor Name', 'Contractor Name', 'Vendor'].find((c) => Object.prototype.hasOwnProperty.call(rows[0], c));
        if (vendorCol) {
          const otherVendor = rows.filter((row) => String(row[vendorCol] || '').trim() !== CM_VENDOR);
          if (otherVendor.length) console.log(`  CM: ${otherVendor.length} row(s) from a DIFFERENT vendor:`, JSON.stringify(otherVendor.slice(0, 3)));
          expect(otherVendor.length, `CM should see only "${CM_VENDOR}"'s Service Orders, found other vendors via column "${vendorCol}"`).toBe(0);
        } else {
          console.log('  CM: no vendor/contractor column found in this download to check vendor-scope against.');
        }
      }

      // "Download WITH a filter" for Work-Location-scoped roles (same reasoning as specs 91/92).
      if (r.scope === 'workLocation') {
        const soField = SO_MAPPING_FIELDS.find((f) => f.key === 'serviceOrder');
        await reports.openFilter();
        const picked = await pickFirstOption(reports, soField.locator(reports));
        await reports.clickApply();
        const filteredTotal = await reports.waitForRealTotalCount();
        const filtered = await reports.downloadAndParse(`${downloadLabel}_so_${picked.replace(/[^a-z0-9]/gi, '_')}`);
        console.log(`  ${r.role} with filter Service Order="${picked}": total=${filteredTotal} rowCount=${filtered.rowCount}`);
        expect(filtered.emptyReport ? filteredTotal === 0 : filtered.rowCount === filteredTotal,
          `${r.role} (filtered by Service Order="${picked}"): downloaded row count (${filtered.rowCount}) should equal Total Count (${filteredTotal})`).toBe(true);
        const filteredViolations = scopeViolations(filtered.rows, r.scope);
        expect(filteredViolations.length, `${r.role}: filtered rows should still be within scope "${r.scope}"`).toBe(0);
      }

      await context.close();
    });
  }
});
