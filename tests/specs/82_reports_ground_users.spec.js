const { test, expect } = require('@playwright/test');
const { loginAsUser } = require('../utils/helpers');
const ReportsPage = require('../pages/ReportsPage');
const { requiredUsers, GROUND } = require('../utils/reports-ground');

// Reports module automation (docs/reports-module-automation.md), Group A ground check.
//
// Logs in as Admin and confirms, via the WAM report, that every user Group A's 5 report specs
// will log in as (tests/utils/reports-ground.js) is ACTUALLY WAM-mapped at Gujarat > Khavda >
// S05b right now — not created fresh, per the app owner's instruction (2026-12-01: use who's
// already there). This is the ground precondition for every other Reports spec: if WAM data
// ever gets reset (it has before, see project_wam_screen_rework_pending's redeploy finding),
// this spec fails loudly and specifically, instead of 5 report specs failing mysteriously at
// login or at an empty "Pending with me".
//
// Super Admin excluded on purpose (app owner: "leave super admin later we will include").
// Management User is mapped at Site level (Gujarat>Khavda, same as Site Admin) — app owner,
// 2026-12-02: keep it there, not Work Area (see reports-role-configs.js's own comment for why).
//
// THREE SEPARATE TESTS, each its own fresh context/login — confirmed live (2026-12-01) that
// running a second filtered download in the SAME page session makes the Filter button
// unresolvable afterwards (the WAM report nav item is a no-op when already on /reports/wam,
// so a second "fresh" load never actually happens — same class of bug as goToMyTasks not
// moving a page already under /my-tasks/...). One query per test avoids it entirely and
// matches what the recon scripts already proved reliable in isolation.
const users = requiredUsers();

async function openWamReport(page) {
  const dashboard = await loginAsUser(page, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);
  await dashboard.goToDashboard();
  await dashboard.revealNavIfCollapsed('Dashboard');
  await dashboard.navItem('Reports').click();
  await page.waitForTimeout(500);
  await dashboard.navItem('WAM report').click();
  const reports = new ReportsPage(page);
  await reports.waitForLoad(20000);
  return reports;
}

async function selectComboboxOption(page, field, optionText) {
  await field.click();
  await page.waitForTimeout(400);
  await page.locator('[role="listbox"][data-state="open"] [role="option"]', { hasText: optionText }).first().click();
  await page.waitForTimeout(400);
}

test.describe('Reports ground: required users are WAM-mapped (Gujarat > Khavda > S05b)', () => {
  for (const u of users) {
    expect(u.email, `${u.role}: ${u.envKey} must be set in .env`).toBeTruthy();
  }

  test('Work-Location-scoped roles (PAD/PM/EL/QL/CM/CI/EE/QI)', async ({ browser }) => {
    test.setTimeout(3 * 60 * 1000);
    const context = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
    const page = await context.newPage();
    const reports = await openWamReport(page);

    await reports.openFilter();
    await selectComboboxOption(page, reports.getFilterField(/cluster/i), GROUND.cluster);
    await selectComboboxOption(page, reports.getFilterField(/site/i), GROUND.site);
    await selectComboboxOption(page, reports.getFilterField(/work ?location/i), GROUND.workLocation);
    await reports.clickApply();
    await reports.waitForRealTotalCount();
    const { rows } = await reports.downloadAndParse('ground_check_work_location');

    const scoped = users.filter((u) => u.scope === 'workLocation');
    const results = scoped.map((u) => ({
      role: u.role, email: u.email,
      mapped: rows.some((r) => String(r.Personnel || '').trim() === u.username && String(r.Role || '').trim() === u.wamRoleLabel),
    }));
    console.log('\nWork-Location-scoped ground users:');
    console.table(results);
    for (const r of results) expect(r.mapped, `${r.role} (${r.email}) must be WAM-mapped at Gujarat>Khavda>S05b`).toBe(true);

    await context.close();
  });

  test('Cluster Admin (Gujarat)', async ({ browser }) => {
    test.setTimeout(2 * 60 * 1000);
    const context = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
    const page = await context.newPage();
    const reports = await openWamReport(page);

    await reports.openFilter();
    await selectComboboxOption(page, reports.getFilterField(/role/i), 'Cluster Admin');
    await reports.clickApply();
    await reports.waitForRealTotalCount();
    const { rows } = await reports.downloadAndParse('ground_check_cluster_admin');

    const u = users.find((u) => u.scope === 'cluster');
    const mapped = rows.some((r) => String(r.Personnel || '').trim() === u.username && String(r.Cluster || '').trim() === GROUND.cluster);
    console.log(`\nCluster Admin (${u.email}) mapped at ${GROUND.cluster}: ${mapped}`);
    expect(mapped, `${u.role} (${u.email}) must be WAM-mapped at Cluster=${GROUND.cluster}`).toBe(true);

    await context.close();
  });

  // Site-scoped roles: Site Admin AND Management User (app owner, 2026-12-02: keep MU at Site
  // level, not Work Area) — each needs its OWN Role-filtered download, one test per role, same
  // "one query per test" isolation reasoning as the rest of this file.
  for (const roleLabel of ['Site Admin', 'Management User']) {
    test(`${roleLabel} (Gujarat > Khavda)`, async ({ browser }) => {
      test.setTimeout(2 * 60 * 1000);
      const context = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
      const page = await context.newPage();
      const reports = await openWamReport(page);

      await reports.openFilter();
      await selectComboboxOption(page, reports.getFilterField(/role/i), roleLabel);
      await reports.clickApply();
      await reports.waitForRealTotalCount();
      const { rows } = await reports.downloadAndParse(`ground_check_${roleLabel.replace(/\s+/g, '_').toLowerCase()}`);

      const u = users.find((u) => u.wamRoleLabel === roleLabel);
      const mapped = rows.some((r) =>
        String(r.Personnel || '').trim() === u.username &&
        String(r.Cluster || '').trim() === GROUND.cluster &&
        String(r.Site || '').trim() === GROUND.site);
      console.log(`\n${roleLabel} (${u.email}) mapped at ${GROUND.cluster}>${GROUND.site}: ${mapped}`);
      expect(mapped, `${u.role} (${u.email}) must be WAM-mapped at ${GROUND.cluster}>${GROUND.site}`).toBe(true);

      await context.close();
    });
  }
});
