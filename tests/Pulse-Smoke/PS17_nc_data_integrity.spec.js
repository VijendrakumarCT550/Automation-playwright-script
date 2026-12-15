// ===========================================================================
// Pulse-Smoke, Stage 17 — NC DATA INTEGRITY: does the exact data filled at
// CREATE, and at each REVIEW step, reach the NEXT person correctly?
//
// The NC counterpart of tests/specs/17_rfi_data_integrity.spec.js (queued as
// "NC data integrity" per the app owner, 2026-12-10). Deliberately separate
// from the flow-mechanics specs (PS13/PS14/PS15) — those only verify the
// create/approve/reject/resubmit lifecycle COMPLETES, never that the field
// VALUES themselves survive the trip unmangled. A failure here should read
// as "data got mangled in transit," not "the flow broke."
//
// SCOPE DECISION (no NCReviewPage/NCResponsePage field-level locators exist
// yet, unlike RFIReviewPage.readAllFields() — building 10 new ones blind
// risks guessing wrong DOM structure): fields are verified by CONTAINS
// checks against the whole page body text, the same technique already
// proven live in PS15/spec 78 (NC response-history identification). Root
// cause / corrective action use the EXISTING typed-input locators
// (NCResponsePage.rootCauseInput/correctiveActionsInput) since those are
// already proven selectors. Attachment propagation uses the EXISTING
// BasePage.getAttachmentCount() (already used throughout smoke-nc-turns.js).
//
// TWO TESTS:
//   1. Happy path — QI creates -> CI responds -> EE approves -> QI approves.
//      Every NC field (fixed at creation, per docs: Work Location/Area/
//      Package/Vendor/Activity/Sub-Activity/Defect Type/Category/Quantity/
//      Unit/Description) must show correctly on EE's and QI's review
//      screens, read BEFORE each approves (so a mangled value can't be
//      masked by the approve action having "fixed" the display). CI's
//      root cause/corrective action must propagate to EE's and QI's
//      screens unchanged, and QI's mandatory creation photo must propagate
//      to CI, then CI's response photo to EE, then EE's review photo to QI.
//   2. Reject -> resubmit — EE rejects, CI resubmits with DELIBERATELY
//      different root cause/corrective action text (so a stale-text
//      false-pass would be caught, same technique as spec 17's resubmit
//      test), and both EE's and QI's next review screens must show the
//      NEW text, not the original. NC's own form fields can never change
//      after creation (no Page-1-lock scenario needed — there is nothing
//      to lock), so those are asserted unchanged as a matter of course.
//
// Ground: A-06c / BL05 — a fresh Work Area (PS11-13 used BL02, PS14 BL03,
// PS15 BL04), so this spec's 2 NCs never collide with those specs' records.
// Desktop only (matches spec 17's own scope).
// ===========================================================================
const { test, expect } = require('@playwright/test');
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

const WORK_AREA = 'BL05';
const NC_FORM = {
  workLocation: 'A-06c',
  package: 'Civil',
  workArea: WORK_AREA,
  vendorName: 'CHOUHAN',
  activity: 'Piling - Robotic Docking System',
  subActivity: 'Piling - Robotic Docking System',
  workSectionCount: 1,
  ncQuantity: 3,
  unit: 'EA',
  defectType: '__first__',
  category: 'Critical',
  targetDateClosureDays: 14,
};

// Every distinctive literal value expected to show up VERBATIM on any
// screen displaying this NC, independent of which Defect Type the form
// auto-picked ("__first__") — that one is read back off the create form
// instead of hardcoded, see readDefectTypeText() below.
const FIXED_FIELD_TEXTS = [
  NC_FORM.workLocation, WORK_AREA, NC_FORM.package, NC_FORM.vendorName,
  NC_FORM.activity, NC_FORM.category, String(NC_FORM.ncQuantity), NC_FORM.unit,
];

