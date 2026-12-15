const { test } = require('@playwright/test');
const { loginAsRole } = require('../../utils/helpers');
const { discardCreateForm } = require('../../utils/rfi-dependency-flow');
const RFIListPage = require('../../pages/RFIListPage');

// CLEANUP UTILITY (2026-11-03, pulse-qa). Removes the .env CI's RFI drafts:
// every "In-Draft" row in the CI's "Pending with me" is opened (eye icon) and
// discarded with Cancel + Yes - the only way a draft is discarded (app owner).
// Then "Create RFI" is opened once more, since it resumes a draft too.
// Nothing else is touched. Prints what it found and removed.
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/inspection/00_discard_ci_rfi_drafts.spec.js --project=chromium --workers=1

const PENDING_WITH_ME = '/my-tasks/rfi/list/pending-with-me';

test('discard every RFI draft of the CI', async ({ page }) => {
  test.setTimeout(15 * 60 * 1000);
  await loginAsRole(page, 'CI');
  const list = new RFIListPage(page);
  let removed = 0;
  for (let round = 0; round < 10; round += 1) {
    await page.goto(`${process.env.BASE_URL}${PENDING_WITH_ME}`);
    await page.waitForLoadState('networkidle');
    await list.grid.waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(2000);
    const rows = await list.scrollToRowByStatus('In-Draft');
    const count = await rows.count();
    console.log(`  round ${round + 1}: In-Draft rows in Pending with me: ${count}`);
    if (!count) break;
    await list.openDraftRow();
    console.log(`  opened draft: ${page.url()}`);
    await page.screenshot({ path: `inspect-output/ci-draft-${round + 1}.png`, fullPage: true }).catch(() => {});
    const discarded = await discardCreateForm(page).catch(() => false);
    console.log(`  discarded (Cancel + Yes): ${discarded}`);
    if (!discarded) throw new Error(`Opened a draft at ${page.url()} but found no Cancel on it - see the screenshot`);
    removed += 1;
  }
  // "Create RFI" also resumes a draft: it must open a blank form now.
  await page.goto(`${process.env.BASE_URL}/my-tasks`);
  await page.getByRole('button', { name: /Create RFI/i }).first().click();
  await page.waitForLoadState('networkidle');
  // A single-option field (the CI's one Work Location) is pre-chosen by the app,
  // so read every field: a resumed draft carries more than that.
  await page.waitForTimeout(2000);
  const shown = {};
  for (const name of ['Work Location', 'Package', 'Work Area', 'Sub-Package', 'Activity', 'Sub-Activity', 'Inspection Checkpoint']) {
    shown[name] = (await page.getByRole('combobox', { name: new RegExp(`^${name}`, 'i') }).first().innerText({ timeout: 3000 }).catch(() => '?')).replace(/\s+/g, ' ').trim();
  }
  console.log(`  Create RFI opens with: ${JSON.stringify(shown)}`);
  await page.screenshot({ path: 'inspect-output/ci-create-rfi-after-cleanup.png', fullPage: true }).catch(() => {});
  await discardCreateForm(page).catch(() => {});
  console.log(`  drafts removed: ${removed}`);
});
