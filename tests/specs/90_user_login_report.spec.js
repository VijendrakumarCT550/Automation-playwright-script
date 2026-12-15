const { test, expect } = require('@playwright/test');
const { loginAsUser } = require('../utils/helpers');
const { checkField, USER_LOGIN_FIELDS } = require('../utils/reports-flow');

// Reports module automation (docs/reports-module-automation.md), Group A spec 5/5: User Login
// Report. Same shape as 85_rfi_status_report.spec.js — full per-field filter coverage, Admin,
// one isolated test per field. No ground-narrowing here (deliberately no `ground` option
// passed): this report has no Cluster/Site/Work Location fields at all (confirmed live in the
// original 5-report recon) — just User and Role, plus a date range not yet covered by a
// combobox-based field check. If a User/Role pick still returns a very large export (this
// report is the one most likely to, since there's no region narrowing available the way the
// other four have), the same download-timeout handling `reports-flow.js`/`ReportsPage`
// already has for RFI status's broad fields applies here too.
test.describe('User Login Report — filter field coverage (Admin)', () => {
  for (const field of USER_LOGIN_FIELDS) {
    test(`filter by ${field.label}`, async ({ browser }) => {
      test.setTimeout(3 * 60 * 1000);
      const context = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
      const page = await context.newPage();
      const dashboard = await loginAsUser(page, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);

      const result = await checkField(dashboard, page, 'User Login Report', USER_LOGIN_FIELDS, field);
      console.log(`\n${field.label}: picked="${result.picked}" total=${result.total} rowCount=${result.rowCount} ` +
        `column=${result.matchingColumn || 'none'} mismatches=${result.columnMismatches}`);
      expect(result.countsMatch, `${field.label}: downloaded row count (${result.rowCount}) should equal Total Count (${result.total})`).toBe(true);
      if (result.matchingColumn) {
        expect(result.columnMismatches, `${field.label}: every row's "${result.matchingColumn}" should equal "${result.picked}"`).toBe(0);
      }
      await context.close();
    });
  }
});
