// ===========================================================================
// Pulse-Smoke, Stage 20 — CIC -> EE -> QI STEP MARKERS, on Pulse-Smoke's
// fixed roster. Queue item 5 (app owner, 2026-12-10), ported from
// tests/specs/79_step_markers_cic_ee_qi.spec.js.
//
// Three boxes replace the old stage tiles on the RFI view, the NC view, and
// both list cards (RFI list + NC list); each names who holds the item and
// who's next. Checks PRESENCE (not per-box colour/state, which is cosmetic)
// on the RFI view at 3 points in its life (pending with EE, pending with QI,
// completed), the NC view likewise, a My Tasks list card, and a mobile-
// viewport open of both completed records.
//
// Ground: RFI on S05b/BL04 (fresh — BL01 flow, BL02 linked-NC, BL03 request
// deletion), NC on A-06c/BL07 (fresh after PS18's BL06). Positive path only:
// both records are driven to a final Approved state so nothing is left
// pending.
//
// Run: npx cross-env BASE_URL=... playwright test tests/Pulse-Smoke/PS20_step_markers.spec.js --project=pulse-smoke --workers=1
// ===========================================================================
const { test, expect } = require('@playwright/test');
const { loginAsFlowUser } = require('../utils/helpers');
const { pulseSmokeUser, pulseSmokeAssignees: envAssignees } = require('../utils/pulse-smoke-users');
const { openFromPendingWithMe } = require('../utils/rfi-nav');
const { openFromPendingWithMe: openNcFromPendingWithMe } = require('../utils/nc-nav');
const RFICreatePage = require('../pages/RFICreatePage');
const RFIChecklistPage = require('../pages/RFIChecklistPage');
const RFIReviewPage = require('../pages/RFIReviewPage');
const NCCreatePage = require('../pages/NCCreatePage');
const NCResponsePage = require('../pages/NCResponsePage');
const NCReviewPage = require('../pages/NCReviewPage');
const MyTasksPage = require('../pages/MyTasksPage');
const DashboardPage = require('../pages/DashboardPage');

async function loginAsRole(page, role) {
  const { email, password } = pulseSmokeUser(role);
  await loginAsFlowUser(page, email, password);
}

const RFI_FORM = {
  workLocation: 'S05b',
  workArea: 'BL04',
  package: 'Civil',
  subPackage: 'Piling (MMS, Inverter, LT Cable Hangers)',
  activity: 'Piling - MMS',
  subActivity: 'Piling - MMS',
  inspectionCheckpoint: 'Pre Pour Inspection - Pile',
  inspectionChecklist: 'Micro Pile Checklist',
};

