const { test } = require('@playwright/test');
const { loginAsRole } = require('../../utils/helpers');
const { envAssignees } = require('../../utils/create-data');
const { discardCreateForm } = require('../../utils/rfi-dependency-flow');
const MyTasksPage = require('../../pages/MyTasksPage');
const RFICreatePage = require('../../pages/RFICreatePage');

// THROWAWAY INSPECTOR, READ-ONLY (2026-11-03, pulse-qa). The IDT Civil - HT / LT
// Platform checkpoints changed (DRS Packages Configurator: A2.1.1-A2.1.6, a
// linear chain). Lists, per checkpoint, the Inspection Checklist options the
// form offers. Fills up to Sub-Activity only - no Work Section is touched -
// then cancels + confirms.
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/inspection/00_inspect_ht_lt_platform_checklists.spec.js --project=chromium --workers=1

test('HT / LT Platform: checkpoints and their checklists', async ({ page }) => {
  test.setTimeout(20 * 60 * 1000);
  await loginAsRole(page, 'CI');
  const tasks = new MyTasksPage(page);
  const texts = async (form, dropdown) => {
    const listbox = await form._openDropdown(dropdown);
    const t = (await listbox.locator('[role="option"]').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim());
    await dropdown.click({ timeout: 1500 }).catch(() => {}); // close (never Escape)
    await page.waitForTimeout(300);
    return t;
  };
  try {
    await page.goto(`${process.env.BASE_URL}/my-tasks`);
    await tasks.waitForLoad();
    await tasks.clickCreateRFI();
    const form = new RFICreatePage(page);
    await form.fillForm({
      workLocation: 'A-06c', package: 'Civil', workArea: 'BL09', assignees: envAssignees(['EE', 'QI']),
      subPackage: 'Piling (MMS, Inverter, LT Cable Hangers)', activity: 'IDT Civil & Structural',
      subActivity: 'IDT Civil - HT / LT Platform', workSection: '__skip__',
    });
    // How the exact-match pattern for "Grouting" sees the option (its
    // textContent can carry more than the visible name).
    {
      const listbox = await form._openDropdown(form.inspectionCheckpointDropdown);
      const opt = listbox.locator('[role="option"]').filter({ hasText: /grouting/i });
      console.log(`  grouting options textContent: ${JSON.stringify(await opt.evaluateAll((els) => els.map((e) => e.textContent)))}`);
      for (const re of [/^\s*Grouting\s*$/i, /^\s*Grouting\W*$/i]) {
        console.log(`  ${re} matches ${await listbox.locator('[role="option"]').filter({ hasText: re }).count()} option(s)`);
      }
      await form.inspectionCheckpointDropdown.click({ timeout: 1500 }).catch(() => {});
      await page.waitForTimeout(300);
    }
    const checkpoints = await texts(form, form.inspectionCheckpointDropdown);
    console.log(`  checkpoints: ${JSON.stringify(checkpoints)}`);
    for (const cp of checkpoints) {
      // Exact pick: a substring would choose "...after grouting" for "Grouting"
      // (options carry a hidden "✓", hence \W*).
      const exact = new RegExp(`^\\s*${cp.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\W*$`, 'i');
      await form.selectOption(form.inspectionCheckpointDropdown, exact);
      const checklists = await texts(form, form.inspectionChecklistDropdown).catch((e) => [`ERROR ${e.message.split('\n')[0]}`]);
      console.log(`    "${cp}": checklists ${JSON.stringify(checklists)}`);
    }
  } finally {
    await discardCreateForm(page).catch(() => {});
  }
});
