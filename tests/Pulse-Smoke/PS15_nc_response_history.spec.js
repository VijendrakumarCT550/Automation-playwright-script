// ===========================================================================
// Pulse-Smoke, Stage 15 — NC RESPONSE HISTORY RETENTION, DESKTOP THEN MOBILE.
//
// Port of tests/specs/78_nc_response_history.spec.js onto Pulse-Smoke's own
// fixed roster (PS01/PS02), run on BOTH viewports (the original was
// desktop/chromium only).
//
// NC history covers ONLY the CI's Root Cause and Corrective Action responses
// (docs/app-owner-decisions-and-conventions.md: NC's own form fields are
// fixed at creation and never change, so there is nothing else to track
// history for). A rejected-then-responded-again NC shows a "View all
// responses (n)" link below the current EE/QI verdict cards; expanding it
// lists older responses newest first, each tagged "V<n> · Rejected by
// <role>". QI creates the NC (same creator spec 78 used) — this spec is
// about the history feature itself, not the creator matrix (PS14 already
// covers all 5 creator roles for the flow).
//
// MOBILE EXPLORATION (app owner, 2026-12-10, "if anything extra required in
// mobile view for history check go and explore"): NC's review page has only
// ONE layout regardless of viewport — unlike RFI, which splits Page 1 /
// Checklist across a "Proceed" hop on mobile (the bug PS09 found and fixed
// in pulse-smoke-rfi-turns.js), NC has no such split (confirmed by
// smoke-nc-turns.js's header comment: "ONE reject mechanism ... no page-1-
// lock rule"). The "View all responses" link and its expansion both live on
// the single NC details view on any viewport, so NCReviewPage.
// openResponseHistory() (a plain text-locator click, no page/tab navigation)
// needed NO mobile-specific handling — confirmed live below.
//
// Ground: A-06c / BL04 / Civil — one Work Area further up from PS11-13's
// BL02 and PS14's BL03, so this spec's 2 NCs (1 per viewport) never collide
// with either family's records.
// ===========================================================================
const { test, expect, devices } = require('@playwright/test');
const { loginFreshUserSession } = require('../utils/helpers');
const { pulseSmokeUser, pulseSmokeAssignees: envAssignees } = require('../utils/pulse-smoke-users');
const { openFromPendingWithMe } = require('../utils/nc-nav');
const NCCreatePage = require('../pages/NCCreatePage');
const NCResponsePage = require('../pages/NCResponsePage');
const NCReviewPage = require('../pages/NCReviewPage');

function loginFreshRoleSession(browser, role, contextOptions) {
  const { email, password } = pulseSmokeUser(role);
  return loginFreshUserSession(browser, email, password, contextOptions);
}

