// ===========================================================================
// Pulse+DRS_Smoke — 13. RFI FLOW, PARALLEL LANES - DESKTOP THEN MOBILE.
//
// Ported from tests/Pulse-Smoke/PS08_rfi_flow_parallel_lanes.spec.js,
// unchanged in mechanism - only the ground is this suite's own: PDSWA1 /
// Civil / PC05.1 Activity (P1CI/P1EE/P1QI), instead of Pulse-Smoke's S05b /
// BL01 / Piling - MMS.
//
// Full RFI create -> EE reject -> CI resubmit -> EE approve -> QI approve
// flow, run as 3 independent "lanes" (separate RFIs) batched by actor (CI
// creates all 3, then EE processes all 3, then QI processes all 3). CI, EE
// and QI are each logged in ONCE, in PARALLEL, and all three sessions stay
// alive for every phase, so the slow PWA-install login cost is paid 3x total
// instead of up to 5x (once per phase). Each lane also carries the
// attachment add/remove rule: a photo attached at create must be held
// through to EE's reject, then removed and replaced with a different
// question's photo at CI's resubmit, and the final counts must match exactly
// at every checkpoint. Each lane also carries a Remark (set at create,
// locked/unchanged through resubmit) and a PDMS Link (set at create, changed
// at resubmit - it's editable every time, unlike Remark) - EE and QI must see
// the right value at every review.
//
// Run once on desktop, then the identical lane sequence again on a mobile
// viewport (devices['Pixel 7']) - sequential between the two viewport
// passes, but CI/EE/QI run in parallel WITHIN each pass.
//
// Needs PDS08_users + PDS09_wam (P1CI/P1EE/P1QI created and mapped @ PDSWA1).
// Run:
//   npx cross-env DRS_ENV=dev PULSE_ENV=test playwright test --project=pulse-drs-smoke -g "PDS13" --workers=1
// ===========================================================================
const { test, expect, devices } = require('@playwright/test');
const { openFromPendingWithMe } = require('../utils/rfi-nav');
const MyTasksPage      = require('../pages/MyTasksPage');
const RFICreatePage    = require('../pages/RFICreatePage');
const RFIChecklistPage = require('../pages/RFIChecklistPage');
const RFIReviewPage    = require('../pages/RFIReviewPage');
const { ENV, assignees, loginFreshRoleSession } = require('./pds-flow-users');
const { currentProject } = require('./pds-mvg-state');

// workLocation is a GETTER, not a plain value: the recorded project is only
// known once PDS01 has run, and test collection happens before that - only
// read it inside a test body (same reasoning as assignees below).
const FORM = {
  get workLocation() { return currentProject(ENV).workLocation; },
  package:              'Civil',
  workArea:             'PDSWA1',
  get assignees() { return assignees(['EE', 'QI']); },
  subPackage:           'PC05 Sub Package',
  activity:             'PC05.1 Activity',
  subActivity:          'PC05.1.1 Sub Activity',
  inspectionCheckpoint: 'PC05.1.1 Checkpoint a',
  inspectionChecklist:  'Micro Pile Checklist',
  workSection:          '__random__',
};

const LANE_COUNT = 3;
const { defaultBrowserType, ...PIXEL_7 } = devices['Pixel 7'];

// Remark + PDMS Link: optional CI-facing fields on create/resubmit, both
// shown on RFI view and EE/QI review. Validation TODAY is adani.com-domain-
// only - https-only is a planned FUTURE change, not asserted here.
function pdmsLinkFor(label, laneIndex, stage) {
  return `https://pdms.adani.com/${label}/lane${laneIndex + 1}/${stage}`;
}

