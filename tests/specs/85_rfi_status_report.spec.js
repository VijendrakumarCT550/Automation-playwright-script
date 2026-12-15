const { test, expect } = require('@playwright/test');
const { loginAsUser } = require('../utils/helpers');
const { openReport, RFI_STATUS_FIELDS, checkField } = require('../utils/reports-flow');
const { GROUND } = require('../utils/reports-ground');

// Reports module automation (docs/reports-module-automation.md), Group A spec 1/5: RFI
// status report. One job per the golden rule's tier-1 specs: prove this one report's filter
// fields and role-wise access/data-accuracy, on the Group A ground (tests/utils/reports-ground.js,
// Gujarat > Khavda > S05b).
//
// PART 1 — full per-field filter coverage (app owner, 2026-12-01: "per report should be
// filter coverage depth" = every field, not a representative one). Run as Admin (sees every
// value), one test per field so one field's failure doesn't block the rest. Each test picks
// that field's (and its prerequisite's, if any) FIRST available option — never a hardcoded
// value — Applies, and checks the download's row count matches the on-screen Total Count,
// plus (where a matching Excel column exists) every row actually carries the picked value.
test.describe('RFI status report — filter field coverage (Admin)', () => {
  // Each field gets its OWN fresh context/login — confirmed live (2026-12-01) that a slow
  // admin-wide export in one field's test can leave the shared page in a state where the
  // NEXT field's navigation also fails, turning one real issue into several confusing ones.
  // Isolating per field means one field's failure (or a genuinely slow export) never takes
  // any other field down with it.
  for (const field of RFI_STATUS_FIELDS) {
    test(`filter by ${field.label}`, async ({ browser }) => {
      test.setTimeout(3 * 60 * 1000);
      const context = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
      const page = await context.newPage();
      const dashboard = await loginAsUser(page, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);

      const result = await checkField(dashboard, page, 'RFI status report', RFI_STATUS_FIELDS, field, { ground: GROUND });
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
