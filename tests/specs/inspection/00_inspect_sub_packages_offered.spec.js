const { test } = require('@playwright/test');
const { loginAsRole } = require('../../utils/helpers');
const { createData, envAssignees } = require('../../utils/create-data');
const { discardCreateForm } = require('../../utils/rfi-dependency-flow');
const MyTasksPage = require('../../pages/MyTasksPage');
const RFICreatePage = require('../../pages/RFICreatePage');

// THROWAWAY INSPECTOR, READ-ONLY (2026-11-02, pulse-qa). 30 v2 asks for the
// Sub-Package "Piling (MMS, Inverter, LT Cable Hangers) + IDT Civil & Structural",
// which the form does not offer. Per Work Area this fills Work Location /
// Package / Work Area / pickers only, lists every Sub-Package offered and, per
// Sub-Package, every Activity offered; then cancels + confirms. Nothing is
// submitted and no Work Section is picked.
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/inspection/00_inspect_sub_packages_offered.spec.js --project=chromium --workers=1

const AREAS = ['BL09', 'BL10'];

test('Sub-Packages and Activities offered per area (CI, Civil, A-06c)', async ({ page }) => {
  test.setTimeout(30 * 60 * 1000);
  const data = createData() || {};
  await loginAsRole(page, 'CI');
  const tasks = new MyTasksPage(page);
  const optionTexts = async (form, dropdown) => {
    const listbox = await form._openDropdown(dropdown);
    const texts = (await listbox.locator('[role="option"]').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
    await dropdown.click({ timeout: 1500 }).catch(() => {}); // close (never Escape)
    await page.waitForTimeout(300);
    return texts;
  };
  for (const workArea of AREAS) {
    try {
      await page.goto(`${process.env.BASE_URL}/my-tasks`);
      await tasks.waitForLoad();
      await tasks.clickCreateRFI();
      const form = new RFICreatePage(page);
      await form.fillForm({ workLocation: data.rfi.form.workLocation, package: data.rfi.form.package, workArea, assignees: envAssignees(['EE', 'QI']), workSection: '__skip__' });
      const subPackages = await optionTexts(form, form.subPackageDropdown);
      console.log(`  ${workArea}: Sub-Packages offered: ${JSON.stringify(subPackages)}`);
      for (const sp of subPackages) {
        await form.selectOption(form.subPackageDropdown, sp);
        const activities = await optionTexts(form, form.activityDropdown).catch((e) => [`ERROR ${e.message.split('\n')[0]}`]);
        console.log(`    ${workArea} / ${sp}: Activities: ${JSON.stringify(activities)}`);
      }
    } catch (e) {
      console.log(`  ${workArea}: ERROR ${e.stack.split('\n').filter((l) => /^\s*at |Error/.test(l)).slice(0, 8).join(' | ')}`);
      await page.screenshot({ path: `inspect-output/sub-packages-${workArea}.png`, fullPage: true }).catch(() => {});
    } finally {
      await discardCreateForm(page).catch(() => {});
    }
  }
});
