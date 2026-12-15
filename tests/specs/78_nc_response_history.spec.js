const { test, expect } = require('@playwright/test');
const { loginAsFlowUser } = require('../utils/helpers');
const { openFromPendingWithMe } = require('../utils/nc-nav');
const NCCreatePage = require('../pages/NCCreatePage');
const NCResponsePage = require('../pages/NCResponsePage');
const NCReviewPage = require('../pages/NCReviewPage');

// ===========================================================================
// 78 — NC ROOT CAUSE / CORRECTIVE ACTION HISTORY (new feature, app owner 2026-12-01).
//
// NC history covers ONLY the CI's Root Cause and Corrective Action responses.
// NC's own form fields (Work Location/Area/Package/Defect Type/...) can never
// change after creation (docs §3.1: "NC: fixed at creation, never changes"),
// so there is nothing to track history for there — this spec does not build
// or assert any NC-form-field history. A rejected-then-responded-again NC
// shows a "View all responses (n)" link below the current EE/QI verdict
// cards; expanding it lists older responses newest first, each tagged
// "V<n> · Rejected by <role>".
//
// Ground: fresh batch-298 DRS users on pulse-test (pulse-qa is not currently
// syncing from DRS), A-06c / BL01 / Piling - Robotic Docking System.
// Positive path only: the NC is driven to a final Approved state.
//
// Run: npx cross-env PULSE_ENV=test playwright test tests/specs/78_nc_response_history.spec.js --workers=1 --project=chromium
// ===========================================================================

test.describe.configure({ mode: 'serial' });

const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;
const CI = { email: 'CICRyzeUser298@adani.com', name: 'CICRyzeUser298' };
const EE = { email: 'EECRsyaUser298@adani.com', name: 'EECRsyaUser298' };
const QI = { email: 'QICRlavUser298@adani.com', name: 'QICRlavUser298' };

const NC_FORM = {
  workLocation: 'A-06c',
  package: 'Civil',
  workArea: '__first__',
  vendorName: 'CHOUHAN',
  activity: 'Piling - Robotic Docking System',
  subActivity: 'Piling - Robotic Docking System',
  workSectionCount: 1,
  ncQuantity: 1,
  unit: 'EA',
  defectType: '__first__',
  category: 'Critical',
  targetDateClosureDays: 14,
};

const ROOT_CAUSE_V1 = 'Spec 78 root cause v1';
const CORRECTIVE_V1 = 'Spec 78 corrective action v1';
const ROOT_CAUSE_V2 = 'Spec 78 root cause v2 CHANGED';
const CORRECTIVE_V2 = 'Spec 78 corrective action v2 CHANGED';

let ncId, ncCode;

test('QI creates NC', async ({ page }) => {
  test.setTimeout(10 * 60 * 1000);
  await loginAsFlowUser(page, QI.email, PASSWORD);
  const form = new NCCreatePage(page);
  await form.goto();
  await form.clickCreateNC();
  await form.fillForm({ ...NC_FORM, assignees: { CI: CI.name, EE: EE.name }, ncDescription: 'Spec 78 - NC history exploration' });
  await form.submitNC();
  ncId = (page.url().match(/nc\/([a-f0-9-]+)/i) || [])[1];
  expect(ncId, `NC id from URL ${page.url()}`).toBeTruthy();
  ncCode = await form.getVisibleCode().catch(() => null);
  console.log(`  NC created: ${ncCode} / ${ncId}`);
});

test('CI responds (v1)', async ({ page }) => {
  test.setTimeout(10 * 60 * 1000);
  await loginAsFlowUser(page, CI.email, PASSWORD);
  await openFromPendingWithMe(page, ncCode);
  const response = new NCResponsePage(page);
  await response.fillResponse({ rootCause: ROOT_CAUSE_V1, correctiveActions: CORRECTIVE_V1 });
  await response.submitResponse();
  console.log('  CI responded v1');
});

test('EE approves, QI rejects (produces history)', async ({ page }) => {
  test.setTimeout(10 * 60 * 1000);
  await loginAsFlowUser(page, EE.email, PASSWORD);
  await openFromPendingWithMe(page, ncCode);
  await new NCReviewPage(page).approve();
  console.log('  EE approved');

  await loginAsFlowUser(page, QI.email, PASSWORD);
  await openFromPendingWithMe(page, ncCode);
  await new NCReviewPage(page).reject('Spec 78 - QI rejection to produce history');
  console.log('  QI rejected');
});

test('CI responds again (v2), EE and QI approve to completion', async ({ page }) => {
  test.setTimeout(15 * 60 * 1000);
  await loginAsFlowUser(page, CI.email, PASSWORD);
  await openFromPendingWithMe(page, ncCode);
  const response = new NCResponsePage(page);
  await response.fillResponse({ rootCause: ROOT_CAUSE_V2, correctiveActions: CORRECTIVE_V2 });
  await response.submitResponse();
  console.log('  CI responded v2');

  await loginAsFlowUser(page, EE.email, PASSWORD);
  await openFromPendingWithMe(page, ncCode);
  await new NCReviewPage(page).approve();
  console.log('  EE approved v2');

  await loginAsFlowUser(page, QI.email, PASSWORD);
  await openFromPendingWithMe(page, ncCode);
  // NC resubmits create a new child record with its OWN id (same as RFI) —
  // the id captured at creation is now archived. Re-read it here, at the
  // final review step, so the completion-check test opens the LIVE record.
  ncId = (page.url().match(/nc\/([a-f0-9-]+)/i) || [])[1] || ncId;
  await new NCReviewPage(page).approve();
  console.log(`  QI approved v2 — NC ${ncCode} (${ncId}) is now COMPLETED`);
});

test('the NC shows response history with the rejected v1 response', async ({ page }) => {
  test.setTimeout(10 * 60 * 1000);
  await loginAsFlowUser(page, CI.email, PASSWORD);
  await page.goto(`${process.env.BASE_URL}/my-tasks/nc/${ncId}`);
  await page.waitForLoadState('networkidle');

  const review = new NCReviewPage(page);
  const historyText = await review.openResponseHistory();
  expect(historyText, 'the expanded history should name a rejecting role').toMatch(/V\d+\s*[·.]\s*Rejected by/i);
  expect(historyText, 'the expanded history should show the v1 root cause').toContain(ROOT_CAUSE_V1);
  console.log('  NC response history confirmed: version + rejector + prior root cause present');
});
