const { test } = require('@playwright/test');
const { loginAsRole } = require('../../utils/helpers');
const { openFromPendingWithMe } = require('../../utils/rfi-nav');
const RFIReviewPage = require('../../pages/RFIReviewPage');

// THROWAWAY INSPECTOR, pulse-test (2026-12-11). Follow-up to
// 00_inspect_inspection_check_not_required.spec.js: that run confirmed the
// CI side (checkbox ticks, Submit succeeds) and created RFI-A-06c-BL12-CIV-719
// with "Inspection check not required" ticked, pending with EE/QI. This just
// logs in as EE and inspects the review page's real DOM for the "Select
// Inspection Status" control (docs/rfi-checkpoint-types-and-review-
// scenarios.md §3.A) - EE login timed out in the prior run (known slow-PWA-
// login flake, not a logic bug), so retrying this half alone.
// Run: BASE_URL=https://pulse-test.cfapps.ap11.hana.ondemand.com npx playwright test tests/specs/inspection/00_inspect_inspection_status_review.spec.js --project=chromium --workers=1

test('INSPECT: EE review page for an Inspection-check-not-required RFI', async ({ page }) => {
  test.setTimeout(10 * 60 * 1000);
  const t0 = Date.now();
  const log = (msg) => console.log(`[+${((Date.now() - t0) / 1000).toFixed(1)}s] ${msg}`);
  const code = 'RFI-A-06c-BL12-CIV-719';

  await loginAsRole(page, 'EE');
  log('EE logged in');
  await openFromPendingWithMe(page, code);
  log(`EE review page URL: ${page.url()}`);

  const review = new RFIReviewPage(page);
  await review.expandAllChecklist().catch((e) => log(`expandAllChecklist failed (maybe nothing to expand): ${e.message.split('\n')[0]}`));

  const statusControlEE = page.getByText(/Select Inspection Status/i).first();
  const statusVisible = await statusControlEE.isVisible({ timeout: 8000 }).catch(() => false);
  log(`"Select Inspection Status" visible (EE review): ${statusVisible}`);
  if (statusVisible) {
    const region = statusControlEE.locator('xpath=ancestor::*[position()<=4]').last();
    const html = await region.evaluate((el) => el.outerHTML).catch(() => '(could not read)');
    log(`Inspection Status region HTML (outer, truncated): ${html.slice(0, 2500)}`);
  }

  const docStatusCount = await page.getByText(/Select Status/i).count();
  log(`"Select Status" (per-document) count: ${docStatusCount}`);
  if (docStatusCount) {
    const docRegion = page.getByText(/Select Status/i).first().locator('xpath=ancestor::*[position()<=4]').last();
    const html = await docRegion.evaluate((el) => el.outerHTML).catch(() => '(could not read)');
    log(`document Select Status region HTML (outer, truncated): ${html.slice(0, 2000)}`);
  }

  const buttons = (await page.getByRole('button').allInnerTexts()).filter(Boolean);
  log(`all button labels on EE review page: ${JSON.stringify(buttons.slice(0, 50))}`);

  const radios = await page.getByRole('radio').count();
  log(`[role=radio] count: ${radios}`);
  const checkboxesVisible = await page.locator('[data-scope="checkbox"][data-part="root"]').count();
  log(`[data-scope=checkbox] count on EE review page (should include the ticked, now-disabled one): ${checkboxesVisible}`);

  log('DONE');
});