const WORK_AREA = 'BL04';
const NC_FORM = {
  workLocation: 'A-06c',
  package: 'Civil',
  workArea: WORK_AREA,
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

const ROOT_CAUSE_V1 = 'PS15 root cause v1';
const CORRECTIVE_V1 = 'PS15 corrective action v1';
const ROOT_CAUSE_V2 = 'PS15 root cause v2 CHANGED';
const CORRECTIVE_V2 = 'PS15 corrective action v2 CHANGED';

// NOT its own test.describe per viewport. Both runPass() calls register their
// tests into the ONE top-level describe below, which is configured serial —
// so desktop's 5 steps run to completion BEFORE mobile's first step starts,
// enforced by Playwright's own serial dispatch regardless of --workers.
// (Two separate top-level describes, each internally serial, do NOT
// guarantee this: Playwright is still free to interleave the TWO describes
// across workers, which is exactly what happened on this spec's first
// build — desktop's and mobile's "QI creates NC" steps ran concurrently,
// same QI account, same form details, pure luck the backend handed out
// sequential codes instead of colliding. One shared serial describe closes
// that gap for good, independent of whether --workers=1 is remembered.)
function runPass(viewportKey, deviceContextOptions) {
  {
    let ncId = null;
    let ncCode = null;

    test(`QI creates NC (${viewportKey})`, async ({ browser }) => {
      test.setTimeout(10 * 60 * 1000);
      const { context, page } = await loginFreshRoleSession(browser, 'QI', deviceContextOptions);
      try {
        const form = new NCCreatePage(page);
        await form.goto();
        await form.clickCreateNC();
        await form.fillForm({
          ...NC_FORM,
          assignees: envAssignees(['CI', 'EE']),
          ncDescription: `PS15 - NC history retention (${viewportKey})`,
        });
        await form.submitNC();
        ncId = (page.url().match(/nc\/([a-f0-9-]+)/i) || [])[1];
        expect(ncId, `NC id from URL ${page.url()}`).toBeTruthy();
        ncCode = await form.getVisibleCode().catch(() => null);
        console.log(`  ${viewportKey}: NC created ${ncCode} / ${ncId}`);
      } finally {
        await context.close();
      }
    });

    test(`CI responds v1 (${viewportKey})`, async ({ browser }) => {
      test.setTimeout(10 * 60 * 1000);
      const { context, page } = await loginFreshRoleSession(browser, 'CI', deviceContextOptions);
      try {
        await openFromPendingWithMe(page, ncCode);
        const response = new NCResponsePage(page);
        await response.fillResponse({ rootCause: ROOT_CAUSE_V1, correctiveActions: CORRECTIVE_V1 });
        await response.submitResponse();
        console.log(`  ${viewportKey}: CI responded v1`);
      } finally {
        await context.close();
      }
    });

    test(`EE approves, QI rejects to produce history (${viewportKey})`, async ({ browser }) => {
      test.setTimeout(10 * 60 * 1000);
      {
        const { context, page } = await loginFreshRoleSession(browser, 'EE', deviceContextOptions);
        try {
          await openFromPendingWithMe(page, ncCode);
          await new NCReviewPage(page).approve();
          console.log(`  ${viewportKey}: EE approved`);
        } finally {
          await context.close();
        }
      }
      {
        const { context, page } = await loginFreshRoleSession(browser, 'QI', deviceContextOptions);
        try {
          await openFromPendingWithMe(page, ncCode);
          await new NCReviewPage(page).reject(`PS15 - QI rejection to produce history (${viewportKey})`);
          console.log(`  ${viewportKey}: QI rejected`);
        } finally {
          await context.close();
        }
      }
    });

    test(`CI responds again (v2), EE and QI approve to completion (${viewportKey})`, async ({ browser }) => {
      test.setTimeout(15 * 60 * 1000);
      {
        const { context, page } = await loginFreshRoleSession(browser, 'CI', deviceContextOptions);
        try {
          await openFromPendingWithMe(page, ncCode);
          const response = new NCResponsePage(page);
          await response.fillResponse({ rootCause: ROOT_CAUSE_V2, correctiveActions: CORRECTIVE_V2 });
          await response.submitResponse();
          console.log(`  ${viewportKey}: CI responded v2`);
        } finally {
          await context.close();
        }
      }
      {
        const { context, page } = await loginFreshRoleSession(browser, 'EE', deviceContextOptions);
        try {
          await openFromPendingWithMe(page, ncCode);
          await new NCReviewPage(page).approve();
          console.log(`  ${viewportKey}: EE approved v2`);
        } finally {
          await context.close();
        }
      }
      {
        const { context, page } = await loginFreshRoleSession(browser, 'QI', deviceContextOptions);
        try {
          await openFromPendingWithMe(page, ncCode);
          // NC resubmits create a new child record with its OWN id (same as
          // RFI) — the id captured at creation is now archived. Re-read it
          // here, at the final review step, so the history-check test opens
          // the LIVE record.
          ncId = (page.url().match(/nc\/([a-f0-9-]+)/i) || [])[1] || ncId;
          await new NCReviewPage(page).approve();
          console.log(`  ${viewportKey}: QI approved v2 — NC ${ncCode} (${ncId}) is now COMPLETED`);
        } finally {
          await context.close();
        }
      }
    });

    test(`the NC shows response history with the rejected v1 response (${viewportKey})`, async ({ browser }) => {
      test.setTimeout(10 * 60 * 1000);
      const { context, page } = await loginFreshRoleSession(browser, 'CI', deviceContextOptions);
      try {
        await page.goto(`${process.env.BASE_URL}/my-tasks/nc/${ncId}`);
        await page.waitForLoadState('networkidle');

        const review = new NCReviewPage(page);
        const historyText = await review.openResponseHistory();
        expect(historyText, `${viewportKey}: the expanded history should name a rejecting role`)
          .toMatch(/V\d+\s*[·.]\s*Rejected by/i);
        expect(historyText, `${viewportKey}: the expanded history should show the v1 root cause`)
          .toContain(ROOT_CAUSE_V1);
        console.log(`  ${viewportKey}: NC response history confirmed — version + rejector + prior root cause present`);
      } finally {
        await context.close();
      }
    });
  }
}

test.describe('Pulse-Smoke Stage 15 - NC response history retention (desktop then mobile)', () => {
  test.describe.configure({ mode: 'serial' });
  runPass('desktop', {});
  runPass('mobile', (({ defaultBrowserType, ...d }) => d)(devices['Pixel 7']));
});
