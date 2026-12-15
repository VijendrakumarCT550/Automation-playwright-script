// ===========================================================================
// Pulse-Smoke, Stage 11 — NC DRAFT: WORK-LOCATION-ONLY, RESUME, DISCARD.
//
// Port of tests/specs/57_nc_draft_ee_qi.spec.js onto Pulse-Smoke's own fixed
// roster (PS01/PS02). Per the app owner (docs/app-owner-decisions-and-
// conventions.md §3.10): an NC is drafted ONLY at creation, and only by the
// EE and the QI as NC creators (no other creator role gets a draft, and
// there is no resubmit draft/discard for NC); the draft floor is Work
// Location alone. For each of QI and EE, on both desktop and mobile: draft
// with Work Location only -> listed as "New NC" / In-Draft -> Continue
// resumes it -> Discard removes it. Nothing reaches the Work Section, so no
// ground is touched and no NC is raised — this spec is a correctness check,
// not a data-producing one.
//
// Ground: A-06c (NC family's own ground in this suite, matching
// tests/specs/22 and 09) — Work Location only, never deeper.
// ===========================================================================
const { test, expect, devices } = require('@playwright/test');
const { loginFreshUserSession } = require('../utils/helpers');
const { pulseSmokeUser } = require('../utils/pulse-smoke-users');
const { hasDraft, continueDraft, discardDraft } = require('../utils/draft-rows');
const NCCreatePage = require('../pages/NCCreatePage');

// loginFreshRoleSession(browser, role, contextOptions) equivalent on the
// fixed roster (PS01/PS02), same signature as helpers.js's own.
function loginFreshRoleSession(browser, role, contextOptions) {
  const { email, password } = pulseSmokeUser(role);
  return loginFreshUserSession(browser, email, password, contextOptions);
}

const WORK_LOCATION = 'A-06c';

const VIEWS = [
  { key: 'desktop', device: {} },
  { key: 'mobile', device: (({ defaultBrowserType, ...d }) => d)(devices['Pixel 7']) },
];

test.describe('Pulse-Smoke Stage 11 - NC draft by EE and QI: Work Location only, resume, delete', () => {
  for (const view of VIEWS) {
    for (const role of ['QI', 'EE']) {
      test(`${role}: an NC drafted with only Work Location is listed, resumed and deleted (${view.key})`, async ({ browser }) => {
        test.setTimeout(15 * 60 * 1000);
        const { context, page } = await loginFreshRoleSession(browser, role, {
          ...view.device,
          permissions: ['geolocation', 'camera'],
          geolocation: { latitude: 23.0225, longitude: 72.5714 },
        });
        try {
          expect(await hasDraft(page, 'nc'), `${role} ${view.key}: should start with no NC draft (clean up any left-over first)`).toBe(false);

          const nc = new NCCreatePage(page);
          await page.goto(`${process.env.BASE_URL}/my-tasks?type=nc`);
          await nc.goto();
          await nc.clickCreateNC();
          await nc.fillForm({ workLocation: WORK_LOCATION, assignees: null, capturePhoto: false });
          await nc.clickSaveDraft();
          await page.waitForTimeout(3000);

          expect(await hasDraft(page, 'nc'), `${role} ${view.key}: the draft should be listed as "New NC" / In-Draft in NC Pending with me`).toBe(true);

          await continueDraft(page, 'nc');
          await expect(nc.workLocationDropdown, `${role} ${view.key}: the resumed draft keeps its Work Location`).toContainText(WORK_LOCATION);
          console.log(`  [${role} ${view.key}] resumed at ${page.url()}`);

          await page.goto(`${process.env.BASE_URL}/my-tasks?type=nc`); // leave it as a draft again
          await page.waitForTimeout(2000);
          await discardDraft(page, 'nc');
          expect(await hasDraft(page, 'nc'), `${role} ${view.key}: after "Discard this draft?" Yes the NC draft should be gone`).toBe(false);
          console.log(`  [${role} ${view.key}] NC draft: listed, resumed, deleted`);
        } finally {
          await context.close();
        }
      });
    }
  }
});
