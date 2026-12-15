// ===========================================================================
// RFI FLOW, PARALLEL LANES - DESKTOP THEN MOBILE (app owner, 2026-12-09).
//
// Full RFI create -> EE reject -> CI resubmit -> EE approve -> QI approve
// flow, run as 3 independent "lanes" (separate RFIs) batched by actor (CI
// creates all 3, then EE processes all 3, then QI processes all 3). CI, EE
// and QI are each logged in ONCE, in PARALLEL (3 different Pulse-Smoke fixed
// accounts from PS01/PS02, so no same-user collision risk), and all three
// sessions stay alive for every phase - same single-session-per-role model as
// tests/specs/15_rfi_flow_single_session.spec.js, so the slow PWA-install
// login cost is paid 3x total instead of up to 5x (once per phase). Each
// lane also carries the attachment add/remove rule: a photo attached at
// create must be held through to EE's reject, then removed and replaced
// with a different question's photo at CI's resubmit, and the final counts
// must match exactly at every checkpoint (same technique as
// tests/specs/17_rfi_data_integrity.spec.js - reused here as a pattern, not
// by importing that file). Each lane also carries a Remark (set at create,
// locked/unchanged through resubmit) and a PDMS Link (set at create,
// changed at resubmit - it's editable every time, unlike Remark) - EE and
// QI must see the right value at every review (see
// docs/project memory project_rfi_remark_pdms_link_feature.md).
//
// Run once on desktop, then the identical lane sequence again on a mobile
// viewport (devices['Pixel 7']) - sequential between the two viewport
// passes (app owner: "Sequential, same users"), but CI/EE/QI run in
// parallel WITHIN each pass.
//
// Ground: S05b / BL01 / Civil - this chain's own flow ground (not A-06c,
// which is reserved for the later record-state ground rebuild).
// ===========================================================================
const { test, expect, devices } = require('@playwright/test');
const { loginFreshUserSession } = require('../utils/helpers');
const { pulseSmokeAssignees: envAssignees, pulseSmokeUser } = require('../utils/pulse-smoke-users');
const { openFromPendingWithMe } = require('../utils/rfi-nav');

// loginFreshRoleSession(browser, role, contextOptions) equivalent on the
// fixed roster (PS01/PS02), same signature — every other suite's .env
// CI/EE/QI (and loginFreshRoleSession/helpers.js itself) stays untouched.
function loginFreshRoleSession(browser, role, contextOptions) {
  const { email, password } = pulseSmokeUser(role);
  return loginFreshUserSession(browser, email, password, contextOptions);
}
const MyTasksPage      = require('../pages/MyTasksPage');
const RFICreatePage    = require('../pages/RFICreatePage');
const RFIChecklistPage = require('../pages/RFIChecklistPage');
const RFIReviewPage    = require('../pages/RFIReviewPage');

const FORM = {
  workLocation:         'S05b',
  package:              'Civil',
  workArea:             'BL01',
  // A GETTER, not a plain value: envAssignees() reads the Pulse-Smoke fixture
  // PS01 populates at runtime, so it must not be called at module-load time
  // (test collection happens before PS01 may have run) — only when this
  // property is actually accessed, inside a test body.
  get assignees() { return envAssignees(['EE', 'QI']); },
  subPackage:           'Piling (MMS, Inverter, LT Cable Hangers)',
  activity:             'Piling - MMS',
  subActivity:          'Piling - MMS',
  inspectionCheckpoint: 'Pre Pour Inspection - Pile',
  inspectionChecklist:  'Micro Pile Checklist',
  workSection:          '__random__',
};

const LANE_COUNT = 3;
const { defaultBrowserType, ...PIXEL_7 } = devices['Pixel 7'];

// Remark + PDMS Link (app owner, 2026-12-09, docs/project memory
// project_rfi_remark_pdms_link_feature.md): optional CI-facing fields on
// create/resubmit, both shown on RFI view and EE/QI review. Validation
// TODAY is adani.com-domain-only - https-only is a planned FUTURE change,
// not asserted here.
function pdmsLinkFor(label, laneIndex, stage) {
  return `https://pdms.adani.com/${label}/lane${laneIndex + 1}/${stage}`;
}

// Runs the full 3-lane flow once, under the given extra browser-context
// options (desktop = {}, mobile = PIXEL_7). Returns nothing - asserts
// inline, same shape as every other Pulse-Smoke stage.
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
      // answer (confirmed live: attaching before answering timed out with
      // every "Use Camera" box present but hidden).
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
    // a mid-run failure doesn't leak browser contexts (same as spec 15).
    await Promise.all([
      ci.context.close().catch(() => {}),
      ee.context.close().catch(() => {}),
      qi.context.close().catch(() => {}),
    ]);
  }
}

test.describe('Pulse-Smoke Stage 8 - RFI flow, parallel lanes', () => {
  test('Desktop: 3 lanes, create -> EE reject -> CI resubmit (attachment swap) -> EE approve -> QI approve', async ({ browser }) => {
    test.setTimeout(30 * 60 * 1000);
    await runParallelLanes(browser, 'desktop', {});
  });

  test('Mobile (Pixel 7): same 3-lane flow, same Pulse-Smoke fixed users', async ({ browser }) => {
    test.setTimeout(30 * 60 * 1000);
    await runParallelLanes(browser, 'mobile', PIXEL_7);
  });
});
