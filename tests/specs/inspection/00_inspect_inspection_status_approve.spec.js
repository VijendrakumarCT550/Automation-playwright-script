const { test, expect } = require('@playwright/test');
const { loginAsRole } = require('../../utils/helpers');
const { openFromPendingWithMe } = require('../../utils/rfi-nav');
const RFIReviewPage = require('../../pages/RFIReviewPage');

// THROWAWAY INSPECTOR, pulse-test (2026-12-11). Verifies the new
// RFIReviewPage.hasInspectionStatusControl()/setInspectionStatus() methods
// against RFI-A-06c-BL12-CIV-719 (created by
// 00_inspect_inspection_check_not_required.spec.js with "Inspection check
// not required" ticked, still pending with EE). Sets Inspection Status OK
// and approves via the existing generic approve() path.
// Run: BASE_URL=https://pulse-test.cfapps.ap11.hana.ondemand.com npx playwright test tests/specs/inspection/00_inspect_inspection_status_approve.spec.js --project=chromium --workers=1

test('INSPECT: setInspectionStatus(OK) + approve()', async ({ page }) => {
  test.setTimeout(10 * 60 * 1000);
  const code = 'RFI-A-06c-BL12-CIV-719';

  await loginAsRole(page, 'EE');
  await openFromPendingWithMe(page, code);

  const review = new RFIReviewPage(page);
  const has = await review.hasInspectionStatusControl();
  console.log(`hasInspectionStatusControl: ${has}`);
  expect(has, 'Select Inspection Status control must be present').toBe(true);

  await review.setInspectionStatus('OK');
  console.log('set Inspection Status to OK');

  await review.approve();
  console.log('approve() completed without throwing');

  await page.goto(`${process.env.BASE_URL}/my-tasks/rfi/list/pending-with-me`);
  await page.waitForTimeout(2000);
  const stillPending = await page.getByText(code).first().isVisible({ timeout: 5000 }).catch(() => false);
  console.log(`${code} still in EE's pending-with-me after approve: ${stillPending} (expect false)`);
});
