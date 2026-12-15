// ===========================================================================
// Pulse-Smoke, Stage 25 — REPORT DOWNLOAD, EVERY FIXED ROLE. Queue item 14
// (app owner, 2026-12-11: build order 13 -> 14 -> 15 -> 11).
//
// Positive flow only (golden rule, CLAUDE.md): for each of the 11 fixed
// roles, open the RFI status report and the NC status report, confirm the
// report is accessible with a readable Total Count, and that a download
// actually produces a file whose row count matches what's on screen. Deep
// per-report filter-field coverage and the full role-access/scope matrix
// already live in tests/specs/85/87/88/89/90 + 91-95 (see
// [[project_reports_feature_research]]) — this stage only proves the SAME
// fixed roster this suite reuses everywhere else can reach + download these
// two reports, nothing more.
//
// Cluster/Site-scoped roles (CAD/SAD) see tens of thousands of rows
// unfiltered (same class of issue spec 85 hit) — narrowed to this roster's
// own Work Location (A-06c) before downloading, purely so the download
// stays fast; Work-Location-scoped roles (PAD/PM/EL/QL/EE/QI/CI/CM) are
// already narrow by their own WAM mapping, so they download unfiltered.
// Admin is accessibility + a readable Total Count only (same reason spec 91
// skips its own download for Admin: an admin-wide export of the whole
// deployment is impractical to download in a smoke check).
// ===========================================================================
const { test, expect } = require('@playwright/test');
const { loginAsFlowUser, adminFreshLogin } = require('../utils/helpers');
const { pulseSmokeUser } = require('../utils/pulse-smoke-users');
const { ROLE_CONFIGS } = require('../fixtures/pulse-smoke/roles');
const { openReport } = require('../utils/reports-flow');

async function loginAsRole(page, role) {
  const { email, password } = pulseSmokeUser(role);
  return loginAsFlowUser(page, email, password, { navigateToMyTasks: false });
}

const NARROW_WORK_LOCATION = 'A-06c';
const BROAD_SCOPES = ['cluster', 'site'];
const ROLES = Object.keys(ROLE_CONFIGS);

async function checkReport(dashboard, reports_page, reportName, { placeLevel }) {
  const reports = await openReport(dashboard, reports_page, reportName);
  const total = await reports.waitForRealTotalCount();
  expect(total, `${reportName}: Total Count should be readable (>= 0)`).toBeGreaterThanOrEqual(0);

  if (placeLevel === 'none') {
    // Admin: accessibility + readable total only, see header comment.
    return { total, rowCount: null };
  }

  if (BROAD_SCOPES.includes(placeLevel)) {
    await reports.openFilter();
    await reports.selectDropdownOption(reports.getFilterFieldByPlaceholder('Select Work Location'), NARROW_WORK_LOCATION);
    await reports.clickApply();
  }

  const narrowedTotal = await reports.waitForRealTotalCount();
  const { rowCount, emptyReport } = await reports.downloadAndParse(`ps25_${reportName.replace(/[^a-z0-9]/gi, '_')}`);
  expect(
    emptyReport ? narrowedTotal === 0 : rowCount === narrowedTotal,
    `${reportName}: downloaded row count (${rowCount}) should equal Total Count (${narrowedTotal})`
  ).toBe(true);
  return { total: narrowedTotal, rowCount };
}

// ONE report per test, each its own fresh page/session — confirmed live
// (spec 82's own comment, reproduced here) that a second filtered download
// in the SAME page session leaves the Filter button unresolvable: the
// report's own nav item is a no-op when the page is already on that
// report's route, so the "fresh" load bounce-through-Dashboard never
// actually re-fires for it. PS25's first attempt hit exactly this (every
// role's NC status report timed out waiting for its own nav item after RFI
// status report had already been opened in the same test).
test.describe('Pulse-Smoke Stage 25 - report download, every fixed role', () => {
  for (const prefix of ROLES) {
    const cfg = ROLE_CONFIGS[prefix];
    for (const reportName of ['RFI status report', 'NC status report']) {
      test(`${prefix} (${cfg.role}): ${reportName} download`, async ({ page, browser }) => {
        test.setTimeout(5 * 60 * 1000);
        let adminContext = null;
        try {
          let dashboard;
          if (prefix === 'ADM') {
            const session = await adminFreshLogin(browser);
            adminContext = session.context;
            page = session.page;
            dashboard = session.dashboard;
          } else {
            dashboard = await loginAsRole(page, prefix);
          }

          const result = await checkReport(dashboard, page, reportName, cfg);
          console.log(`  ${cfg.role} ${reportName}: total=${result.total} rowCount=${result.rowCount}`);
        } finally {
          if (adminContext) await adminContext.close().catch(() => {});
        }
      });
    }
  }
});
