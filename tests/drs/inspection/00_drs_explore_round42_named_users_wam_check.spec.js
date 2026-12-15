const { test } = require('@playwright/test');
const { drsEnv, drsSuperAdmin } = require('../../config/drs-environments');
const UserAssignmentsPage = require('../pages/UserAssignmentsPage');

// ===========================================================================
// ONE-OFF: app owner asked (2026-11-30) to confirm Vikram / Jay Kishan / Udit
// are WAM-mapped on drs-dev, after a new PR deployed to Pulse (likely the WAM
// CI-vs-EE "Add to this place" inconsistency fix). Not part of any suite -
// a read-only name search on the User Assignments screen (User Management app).
// ===========================================================================

const ENV = drsEnv();
const NAMES = ['Vikram', 'Jay Kishan', 'Udit'];

test('check Vikram / Jay Kishan / Udit WAM mapping on drs-dev', async ({ page }) => {
  test.setTimeout(5 * 60 * 1000);
  const ua = new UserAssignmentsPage(page, ENV.userManagementUrl);
  await ua.login(drsSuperAdmin());
  for (const name of NAMES) {
    await ua.goto();
    await ua.searchBox.fill(name);
    await page.waitForTimeout(1200);
    const rows = page.getByRole('row').filter({ hasText: new RegExp(name, 'i') });
    const count = await rows.count();
    if (!count) {
      console.log(`  "${name}": NO MATCHING USER found`);
      continue;
    }
    for (let i = 0; i < count; i += 1) {
      const cells = (await rows.nth(i).getByRole('gridcell').allInnerTexts()).map((t) => t.trim());
      console.log(`  "${name}" match: name="${cells[0]}" email="${cells[1]}" type="${cells[2]}" roles="${(cells[3] || '').replace(/\n/g, ' | ')}" places="${(cells[4] || '').replace(/\n/g, ' | ')}" status="${cells[5]}"`);
    }
  }
});