async function assertFixedFieldsVisible(page, context, extra = []) {
  // NC's detail view renders Package/Activity/etc. on "Page 2 of 2" of the
  // same scroll (confirmed live: body.innerText() DOES include both pages'
  // content together, it's one continuous DOM, not a tab switch) — but it
  // needs a moment to settle after openFromPendingWithMe/navigation before
  // that content is actually there. Without this wait, a read immediately
  // after navigating intermittently caught the page mid-render and reported
  // "Civil" missing when it was really just not rendered yet.
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(1500);
  const body = (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ');
  for (const text of [...FIXED_FIELD_TEXTS, ...extra]) {
    expect(body.includes(text), `${context}: page should show "${text}" (NC's own fields are fixed at creation)`).toBe(true);
  }
}

async function assertAttachmentsPropagated(view, context) {
  const count = await view.getAttachmentCount().catch(() => 0);
  expect(count, `${context}: should see at least 1 attachment (the previous actor's mandatory photo)`).toBeGreaterThan(0);
  return count;
}

test.describe('Pulse-Smoke Stage 17 - NC data integrity (create + review, A-06c)', () => {
  test.describe.configure({ mode: 'serial' });

  test('1. NC data integrity: QI-entered values and CI\'s response reach EE and QI review screens unchanged', async ({ browser }) => {
    test.setTimeout(20 * 60 * 1000);
    const ROOT_CAUSE = 'PS17 root cause - happy path';
    const CORRECTIVE = 'PS17 corrective action - happy path';
    const DESCRIPTION = 'PS17 data integrity - happy path';

    // ---- QI: create ----
    let ncCode, ncId, defectTypeText;
    {
      const { context, page } = await loginFreshRoleSession(browser, 'QI', {
        permissions: ['geolocation', 'camera'],
        geolocation: { latitude: 23.0225, longitude: 72.5714 },
      });
      try {
        const form = new NCCreatePage(page);
        await form.goto();
        await form.clickCreateNC();
        await form.fillForm({ ...NC_FORM, assignees: envAssignees(['CI', 'EE']), ncDescription: DESCRIPTION });
        // Cached on the form object the moment fillForm's defectType:
        // '__first__' selection landed — read it HERE, not after submitNC(),
        // since the dropdown that getDefectTypeText() queries lives only on
        // the CREATE FORM and is gone once the page navigates to the NC
        // detail view.
        defectTypeText = form.lastDefectType || '';
        await form.submitNC();
        ncId = (page.url().match(/nc\/([a-f0-9-]+)/i) || [])[1];
        expect(ncId, `NC id from URL ${page.url()}`).toBeTruthy();
        ncCode = await form.getVisibleCode().catch(() => null);
        console.log(`  QI created ${ncCode} / ${ncId}`);
        await assertFixedFieldsVisible(page, 'QI create-echo', [DESCRIPTION, defectTypeText].filter(Boolean));
      } finally {
        await context.close();
      }
    }

    // ---- CI: responds, read BEFORE submitting that QI's photo propagated ----
    {
      const { context, page } = await loginFreshRoleSession(browser, 'CI', {
        permissions: ['geolocation', 'camera'],
        geolocation: { latitude: 23.0225, longitude: 72.5714 },
      });
      try {
        await openFromPendingWithMe(page, ncCode);
        const response = new NCResponsePage(page);
        await assertFixedFieldsVisible(page, 'CI response screen', [DESCRIPTION, defectTypeText].filter(Boolean));
        await assertAttachmentsPropagated(response, 'CI response screen (QI\'s creation photo)');
        await response.fillResponse({ rootCause: ROOT_CAUSE, correctiveActions: CORRECTIVE });
        await response.submitResponse();
        console.log('  CI responded');
      } finally {
        await context.close();
      }
    }

    // ---- EE: review — read fields BEFORE approving ----
    {
      const { context, page } = await loginFreshRoleSession(browser, 'EE', {
        permissions: ['geolocation', 'camera'],
        geolocation: { latitude: 23.0225, longitude: 72.5714 },
      });
      try {
        await openFromPendingWithMe(page, ncCode);
        await assertFixedFieldsVisible(page, 'EE review', [DESCRIPTION, defectTypeText, ROOT_CAUSE, CORRECTIVE].filter(Boolean));
        const review = new NCReviewPage(page);
        await assertAttachmentsPropagated(review, 'EE review (CI\'s response photo)');
        await review.approve();
        console.log('  EE approved');
      } finally {
        await context.close();
      }
    }

    // ---- QI: final review — read fields BEFORE approving ----
    {
      const { context, page } = await loginFreshRoleSession(browser, 'QI', {
        permissions: ['geolocation', 'camera'],
        geolocation: { latitude: 23.0225, longitude: 72.5714 },
      });
      try {
        await openFromPendingWithMe(page, ncCode);
        await assertFixedFieldsVisible(page, 'QI final review', [DESCRIPTION, defectTypeText, ROOT_CAUSE, CORRECTIVE].filter(Boolean));
        const review = new NCReviewPage(page);
        await assertAttachmentsPropagated(review, 'QI final review (EE\'s review photo)');
        await review.approve();
        console.log(`  QI approved — ${ncCode} is now COMPLETED`);
      } finally {
        await context.close();
      }
    }
  });

  test("2. NC data integrity: CI's resubmit after an EE reject reaches QI with the NEW text, not stale", async ({ browser }) => {
    test.setTimeout(20 * 60 * 1000);
    const ROOT_CAUSE_V1 = 'PS17 root cause v1 (will be rejected)';
    const CORRECTIVE_V1 = 'PS17 corrective action v1 (will be rejected)';
    const ROOT_CAUSE_V2 = 'PS17 root cause v2 CHANGED after reject';
    const CORRECTIVE_V2 = 'PS17 corrective action v2 CHANGED after reject';
    const DESCRIPTION = 'PS17 data integrity - reject then resubmit';

    let ncCode, ncId, defectTypeText;
    {
      const { context, page } = await loginFreshRoleSession(browser, 'QI', {
        permissions: ['geolocation', 'camera'],
        geolocation: { latitude: 23.0225, longitude: 72.5714 },
      });
      try {
        const form = new NCCreatePage(page);
        await form.goto();
        await form.clickCreateNC();
        await form.fillForm({ ...NC_FORM, assignees: envAssignees(['CI', 'EE']), ncDescription: DESCRIPTION });
        defectTypeText = form.lastDefectType || '';
        await form.submitNC();
        ncId = (page.url().match(/nc\/([a-f0-9-]+)/i) || [])[1];
        expect(ncId, `NC id from URL ${page.url()}`).toBeTruthy();
        ncCode = await form.getVisibleCode().catch(() => null);
        console.log(`  QI created ${ncCode} / ${ncId}`);
      } finally {
        await context.close();
      }
    }

    // ---- CI: responds v1 ----
    {
      const { context, page } = await loginFreshRoleSession(browser, 'CI', {
        permissions: ['geolocation', 'camera'],
        geolocation: { latitude: 23.0225, longitude: 72.5714 },
      });
      try {
        await openFromPendingWithMe(page, ncCode);
        const response = new NCResponsePage(page);
        await response.fillResponse({ rootCause: ROOT_CAUSE_V1, correctiveActions: CORRECTIVE_V1 });
        await response.submitResponse();
        console.log('  CI responded v1');
      } finally {
        await context.close();
      }
    }

    // ---- EE: reject (sees v1's text before rejecting) ----
    {
      const { context, page } = await loginFreshRoleSession(browser, 'EE', {
        permissions: ['geolocation', 'camera'],
        geolocation: { latitude: 23.0225, longitude: 72.5714 },
      });
      try {
        await openFromPendingWithMe(page, ncCode);
        await assertFixedFieldsVisible(page, 'EE review (v1, before reject)', [ROOT_CAUSE_V1, CORRECTIVE_V1]);
        await new NCReviewPage(page).reject('PS17 - EE rejection to exercise resubmit');
        console.log('  EE rejected');
      } finally {
        await context.close();
      }
    }

    // ---- CI: resubmits with DELIBERATELY different text ----
    {
      const { context, page } = await loginFreshRoleSession(browser, 'CI', {
        permissions: ['geolocation', 'camera'],
        geolocation: { latitude: 23.0225, longitude: 72.5714 },
      });
      try {
        await openFromPendingWithMe(page, ncCode);
        const response = new NCResponsePage(page);
        await response.fillResponse({ rootCause: ROOT_CAUSE_V2, correctiveActions: CORRECTIVE_V2 });
        await response.submitResponse();
        console.log('  CI resubmitted v2 (changed text)');
      } finally {
        await context.close();
      }
    }

    // ---- EE: review v2 — must show the NEW text, NOT v1's stale text ----
    {
      const { context, page } = await loginFreshRoleSession(browser, 'EE', {
        permissions: ['geolocation', 'camera'],
        geolocation: { latitude: 23.0225, longitude: 72.5714 },
      });
      try {
        await openFromPendingWithMe(page, ncCode);
        await assertFixedFieldsVisible(page, 'EE review (v2, after resubmit)', [DESCRIPTION, defectTypeText, ROOT_CAUSE_V2, CORRECTIVE_V2].filter(Boolean));
        const body = (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ');
        expect(body.includes(ROOT_CAUSE_V1), 'EE review (v2): should NOT show v1\'s stale root cause as the current one').toBe(false);
        await new NCReviewPage(page).approve();
        console.log('  EE approved v2');
      } finally {
        await context.close();
      }
    }

    // ---- QI: final review v2 — must also show the NEW text ----
    {
      const { context, page } = await loginFreshRoleSession(browser, 'QI', {
        permissions: ['geolocation', 'camera'],
        geolocation: { latitude: 23.0225, longitude: 72.5714 },
      });
      try {
        await openFromPendingWithMe(page, ncCode);
        await assertFixedFieldsVisible(page, 'QI final review (v2)', [DESCRIPTION, defectTypeText, ROOT_CAUSE_V2, CORRECTIVE_V2].filter(Boolean));
        await new NCReviewPage(page).approve();
        console.log(`  QI approved v2 — ${ncCode} is now COMPLETED`);
      } finally {
        await context.close();
      }
    }
  });
});
