const { test, expect } = require('@playwright/test');
const { loginAsUser } = require('../utils/helpers');
const { openReport, pickFirstOption, WAM_FIELDS } = require('../utils/reports-flow');
const { ROLE_MATRIX, scopeViolations } = require('../utils/reports-role-matrix');
const { GROUND } = require('../utils/reports-ground');

// Reports module automation (docs/reports-module-automation.md), Group A role-wise pass 4/5: WAM
// report. Denied to CI, EE, QI (§2.2, confirmed live 2026-12-02) — manifests as both a hidden
// nav item and a direct URL redirect to /dashboard.
//
// NOT a real finding (ruled out live, 2026-12-02): an early run showed Cluster Admin and
// Management User reading Total Count = 0 unfiltered, while Site Admin (narrower scope, same
// cluster) read 4,619 — looked like a genuine access gap. It was purely our own wait logic: each
// spec call here hardcoded `waitForRealTotalCount({ timeout: 10000 })`, overriding
// ReportsPage.waitForRealTotalCount()'s real default and racing a dataset the grid's
// infinite-scroll pagination hadn't finished loading (confirmed via the "Loading more..."
// spinner staying visible well past 10s for large role datasets, and for Admin's own unfiltered
// total — the single heaviest dataset of all). Fixed in two places: the shared
// `waitForRealTotalCount()` now also waits out that spinner and defaults to a 60s budget instead
// of 10s, and the hardcoded `{ timeout: 10000 }` overrides were removed from every call site here
// (and specs 82/91/92/93/95) that had been silently defeating it. Re-run isolated AND at full
// default concurrency (8 workers): every role now reads real, stable, non-zero totals — CAD
// 4,803 (narrowed 57), SAD 4,624 (narrowed 57), MU 4,624 (narrowed 57, matches SAD exactly, same
// as RFI/NC), Admin 5,165. No access issue.
const DENIED_ROLES = ['CI', 'EE', 'QI'];
const REPORT_PATH = '/reports/wam';
const NARROW_WORK_LOCATION = 'S05b';

test.describe('WAM report — role-wise access, scope and data accuracy', () => {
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
        const navVisible = await dashboard.navItem('WAM report').isVisible({ timeout: 2000 }).catch(() => false);
        expect(navVisible, `${r.role}: "WAM report" nav item should be hidden`).toBe(false);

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

      const reports = await openReport(dashboard, page, 'WAM report');
      const total = await reports.waitForRealTotalCount();
      console.log(`\n${r.role} (${r.email}): Total Count = ${total}`);
      expect(total, `${r.role}: Total Count should be readable (>= 0)`).toBeGreaterThanOrEqual(0);

      if (r.scope === 'all') {
        await context.close();
        return;
      }

      let downloadLabel = `wam_role_${r.role.replace(/[^a-z0-9]/gi, '_')}`;
      let narrowedTotal = total;
      if (r.scope === 'cluster' || r.scope === 'site') {
        await reports.openFilter();
        await reports.selectDropdownOption(reports.getFilterField(/cluster/i), GROUND.cluster);
        if (r.scope === 'site') await reports.selectDropdownOption(reports.getFilterField(/site/i), GROUND.site);
        await reports.selectDropdownOption(reports.getFilterFieldByPlaceholder('Work Location'), NARROW_WORK_LOCATION);
        await reports.clickApply();
        narrowedTotal = await reports.waitForRealTotalCount();
        console.log(`  ${r.role} narrowed (Cluster=${GROUND.cluster}${r.scope === 'site' ? `, Site=${GROUND.site}` : ''}, Work Location=${NARROW_WORK_LOCATION}): Total Count = ${narrowedTotal}`);
        downloadLabel += `_narrowed_${NARROW_WORK_LOCATION}`;
      }

      const { rowCount, rows, emptyReport } = await reports.downloadAndParse(downloadLabel);
      expect(emptyReport ? narrowedTotal === 0 : rowCount === narrowedTotal,
        `${r.role}: downloaded row count (${rowCount}) should equal Total Count (${narrowedTotal})`).toBe(true);

      const violations = scopeViolations(rows, r.scope);
      if (violations.length) console.log(`  ${r.role}: ${violations.length} row(s) OUTSIDE scope:`, JSON.stringify(violations.slice(0, 5)));
      expect(violations.length, `${r.role}: every row should be within its own region scope ("${r.scope}")`).toBe(0);

      if (r.scope === 'workLocation') {
        const roleField = WAM_FIELDS.find((f) => f.key === 'role');
        await reports.openFilter();
        const picked = await pickFirstOption(reports, roleField.locator(reports));
        await reports.clickApply();
        const filteredTotal = await reports.waitForRealTotalCount();
        const filtered = await reports.downloadAndParse(`${downloadLabel}_role_${picked.replace(/[^a-z0-9]/gi, '_')}`);
        console.log(`  ${r.role} with filter Role="${picked}": total=${filteredTotal} rowCount=${filtered.rowCount}`);
        expect(filtered.emptyReport ? filteredTotal === 0 : filtered.rowCount === filteredTotal,
          `${r.role} (filtered by Role="${picked}"): downloaded row count (${filtered.rowCount}) should equal Total Count (${filteredTotal})`).toBe(true);
        const filteredViolations = scopeViolations(filtered.rows, r.scope);
        expect(filteredViolations.length, `${r.role}: filtered rows should still be within scope "${r.scope}"`).toBe(0);
      }

      await context.close();
    });
  }
});
