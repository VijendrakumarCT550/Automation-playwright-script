// ===========================================================================
// Pulse+DRS_Smoke — 16. NC DRAFT: WORK-LOCATION-ONLY, RESUME, DISCARD.
//
// Ported from tests/Pulse-Smoke/PS11_nc_draft_discard.spec.js, unchanged in
// mechanism - only the ground is this suite's own (this project's own
// recorded workLocation, P1EE/P1QI). Per the app owner: an NC is drafted
// ONLY at creation, and only by the EE and the QI as NC creators; the draft
// floor is Work Location alone. For each of QI and EE, on both desktop and
// mobile: draft with Work Location only -> listed as "New NC" / In-Draft ->
// Continue resumes it -> Discard removes it. Nothing reaches the Work
// Section, so no ground is touched and no NC is raised.
//
// Needs PDS08_users + PDS09_wam (P1EE/P1QI created and mapped @ PDSWA1).
// Run:
//   npx cross-env DRS_ENV=dev PULSE_ENV=test playwright test --project=pulse-drs-smoke -g "PDS16" --workers=1
// ===========================================================================
const { test, expect, devices } = require('@playwright/test');
const { hasDraft, continueDraft, discardDraft } = require('../utils/draft-rows');
const NCCreatePage = require('../pages/NCCreatePage');
const { ENV, loginFreshRoleSession } = require('./pds-flow-users');
const { currentProject } = require('./pds-mvg-state');

const VIEWS = [
  { key: 'desktop', device: {} },
  { key: 'mobile', device: (({ defaultBrowserType, ...d }) => d)(devices['Pixel 7']) },
];

test.describe('Pulse+DRS_Smoke Stage 16 - NC draft by EE and QI: Work Location only, resume, delete', () => {
  for (const view of VIEWS) {
    for (const role of ['QI', 'EE']) {
      test(`${role}: an NC drafted with only Work Location is listed, resumed and deleted (${view.key})`, async ({ browser }) => {
        test.setTimeout(15 * 60 * 1000);
        const workLocation = currentProject(ENV).workLocation;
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
          await nc.fillForm({ workLocation, assignees: null, capturePhoto: false });
          await nc.clickSaveDraft();
          await page.waitForTimeout(3000);

          expect(await hasDraft(page, 'nc'), `${role} ${view.key}: the draft should be listed as "New NC" / In-Draft in NC Pending with me`).toBe(true);

          await continueDraft(page, 'nc');
          await expect(nc.workLocationDropdown, `${role} ${view.key}: the resumed draft keeps its Work Location`).toContainText(workLocation);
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