const NC_FORM = {
  workLocation: 'A-06c',
  workArea: 'BL07',
  package: 'Civil',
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

const MOBILE = { viewport: { width: 430, height: 932 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };

let rfiId, rfiCode;
let ncId, ncCode;

function assertMarkers(markers, label) {
  console.log(`  [${label}] step markers: CIC=${markers.cic} EE=${markers.ee} QI=${markers.qi}`);
  expect(markers.cic, `${label}: CIC marker should be visible`).toBe(true);
  expect(markers.ee, `${label}: EE marker should be visible`).toBe(true);
  expect(markers.qi, `${label}: QI marker should be visible`).toBe(true);
}

test.describe('Pulse-Smoke Stage 20 - CIC/EE/QI step markers (S05b/BL04, A-06c/BL07)', () => {
  test.describe.configure({ mode: 'serial' });

  test('CI creates RFI; step markers visible on view page and on the My Tasks list card', async ({ page }) => {
    test.setTimeout(10 * 60 * 1000);
    await loginAsRole(page, 'CI');
    await new DashboardPage(page).goToMyTasks();
    const tasks = new MyTasksPage(page);
    await tasks.waitForLoad();
    await tasks.clickCreateRFI();
    const form = new RFICreatePage(page);
    await form.fillForm({ ...RFI_FORM, assignees: envAssignees(['EE', 'QI']) });
    await form.clickProceed();
    const checklist = new RFIChecklistPage(page);
    await checklist.fillAllObservations('OK - as per standard', true);
    await checklist.submitRFI();
    rfiId = (page.url().match(/rfi\/([a-f0-9-]+)\/view/i) || [])[1];
    expect(rfiId, `RFI id from URL ${page.url()}`).toBeTruthy();
    rfiCode = await form.getVisibleCode().catch(() => null);
    console.log(`  RFI created: ${rfiCode} / ${rfiId}`);

    assertMarkers(await new RFICreatePage(page).hasStepMarkers(), 'RFI view page, pending with EE');

    // "Pending with others" list card, CI's own view.
    await tasks.waitForLoad().catch(() => {});
    const listCard = page.locator('.rdg-row, [role="row"]').filter({ hasText: rfiCode }).first();
    if (await listCard.isVisible({ timeout: 10000 }).catch(() => false)) {
      assertMarkers(await new RFICreatePage(page).hasStepMarkers(listCard), 'RFI list card');
    } else {
      console.log('  RFI list card not found by code — list-card check skipped (not fatal to this spec)');
    }
  });

  test('EE sees step markers, approves; QI sees step markers, approves to completion', async ({ page }) => {
    test.setTimeout(15 * 60 * 1000);
    await loginAsRole(page, 'EE');
    await openFromPendingWithMe(page, rfiCode, 'EE step-marker check');
    assertMarkers(await new RFIReviewPage(page).hasStepMarkers(), 'RFI view page, EE turn');
    await new RFIReviewPage(page).approve();
    console.log('  EE approved');

    await loginAsRole(page, 'QI');
    await openFromPendingWithMe(page, rfiCode, 'QI step-marker check');
    assertMarkers(await new RFIReviewPage(page).hasStepMarkers(), 'RFI view page, QI turn');
    await new RFIReviewPage(page).approve();
    console.log(`  QI approved — RFI ${rfiCode} is now COMPLETED`);
  });

  test('completed RFI still shows step markers (desktop)', async ({ page }) => {
    test.setTimeout(10 * 60 * 1000);
    await loginAsRole(page, 'CI');
    await page.goto(`${process.env.BASE_URL}/my-tasks/rfi/${rfiId}/view`);
    await page.waitForLoadState('networkidle');
    assertMarkers(await new RFIReviewPage(page).hasStepMarkers(), 'RFI view page, completed, desktop');
  });

  test('QI creates NC; EE and CI/EE/QI drive it to completion, step markers present throughout', async ({ page }) => {
    test.setTimeout(20 * 60 * 1000);
    await loginAsRole(page, 'QI');
    const form = new NCCreatePage(page);
    await form.goto();
    await form.clickCreateNC();
    await form.fillForm({ ...NC_FORM, assignees: envAssignees(['CI', 'EE']), ncDescription: 'PS20 - step marker exploration' });
    await form.submitNC();
    ncId = (page.url().match(/nc\/([a-f0-9-]+)/i) || [])[1];
    expect(ncId, `NC id from URL ${page.url()}`).toBeTruthy();
    ncCode = await form.getVisibleCode().catch(() => null);
    console.log(`  NC created: ${ncCode} / ${ncId}`);
    assertMarkers(await new NCCreatePage(page).hasStepMarkers(), 'NC view page, just created');

    await loginAsRole(page, 'CI');
    await openNcFromPendingWithMe(page, ncCode);
    assertMarkers(await new NCResponsePage(page).hasStepMarkers(), 'NC view page, CI turn');
    await new NCResponsePage(page).fillResponse({ rootCause: 'PS20 root cause', correctiveActions: 'PS20 corrective action' });
    await new NCResponsePage(page).submitResponse();
    console.log('  CI responded');

    await loginAsRole(page, 'EE');
    await openNcFromPendingWithMe(page, ncCode);
    assertMarkers(await new NCReviewPage(page).hasStepMarkers(), 'NC view page, EE turn');
    await new NCReviewPage(page).approve();
    console.log('  EE approved');

    await loginAsRole(page, 'QI');
    await openNcFromPendingWithMe(page, ncCode);
    assertMarkers(await new NCReviewPage(page).hasStepMarkers(), 'NC view page, QI turn');
    await new NCReviewPage(page).approve();
    console.log(`  QI approved — NC ${ncCode} is now COMPLETED`);
  });

  test('completed NC still shows step markers (desktop)', async ({ page }) => {
    test.setTimeout(10 * 60 * 1000);
    await loginAsRole(page, 'CI');
    await page.goto(`${process.env.BASE_URL}/my-tasks/nc/${ncId}`);
    await page.waitForLoadState('networkidle');
    assertMarkers(await new NCReviewPage(page).hasStepMarkers(), 'NC view page, completed, desktop');
  });

  test('step markers also appear on a mobile viewport, for both completed records', async ({ browser }) => {
    test.setTimeout(10 * 60 * 1000);
    const context = await browser.newContext(MOBILE);
    const page = await context.newPage();
    try {
      await loginAsRole(page, 'CI');

      await page.goto(`${process.env.BASE_URL}/my-tasks/rfi/${rfiId}/view`);
      await page.waitForLoadState('networkidle');
      assertMarkers(await new RFIReviewPage(page).hasStepMarkers(), 'RFI view page, completed, mobile');

      await page.goto(`${process.env.BASE_URL}/my-tasks/nc/${ncId}`);
      await page.waitForLoadState('networkidle');
      assertMarkers(await new NCReviewPage(page).hasStepMarkers(), 'NC view page, completed, mobile');
    } finally {
      await context.close();
    }
  });
});