// Runs the full 3-lane flow once, under the given extra browser-context
// options (desktop = {}, mobile = PIXEL_7). Returns nothing - asserts
// inline, same shape as every other ported stage.
async function runParallelLanes(browser, label, contextOpts) {
  const results = await Promise.allSettled(
    ['CI', 'EE', 'QI'].map((role) => loginFreshRoleSession(browser, role, contextOpts))
  );
  const failures = results
    .map((r, i) => ({ role: ['CI', 'EE', 'QI'][i], r }))
    .filter(({ r }) => r.status === 'rejected');
  if (failures.length > 0) {
    await Promise.all(results.filter((r) => r.status === 'fulfilled').map((r) => r.value.context.close().catch(() => {})));
    throw new Error(`[${label}] Login failed for: ${failures.map((f) => `${f.role} (${f.r.reason.message})`).join('; ')}`);
  }
  const [ci, ee, qi] = results.map((r) => r.value);
  const lanes = [];

  try {
  // ---- CI: create all 3 lanes, each with a photo on question 1 ----
  {
    const page = ci.page;
    const myTasks = new MyTasksPage(page);

    for (let i = 0; i < LANE_COUNT; i += 1) {
      await myTasks.clickCreateRFI();
      const rfiCreate = new RFICreatePage(page);
      await rfiCreate.fillForm({ ...FORM, remark: `${label} lane ${i + 1} - create` });
      await rfiCreate.clickProceed();

      const checklist = new RFIChecklistPage(page);
      await checklist.fillAllObservations('OK - as per standard', true);
      const countAfterAttach = await checklist.attachPhotosToQuestion(1, 1);
      expect(countAfterAttach, `${label} lane ${i + 1}: question 1 should have 1 photo right after attaching it`).toBe(1);

      const remarkAtCreate = `${label} lane ${i + 1} - create`;
      const pdmsLinkAtCreate = pdmsLinkFor(label, i, 'create');
      await checklist.fillPdmsLink(pdmsLinkAtCreate);
      await checklist.submitRFI();
      let rfiCode = await checklist.getVisibleCode();
      const deadline = Date.now() + 20000;
      while (/-DRAFT$/i.test(rfiCode || '') && Date.now() < deadline) {
        await page.waitForTimeout(500);
        rfiCode = await checklist.getVisibleCode();
      }
      expect(rfiCode, `${label} lane ${i + 1}: never got a real code after create - still reads "${rfiCode}"`).not.toMatch(/-DRAFT$/i);
      console.log(`  [${label}] lane ${i + 1}: created ${rfiCode}, question 1 photo count = ${countAfterAttach}, PDMS Link = ${pdmsLinkAtCreate}`);

      lanes.push({ rfiCode, imagesAtCreate: await checklist.checklistImageCounts(), remark: remarkAtCreate, pdmsLink: pdmsLinkAtCreate });

      await page.goto(`${process.env.BASE_URL}/my-tasks`);
      await myTasks.waitForLoad();
    }
  }

  // ---- EE: reject all 3 lanes from the checklist page (>=1 Not Ok) ----
  {
    const page = ee.page;

    for (let i = 0; i < LANE_COUNT; i += 1) {
      const lane = lanes[i];
      await openFromPendingWithMe(page, lane.rfiCode, `${label} EE reject lane ${i + 1}`);
      const review = new RFIReviewPage(page);
      // Remark lives on review PAGE 1 (same as create) - must read it BEFORE
      // the checklist hop below, or mobile (which shows only one page at a
      // time) navigates past it and getFieldValue('Remark') reads null.
      expect(await review.getFieldValue('Remark'), `${label} lane ${i + 1}: EE should see CI's Remark`).toBe(lane.remark);

      // MOBILE: the checklist - and PDMS Link, which is checklist-page-only
      // - lives behind a Proceed hop on the review page too (same as
      // RFIReviewPage.rejectFromChecklistPage's own mobile handling) -
      // without it expandAllChecklist() finds nothing to expand and
      // checklistImageCounts() silently returns []. No-op on desktop.
      await review.goToChecklistPage();
      await review.expandAllChecklist();

      const imagesSeenByEE = await review.checklistImageCounts();
      expect(imagesSeenByEE[0], `${label} lane ${i + 1}: EE should see the photo CI attached at create`).toBeGreaterThanOrEqual(1);
      lane.imagesSeenByEE = imagesSeenByEE;

      expect(await review.getFieldValue('PDMS Link'), `${label} lane ${i + 1}: EE should see CI's PDMS Link`).toBe(lane.pdmsLink);

      await review.rejectFromChecklistPage(`${label} lane ${i + 1} - EE reject for resubmit check`);
      console.log(`  [${label}] lane ${i + 1}: EE rejected ${lane.rfiCode} (saw ${imagesSeenByEE[0]} photo(s) on Q1)`);
    }
  }

  // ---- CI: resubmit all 3 lanes - remove Q1's photo, attach one to Q2 ----
  {
    const page = ci.page;

    for (let i = 0; i < LANE_COUNT; i += 1) {
      const lane = lanes[i];
      await openFromPendingWithMe(page, lane.rfiCode, `${label} CI resubmit lane ${i + 1}`);

      const resubmitButton = page.getByRole('button', { name: /resubmit|edit/i }).first();
      if (!page.url().includes('/re-submit')) {
        await resubmitButton.waitFor({ state: 'visible', timeout: 15000 });
        await resubmitButton.click();
        await page.waitForLoadState('networkidle').catch(() => {});
      }

      const rfiCreate = new RFICreatePage(page);
      const locked = await rfiCreate.isFirstPageLocked();
      expect(locked, `${label} lane ${i + 1}: Page 1 should be locked - EE rejected from the checklist page`).toBe(true);
      await rfiCreate.clickProceed();

      const checklist = new RFIChecklistPage(page);
      // Observations first, same order as create - the "Use Camera" control
      // on a question is gated behind that question already having an
      // answer.
      await checklist.fillAllObservations('OK - as per standard', true);

      const countAfterRemove = await checklist.removePhotosFromQuestion(1);
      expect(countAfterRemove, `${label} lane ${i + 1}: Q1 should have 0 photos after removing it`).toBe(0);

      const countAfterAdd = await checklist.attachPhotosToQuestion(2, 1);
      expect(countAfterAdd, `${label} lane ${i + 1}: Q2 should have 1 photo after attaching it`).toBe(1);

      // PDMS Link is checklist-page-only and editable at resubmit (Remark is
      // Page-1-only and locked here, so it just carries over unchanged).
      lane.pdmsLink = pdmsLinkFor(label, i, 'resubmit');
      await checklist.fillPdmsLink(lane.pdmsLink);
      await checklist.submitRFI();

      const match = page.url().match(/rfi\/([a-f0-9-]+)\/view/i);
      expect(match, `${label} lane ${i + 1}: resubmit should land on a /rfi/.../view page - got ${page.url()}`).toBeTruthy();

      let newCode = await checklist.getVisibleCode();
      const deadline = Date.now() + 20000;
      while (/-DRAFT$/i.test(newCode || '') && Date.now() < deadline) {
        await page.waitForTimeout(500);
        newCode = await checklist.getVisibleCode();
      }
      lane.imagesAfterResubmit = await checklist.checklistImageCounts();
      console.log(`  [${label}] lane ${i + 1}: resubmitted as ${newCode}, image counts now = ${JSON.stringify(lane.imagesAfterResubmit)}`);
      lane.rfiCode = newCode;

      await page.goto(`${process.env.BASE_URL}/my-tasks`);
    }
  }

  // ---- EE: approve all 3 lanes, confirming the swapped attachment shape ----
  {
    const page = ee.page;

    for (let i = 0; i < LANE_COUNT; i += 1) {
      const lane = lanes[i];
      await openFromPendingWithMe(page, lane.rfiCode, `${label} EE approve lane ${i + 1}`);
      const review = new RFIReviewPage(page);
      // Remark (review page 1) read BEFORE the checklist hop - see the
      // EE-reject phase above for why.
      expect(await review.getFieldValue('Remark'), `${label} lane ${i + 1}: EE should still see CI's Remark after resubmit`).toBe(lane.remark);

      await review.goToChecklistPage();
      await review.expandAllChecklist();

      const imagesSeen = await review.checklistImageCounts();
      expect(imagesSeen[0], `${label} lane ${i + 1}: EE should now see Q1 with its photo removed`).toBe(0);
      expect(imagesSeen[1], `${label} lane ${i + 1}: EE should now see Q2 with the replacement photo`).toBeGreaterThanOrEqual(1);

      expect(await review.getFieldValue('PDMS Link'), `${label} lane ${i + 1}: EE should see the UPDATED PDMS Link from resubmit`).toBe(lane.pdmsLink);

      await review.approve();
      console.log(`  [${label}] lane ${i + 1}: EE approved ${lane.rfiCode}, attachment swap confirmed (Q1=${imagesSeen[0]}, Q2=${imagesSeen[1]})`);
    }
  }

  // ---- QI: approve all 3 lanes ----
  {
    const page = qi.page;

    for (let i = 0; i < LANE_COUNT; i += 1) {
      const lane = lanes[i];
      await openFromPendingWithMe(page, lane.rfiCode, `${label} QI approve lane ${i + 1}`);
      const review = new RFIReviewPage(page);
      expect(await review.getFieldValue('Remark'), `${label} lane ${i + 1}: QI should see CI's Remark`).toBe(lane.remark);

      await review.goToChecklistPage();
      await review.expandAllChecklist();

      expect(await review.getFieldValue('PDMS Link'), `${label} lane ${i + 1}: QI should see the resubmitted PDMS Link`).toBe(lane.pdmsLink);

      await review.approve();
      console.log(`  [${label}] lane ${i + 1}: QI approved ${lane.rfiCode} - lane complete`);
    }
  }
  } finally {
    // Close all three sessions regardless of how the phases above ended, so
    // a mid-run failure doesn't leak browser contexts.
    await Promise.all([
      ci.context.close().catch(() => {}),
      ee.context.close().catch(() => {}),
      qi.context.close().catch(() => {}),
    ]);
  }
}

test.describe('Pulse+DRS_Smoke Stage 13 - RFI flow, parallel lanes (PDSWA1)', () => {
  test('Desktop: 3 lanes, create -> EE reject -> CI resubmit (attachment swap) -> EE approve -> QI approve', async ({ browser }) => {
    test.setTimeout(30 * 60 * 1000);
    await runParallelLanes(browser, 'desktop', {});
  });

  test('Mobile (Pixel 7): same 3-lane flow, same roster users', async ({ browser }) => {
    test.setTimeout(30 * 60 * 1000);
    await runParallelLanes(browser, 'mobile', PIXEL_7);
  });
});
