const { test, expect } = require('@playwright/test');
const { loginAsUser } = require('../utils/helpers');
const { openReport, pickFirstOption, NC_STATUS_FIELDS } = require('../utils/reports-flow');
const { ROLE_MATRIX, scopeViolations } = require('../utils/reports-role-matrix');

// Reports module automation (docs/reports-module-automation.md), Group A role-wise pass 2/5: NC
// status report. Same shape as 91_rfi_status_report_roles.spec.js — NC status has no role
// restriction either (only WAM/User Login do). Narrows Cluster/Site-scoped roles (CAD/SAD/MU) to
// A-06c, not S05b — confirmed live (spec 87) that NC activity is concentrated there; S05b
// genuinely has none, which would make those roles' checks trivially pass on 0 rows instead of
// proving anything.
const NARROW_WORK_LOCATION = 'A-06c';

test.describe('NC status report — role-wise access, scope and data accuracy', () => {
  for (const r of ROLE_MATRIX) {
    test(`${r.role}`, async ({ browser }) => {
      test.setTimeout(3 * 60 * 1000);
      expect(r.email, `${r.role}: email must be set`).toBeTruthy();
      const context = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
      const page = await context.newPage();
      const dashboard = await loginAsUser(page, r.email, r.password);

      const reports = await openReport(dashboard, page, 'NC status report');
      const total = await reports.waitForRealTotalCount();
      console.log(`\n${r.role} (${r.email}): Total Count = ${total}`);
      expect(total, `${r.role}: Total Count should be readable (>= 0)`).toBeGreaterThanOrEqual(0);

      if (r.scope === 'all') {
        await context.close();
        return;
      }

      let downloadLabel = `nc_role_${r.role.replace(/[^a-z0-9]/gi, '_')}`;
      let narrowedTotal = total;
      if (r.scope === 'cluster' || r.scope === 'site') {
        await reports.openFilter();
        await reports.selectDropdownOption(reports.getFilterField(/cluster/i), 'Gujarat');
        if (r.scope === 'site') await reports.selectDropdownOption(reports.getFilterField(/site/i), 'Khavda');
        await reports.selectDropdownOption(reports.getFilterFieldByPlaceholder('Select Work Location'), NARROW_WORK_LOCATION);
        await reports.clickApply();
        narrowedTotal = await reports.waitForRealTotalCount();
        downloadLabel += `_narrowed_${NARROW_WORK_LOCATION}`;
      }

      const { rowCount, rows, emptyReport } = await reports.downloadAndParse(downloadLabel);
      expect(emptyReport ? narrowedTotal === 0 : rowCount === narrowedTotal,
        `${r.role}: downloaded row count (${rowCount}) should equal Total Count (${narrowedTotal})`).toBe(true);

      const violations = scopeViolations(rows, r.scope);
      if (violations.length) {
        console.log(`  ${r.role}: ${violations.length} row(s) OUTSIDE scope "${r.scope}":`, JSON.stringify(violations.slice(0, 5)));
      }
      expect(violations.length, `${r.role}: every row should be within its own region scope ("${r.scope}")`).toBe(0);

      // "Download WITH a filter" (plan doc §3, item 3) — see 91_rfi_status_report_roles.spec.js's
      // own comment for why this only runs for Work-Location-scoped roles.
      if (r.scope === 'workLocation') {
        const statusField = NC_STATUS_FIELDS.find((f) => f.key === 'status');
        await reports.openFilter();
        const picked = await pickFirstOption(reports, statusField.locator(reports));
        await reports.clickApply();
        const filteredTotal = await reports.waitForRealTotalCount();
        const filtered = await reports.downloadAndParse(`${downloadLabel}_status_${picked.replace(/[^a-z0-9]/gi, '_')}`);
        console.log(`  ${r.role} with filter Status="${picked}": total=${filteredTotal} rowCount=${filtered.rowCount}`);
        expect(filtered.emptyReport ? filteredTotal === 0 : filtered.rowCount === filteredTotal,
          `${r.role} (filtered by Status="${picked}"): downloaded row count (${filtered.rowCount}) should equal Total Count (${filteredTotal})`).toBe(true);
        if (filtered.rows.length && Object.prototype.hasOwnProperty.call(filtered.rows[0], 'NC Status')) {
          const wrong = filtered.rows.filter((row) => String(row['NC Status'] || '').trim() !== picked).length;
          expect(wrong, `${r.role}: every filtered row's NC Status should equal "${picked}"`).toBe(0);
        }
        const filteredViolations = scopeViolations(filtered.rows, r.scope);
        expect(filteredViolations.length, `${r.role}: filtered rows should still be within scope "${r.scope}"`).toBe(0);
      }

      await context.close();
    });
  }
});
