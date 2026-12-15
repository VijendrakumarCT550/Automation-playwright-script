const { test, expect } = require('@playwright/test');
const { loginAsFlowUser } = require('../utils/helpers');
const { openFromPendingWithMe: openNcFromPendingWithMe } = require('../utils/nc-nav');
const RFICreatePage = require('../pages/RFICreatePage');
const RFIChecklistPage = require('../pages/RFIChecklistPage');
const RFIReviewPage = require('../pages/RFIReviewPage');
const NCCreatePage = require('../pages/NCCreatePage');
const NCResponsePage = require('../pages/NCResponsePage');
const NCReviewPage = require('../pages/NCReviewPage');
const MyTasksPage = require('../pages/MyTasksPage');
const DashboardPage = require('../pages/DashboardPage');
const { openFromPendingWithMe } = require('../utils/rfi-nav');

// ===========================================================================
// 80 — PHOTO CAPTURE WIDGET AT EVERY ADD-PHOTO POINT (new feature, app owner
// confirmed live 2026-12-01). Not a new label: the widget now offers TWO
// options, "Use Camera" and "From Gallery" (device upload), each with its
// own icon, everywhere a photo can be attached.
//
// NEW SPEC, not an extension of 24_rfi_attachments.spec.js: that spec reads
// its RFI ground from tests/fixtures/pulse-create-data.json's "rfi" block
// (which has no "test" entry) and its users from .env CI_/EE_/QI_EMAIL
// (stale/unrelated to the current DRS batch) — adapting it would mean
// reworking its fixture plumbing for an unrelated reason. This spec reuses
// the same fresh batch-298 DRS users as 76-79 instead, which is already
// proven to work on pulse-test.
//
// Checks presence of BOTH options on: the RFI checklist (CI, creating), the
// NC create form (QI, creating), the NC response form (CI, responding). Both
// records are driven to completion so nothing is left pending.
//
// Run: npx cross-env PULSE_ENV=test playwright test tests/specs/80_photo_capture_widget_coverage.spec.js --workers=1 --project=chromium
// ===========================================================================

test.describe.configure({ mode: 'serial' });

const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;
const CI = { email: 'CICRyzeUser298@adani.com', name: 'CICRyzeUser298' };
const EE = { email: 'EECRsyaUser298@adani.com', name: 'EECRsyaUser298' };
const QI = { email: 'QICRlavUser298@adani.com', name: 'QICRlavUser298' };

const RFI_FORM = {
  workLocation: 'A-06c',
  package: 'Civil',
  workArea: '__first__',
  subPackage: 'Piling (MMS, Inverter, LT Cable Hangers)',
  activity: 'Piling - MMS',
  subActivity: 'Piling - MMS',
  inspectionCheckpoint: 'Pre Pour Inspection - Pile',
  inspectionChecklist: 'Micro Pile Checklist',
};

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

let rfiId, rfiCode;
let ncId, ncCode;

function assertWidget(widget, label) {
  console.log(`  [${label}] photo widget: Use Camera=${widget.camera} From Gallery=${widget.gallery}`);
  expect(widget.camera, `${label}: "Use Camera" should be present`).toBe(true);
  expect(widget.gallery, `${label}: "From Gallery" should be present`).toBe(true);
}

test('RFI checklist (CI, creating) offers both Use Camera and From Gallery', async ({ page }) => {
  test.setTimeout(10 * 60 * 1000);
  await loginAsFlowUser(page, CI.email, PASSWORD);
  await new DashboardPage(page).goToMyTasks();
  const tasks = new MyTasksPage(page);
  await tasks.waitForLoad();
  await tasks.clickCreateRFI();
  const form = new RFICreatePage(page);
  await form.fillForm({ ...RFI_FORM, assignees: { EE: EE.name, QI: QI.name } });
  await form.clickProceed();
  const checklist = new RFIChecklistPage(page);
  await checklist.fillAllObservations('OK - as per standard', true);

  assertWidget(await checklist.hasPhotoCaptureWidget(), 'RFI checklist item');

  await checklist.submitRFI();
  rfiId = (page.url().match(/rfi\/([a-f0-9-]+)\/view/i) || [])[1];
  expect(rfiId, `RFI id from URL ${page.url()}`).toBeTruthy();
  rfiCode = await form.getVisibleCode().catch(() => null);
  console.log(`  RFI created: ${rfiCode} / ${rfiId}`);
});

test('RFI driven to completion', async ({ page }) => {
  test.setTimeout(15 * 60 * 1000);
  await loginAsFlowUser(page, EE.email, PASSWORD);
  await openFromPendingWithMe(page, rfiCode, 'EE approve');
  await new RFIReviewPage(page).approve();
  console.log('  EE approved');

  await loginAsFlowUser(page, QI.email, PASSWORD);
  await openFromPendingWithMe(page, rfiCode, 'QI approve');
  await new RFIReviewPage(page).approve();
  console.log(`  QI approved — RFI ${rfiCode} is now COMPLETED`);
});

test('NC create form (QI, creating) offers both Use Camera and From Gallery', async ({ page }) => {
  test.setTimeout(10 * 60 * 1000);
  await loginAsFlowUser(page, QI.email, PASSWORD);
  const form = new NCCreatePage(page);
  await form.goto();
  await form.clickCreateNC();
  // Fill everything up to (but not including) the photo, so the widget is
  // rendered and reachable before checking it.
  await form.fillForm({ ...NC_FORM, assignees: { CI: CI.name, EE: EE.name }, ncDescription: 'Spec 80 - photo widget coverage', capturePhoto: false });
  assertWidget(await form.hasPhotoCaptureWidget(), 'NC create form');
  await form.capturePhoto();
  await form.submitNC();
  ncId = (page.url().match(/nc\/([a-f0-9-]+)/i) || [])[1];
  expect(ncId, `NC id from URL ${page.url()}`).toBeTruthy();
  ncCode = await form.getVisibleCode().catch(() => null);
  console.log(`  NC created: ${ncCode} / ${ncId}`);
});

test('NC response form (CI, responding) offers both Use Camera and From Gallery; NC driven to completion', async ({ page }) => {
  test.setTimeout(15 * 60 * 1000);
  await loginAsFlowUser(page, CI.email, PASSWORD);
  await openNcFromPendingWithMe(page, ncCode);
  const response = new NCResponsePage(page);
  await response.fillResponse({ rootCause: 'Spec 80 root cause', correctiveActions: 'Spec 80 corrective action', capturePhoto: false });
  assertWidget(await response.hasPhotoCaptureWidget(), 'NC response form');
  await response.capturePhoto();
  await response.submitResponse();
  console.log('  CI responded');

  await loginAsFlowUser(page, EE.email, PASSWORD);
  await openNcFromPendingWithMe(page, ncCode);
  await new NCReviewPage(page).approve();
  console.log('  EE approved');

  await loginAsFlowUser(page, QI.email, PASSWORD);
  await openNcFromPendingWithMe(page, ncCode);
  await new NCReviewPage(page).approve();
  console.log(`  QI approved — NC ${ncCode} is now COMPLETED`);
});
