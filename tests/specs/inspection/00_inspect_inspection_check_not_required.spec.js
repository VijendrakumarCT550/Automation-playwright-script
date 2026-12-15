const { test } = require('@playwright/test');
const { loginAsRole } = require('../../utils/helpers');
const { envAssignees } = require('../../utils/create-data');
const {
  createAndSubmitCheckpoint, approveAsRole, getVisibleCodeFor, fillPageOne, resetToMyTasks,
} = require('../../utils/rfi-dependency-flow');
const { IDT_CIVIL_HT_LT_PLATFORM_CHAIN } = require('../../utils/rfi-dependency-data');
const RFIChecklistPage = require('../../pages/RFIChecklistPage');
const RFIReviewPage = require('../../pages/RFIReviewPage');
const MyTasksPage = require('../../pages/MyTasksPage');

// THROWAWAY INSPECTOR, pulse-test (2026-12-11). Pulse-Smoke queue item 9
// ("Checkpoint type / Inspection check not required", see
// docs/rfi-checkpoint-types-and-review-scenarios.md S1-S11). "Canopy Erection
// with Sheeting after grouting" (report+checklist+Optional ON) is the 5th of
// a 6-checkpoint linear chain in Sub-Activity "IDT Civil - HT / LT Platform"
// (tests/utils/rfi-dependency-data.js's IDT_CIVIL_HT_LT_PLATFORM_CHECKPOINTS)
// — confirmed live the hard way (first attempt direct at it got "Validation
// Error: Missing an RFI for Dependent Inspection Point: Post Pour Inspection
// for Column & Slab - Cast-in-Situ"). So this drives the 4 preceding
// checkpoints to approved first (normal review, reusing
// rfi-dependency-flow.js's proven helpers), THEN logs the real DOM of the
// "Inspection check not required" checkbox (CI side) and the reviewer's
// "Select Inspection Status" control (EE side) at the 5th.
// Fresh Work Area (BL12 — not BL09/BL10, which spec 20's own dependency-chain
// run already uses) so this doesn't collide with anything.
// Run: BASE_URL=https://pulse-test.cfapps.ap11.hana.ondemand.com npx playwright test tests/specs/inspection/00_inspect_inspection_check_not_required.spec.js --project=chromium --workers=1

