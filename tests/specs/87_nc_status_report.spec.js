const { test, expect } = require('@playwright/test');
const { loginAsUser } = require('../utils/helpers');
const { checkField, NC_STATUS_FIELDS } = require('../utils/reports-flow');

// Reports module automation (docs/reports-module-automation.md), Group A spec 2/5: NC status
// report. Same shape as 85_rfi_status_report.spec.js (its own header comment explains the
// design — full per-field filter coverage, Admin, one isolated test per field, scoped to a
// ground for fast exports) — NC's field set is RFI's plus a Category field
// (tests/utils/reports-flow.js's NC_STATUS_FIELDS), confirmed live in the original 5-report
// recon.
//
// PAUSED once (2026-12-02) on a suspected "records not visible after filter" app bug, reported
// live. Re-verified against A-06c (where 5 known NCs exist, from spec 86's ground) once the app
// owner said the fix had landed: Total Count=5, 5 rows rendered, 5 downloaded, every field
// correct — genuinely fixed. The EARLIER "every field shows total=0" result was a false alarm on
// our own side, not the app bug recurring: this spec's shared `GROUND` (S05b) has ZERO NC
// activity (all this CR's NC ground work has been at A-06c), so those zeros were legitimately
// correct data for that location, not a broken filter. Using a LOCAL ground override here
// (A-06c) instead of the shared S05b-default `GROUND`, specifically because NC data concentrates
// there, not because every report needs its own ground in general.
const NC_GROUND = { cluster: 'Gujarat', site: 'Khavda', workLocation: 'A-06c' };

test.describe('NC status report — filter field coverage (Admin)', () => {
  for (const field of NC_STATUS_FIELDS) {
    test(`filter by ${field.label}`, async ({ browser }) => {
      test.setTimeout(3 * 60 * 1000);
      const context = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
      const page = await context.newPage();
      const dashboard = await loginAsUser(page, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);

      const result = await checkField(dashboard, page, 'NC status report', NC_STATUS_FIELDS, field, { ground: NC_GROUND });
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
