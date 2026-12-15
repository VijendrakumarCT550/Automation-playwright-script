const { test, expect } = require('@playwright/test');
const { loginAsUser } = require('../utils/helpers');
const { checkField, WAM_FIELDS } = require('../utils/reports-flow');
const { GROUND } = require('../utils/reports-ground');

// Reports module automation (docs/reports-module-automation.md), Group A spec 4/5: WAM report.
// Same shape as 85_rfi_status_report.spec.js — full per-field filter coverage, Admin, one
// isolated test per field, scoped to the Reports ground for fast exports. WAM's field set is
// narrow like SO mapping's, with Role instead of Service Order — confirmed live in the
// original 5-report recon and again in the ground-user lookup specs (82/83/84's own
// WAM-report-based verification already exercises this report's download path for real).
test.describe('WAM report — filter field coverage (Admin)', () => {
  for (const field of WAM_FIELDS) {
    test(`filter by ${field.label}`, async ({ browser }) => {
      test.setTimeout(3 * 60 * 1000);
      const context = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
      const page = await context.newPage();
      const dashboard = await loginAsUser(page, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);

      const result = await checkField(dashboard, page, 'WAM report', WAM_FIELDS, field, { ground: GROUND });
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