test('INSPECT: Inspection check not required checkbox + reviewer Inspection Status', async ({ page }) => {
  test.setTimeout(30 * 60 * 1000);
  const t0 = Date.now();
  const log = (msg) => console.log(`[+${((Date.now() - t0) / 1000).toFixed(1)}s] ${msg}`);

  const { checkpoints, throwawayWorkArea, realWorkArea, ...rest } = IDT_CIVIL_HT_LT_PLATFORM_CHAIN;
  const baseData = { ...rest, workArea: 'BL12', assignees: envAssignees(['EE', 'QI']) };

  // Checkpoints 0-3 (RFI-A-06c-BL12-CIV-715..718) were already driven to
  // approved by a prior run of this same spec, on the same Work Area BL12 —
  // that's durable Pulse/DRS state, not local to the test, so the dependency
  // is already satisfied. Skipping stright to Canopy Erection saves ~4 min
  // per iteration.
  await loginAsRole(page, 'CI');

  // --- Checkpoint 4: Canopy Erection with Sheeting after grouting ---
  await loginAsRole(page, 'CI');
  const canopy = checkpoints[4];
  const { rfiCreate } = await fillPageOne(page, baseData, canopy, null);
  await rfiCreate.clickProceed();
  log('on Canopy Erection checklist page (Page 2)');

  const checklistPage = new RFIChecklistPage(page);
  const checkboxText = page.getByText(/Inspection check not required/i).first();
  const found = await checkboxText.isVisible({ timeout: 10000 }).catch(() => false);
  log(`"Inspection check not required" text visible: ${found}`);
  if (found) {
    const region = checkboxText.locator('xpath=ancestor::*[position()<=3]').last();
    const html = await region.evaluate((el) => el.outerHTML).catch(() => '(could not read)');
    log(`checkbox region HTML (outer, truncated): ${html.slice(0, 1500)}`);

    const inputCount = await page.locator('input[type="checkbox"]').count();
    const roleCheckboxCount = await page.locator('[role="checkbox"]').count();
    log(`page input[type=checkbox] count: ${inputCount}, [role=checkbox] count: ${roleCheckboxCount}`);

    const questionsBefore = await page.getByText(/Observation/i).count();
    log(`"Observation" controls BEFORE tick: ${questionsBefore}`);

    // Ark UI checkbox (reference_ark_ui_dialog_structure convention): the real
    // <input type="checkbox"> is visually hidden - click the visible
    // [data-part="control"] (or the whole [data-part="root"] label) instead.
    const control = page.locator('[data-scope="checkbox"][data-part="control"]').first();
    const root = page.locator('[data-scope="checkbox"][data-part="root"]').first();
    if (await control.count()) {
      await control.click({ timeout: 5000 }).catch((e) => log(`[data-part=control] click failed: ${e.message.split('\n')[0]}`));
    } else if (await root.count()) {
      await root.click({ timeout: 5000 }).catch((e) => log(`[data-part=root] click failed: ${e.message.split('\n')[0]}`));
    } else {
      await checkboxText.click({ timeout: 5000 }).catch((e) => log(`text click failed: ${e.message.split('\n')[0]}`));
    }
    await page.waitForTimeout(800);
    const stateAfter = await root.getAttribute('data-state').catch(() => null);
    log(`checkbox root data-state after click: ${stateAfter}`);
    const questionsAfter = await page.getByText(/Observation/i).count();
    log(`"Observation" controls AFTER tick: ${questionsAfter} (expect fewer/0 if disabled)`);
  }

  await checklistPage.attachRequiredDocument();
  log('attached required document');

  await checklistPage.submitButton.click({ timeout: 10000 }).catch((e) => log(`submit click failed: ${e.message.split('\n')[0]}`));
  await checklistPage.confirmYesButton.click({ timeout: 10000 }).catch((e) => log(`confirm click failed: ${e.message.split('\n')[0]}`));
  await page.waitForTimeout(3000);
  log(`URL after submit: ${page.url()}`);

  const match = page.url().match(/rfi\/([a-f0-9-]+)\/view/i);
  let code = null;
  if (match) {
    code = await getVisibleCodeFor(page, match[1]);
    log(`Canopy Erection created as: ${code}`);
  } else {
    log('did not land on an RFI view URL after submit — Submit may have been blocked (check the required-document log line above)');
  }

  if (code) {
    await loginAsRole(page, 'EE');
    await resetToMyTasks(page);
    const myTasks = new MyTasksPage(page);
    await myTasks.waitForLoad();
    const { openFromPendingWithMe } = require('../../utils/rfi-nav');
    await openFromPendingWithMe(page, code);
    const review = new RFIReviewPage(page);
    log(`EE review page URL: ${page.url()}`);

    const statusControlEE = page.getByText(/Select Inspection Status/i).first();
    const statusVisible = await statusControlEE.isVisible({ timeout: 5000 }).catch(() => false);
    log(`"Select Inspection Status" visible (EE review): ${statusVisible}`);
    if (statusVisible) {
      const region = statusControlEE.locator('xpath=ancestor::*[position()<=3]').last();
      const html = await region.evaluate((el) => el.outerHTML).catch(() => '(could not read)');
      log(`Inspection Status region HTML (outer, truncated): ${html.slice(0, 1500)}`);
    }
    const docStatusCount = await page.getByText(/Select Status/i).count();
    log(`document "Select Status" count on EE review page: ${docStatusCount}`);
    const okNotOkCount = await page.locator('text=/^\\s*(Ok|Not Ok)\\s*$/i').count();
    log(`"Ok"/"Not Ok" literal text nodes on EE review page: ${okNotOkCount}`);

    // Dump every button/radio-ish control's accessible name for a fuller picture.
    const buttons = await page.getByRole('button').allInnerTexts();
    log(`all button labels on EE review page: ${JSON.stringify(buttons.filter(Boolean).slice(0, 40))}`);
    const radios = await page.getByRole('radio').count();
    log(`[role=radio] count on EE review page: ${radios}`);
  }

  log('DONE');
});
