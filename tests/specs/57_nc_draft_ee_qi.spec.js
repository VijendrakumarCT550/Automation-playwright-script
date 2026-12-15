const { test, expect, devices } = require('@playwright/test');
const { loginAsRole } = require('../utils/helpers');
const { createData } = require('../utils/create-data');
const { hasDraft, continueDraft, discardDraft } = require('../utils/draft-rows');
const NCCreatePage = require('../pages/NCCreatePage');

// ===========================================================================
// 69 — NC DRAFT FOR THE EE AND THE QI (new model).
// App owner, 2026-11-03 (docs/app-owner-decisions-and-conventions.md §3.10):
//   * an NC is drafted ONLY at creation, and only by the EE and the QI (no
//     other creator role gets a draft; NC has no resubmit draft);
//   * the draft floor has moved: Work Location alone is enough ("New NC",
//     DRAFT, In-Draft in the creator's NC Pending with me);
//   * Continue resumes it; the trash ("Discard this draft?" Yes) deletes it.
// For each of QI and EE: draft with Work Location only -> listed -> Continue
// restores it -> delete -> gone. Nothing reaches the Work Section, so no ground
// is touched and no NC is raised.
// Desktop AND mobile: DRAFT_VIEWPORT=mobile runs it at a phone size (Pixel 7).
// QI / EE are the .env users; skips without the nc block.
// Run (desktop): npx cross-env PULSE_ENV=qa playwright test tests/specs/57_nc_draft_ee_qi.spec.js --project=chromium --workers=1
// Run (mobile):  npx cross-env PULSE_ENV=qa DRAFT_VIEWPORT=mobile playwright test tests/specs/57_nc_draft_ee_qi.spec.js --project=chromium --workers=1
// ===========================================================================

const MOBILE = process.env.DRAFT_VIEWPORT === 'mobile';
const DEVICE = MOBILE ? (({ defaultBrowserType, ...d }) => d)(devices['Pixel 7']) : {};
const VIEW = MOBILE ? 'mobile' : 'desktop';
const data = createData() || {};

test.describe(`NC draft by the EE and the QI: Work Location only, resume, delete (${VIEW})`, () => {
  test.skip(!data.nc, 'needs the nc block for this PULSE_ENV in tests/fixtures/pulse-create-data.json');

  for (const role of ['QI', 'EE']) {
    test(`${role}: an NC drafted with only Work Location is listed, resumed and deleted (${VIEW})`, async ({ browser }) => {
      test.setTimeout(15 * 60 * 1000);
      const context = await browser.newContext({
        ...DEVICE,
        permissions: ['geolocation', 'camera'],
        geolocation: { latitude: 23.0225, longitude: 72.5714 },
      });
      const page = await context.newPage();
      try {
        await loginAsRole(page, role);
        expect(await hasDraft(page, 'nc'), `${role}: should start with no NC draft (clean up any left-over first)`).toBe(false);

        const nc = new NCCreatePage(page);
        await page.goto(`${process.env.BASE_URL}/my-tasks?type=nc`);
        await nc.goto();
        await nc.clickCreateNC();
        await nc.fillForm({ workLocation: data.nc.form.workLocation, assignees: null, capturePhoto: false });
        await nc.clickSaveDraft();
        await page.waitForTimeout(3000);

        expect(await hasDraft(page, 'nc'), `${role} ${VIEW}: the draft should be listed as "New NC" / In-Draft in NC Pending with me`).toBe(true);

        await continueDraft(page, 'nc');
        await expect(nc.workLocationDropdown, `${role} ${VIEW}: the resumed draft keeps its Work Location`).toContainText(data.nc.form.workLocation);
        console.log(`  [${role} ${VIEW}] resumed at ${page.url()}`);

        await page.goto(`${process.env.BASE_URL}/my-tasks?type=nc`); // leave it as a draft again
        await page.waitForTimeout(2000);
        await discardDraft(page, 'nc');
        expect(await hasDraft(page, 'nc'), `${role} ${VIEW}: after "Discard this draft?" Yes the NC draft should be gone`).toBe(false);
        console.log(`  [${role} ${VIEW}] NC draft: listed, resumed, deleted`);
      } finally {
        await context.close();
      }
    });
  }
});
