const { test } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { loginAsRole } = require('../../utils/helpers');
const { createData, envAssignees } = require('../../utils/create-data');
const { discardCreateForm } = require('../../utils/rfi-dependency-flow');
const MyTasksPage = require('../../pages/MyTasksPage');
const RFICreatePage = require('../../pages/RFICreatePage');

// THROWAWAY INSPECTOR, READ-ONLY (2026-11-02, pulse-qa). Measures instead of
// guessing why 20 v2 (BL07, BL16-BL19) and 29 v2 (BL09) found NO Work Section
// to pick for "Pre Pour Inspection - Pile", while BL05 / BL06 worked:
//   * per area, page 1 is filled WITHOUT choosing a Work Section ('__skip__')
//     and the form's own Work Section Summary is read (total / with RFI /
//     pending) plus how many options the Work Section list offers; then the
//     form is cancelled + confirmed - nothing is selected or consumed;
//   * the CI's My Tasks tiles after a reload, as text + screenshot, for 02 v2's
//     "Pending with others: 0 -> 0" while that list holds 22 RFIs.
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/inspection/00_inspect_free_work_sections_and_tiles.spec.js --project=chromium --workers=1

const OUT = path.resolve(__dirname, '../../../inspect-output/free-work-sections');
const AREAS = ['BL05', 'BL07', 'BL09', 'BL16', 'BL17', 'BL18', 'BL19'];

test('free Work Sections per area + the CI tiles after a refresh', async ({ page }) => {
  test.setTimeout(40 * 60 * 1000);
  fs.mkdirSync(OUT, { recursive: true });
  const data = createData() || {};
  const results = {};
  await loginAsRole(page, 'CI');

  // Tiles, after a reload.
  const tasks = new MyTasksPage(page);
  await page.reload({ waitUntil: 'networkidle' }).catch(() => {});
  await tasks.waitForLoad();
  await page.waitForTimeout(3000);
  results.tiles = {
    pendingWithMe: (await tasks.pendingWithMeTile.innerText().catch(() => '?')).replace(/\s+/g, ' '),
    pendingWithOthers: (await tasks.pendingWithOthersTile.innerText().catch(() => '?')).replace(/\s+/g, ' '),
  };
  await page.screenshot({ path: path.join(OUT, 'ci-my-tasks-tiles.png'), fullPage: true });
  console.log(`  tiles: ${JSON.stringify(results.tiles)}`);

  for (const workArea of AREAS) {
    try {
      await page.goto(`${process.env.BASE_URL}/my-tasks`);
      await tasks.waitForLoad();
      await tasks.clickCreateRFI();
      const form = new RFICreatePage(page);
      await form.fillForm({ ...data.rfi.form, workArea, assignees: envAssignees(['EE', 'QI']), workSection: '__skip__' });
      const summary = await form.readWorkSectionSummary().catch((e) => ({ error: e.message.split('\n')[0] }));
      const listbox = await form._openDropdown(form.workSectionToggle).catch(() => null);
      const offered = listbox ? await listbox.locator('[role="option"]').count() : null;
      await form.workSectionToggle.click({ timeout: 1500 }).catch(() => {}); // close (never Escape)
      results[workArea] = { summary, offered };
      console.log(`  ${workArea}: summary ${JSON.stringify(summary)}; options offered: ${offered}`);
      await page.screenshot({ path: path.join(OUT, `${workArea}.png`), fullPage: true });
    } catch (e) {
      results[workArea] = { error: e.message.split('\n')[0] };
      console.log(`  ${workArea}: ERROR ${results[workArea].error}`);
    } finally {
      await discardCreateForm(page).catch(() => {});
    }
  }
  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(results, null, 2));
});
