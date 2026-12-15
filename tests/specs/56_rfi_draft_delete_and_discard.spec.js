const { test, expect, devices } = require('@playwright/test');
const { loginAsRole } = require('../utils/helpers');
const { createData, readRecordCode } = require('../utils/create-data');
const { RFI_DATA, createNewRfi } = require('../utils/rfi-flow-turns');
const { openFromPendingWithMe } = require('../utils/rfi-nav');
const { hasDraft, offersDiscard, continueDraft, discardDraft } = require('../utils/draft-rows');
const MyTasksPage = require('../pages/MyTasksPage');
const RFICreatePage = require('../pages/RFICreatePage');
const RFIChecklistPage = require('../pages/RFIChecklistPage');
const RFIReviewPage = require('../pages/RFIReviewPage');

// ===========================================================================
// 68 — RFI DRAFT: DELETE AT CREATION, DISCARD AT RESUBMISSION (new model).
// App owner, 2026-11-03 (docs/app-owner-decisions-and-conventions.md §3.10):
//   * the CI drafts an RFI at CREATION and at RESUBMISSION;
//   * a creation draft ("New RFI", In-Draft) is resumed with the eye / Continue
//     and DELETED with the trash button ("Discard this draft?" Yes);
//   * a resubmit draft lives on the rejected RFI's own row; the same trash
//     ("Discard draft") throws away the CI's edits and the record goes back to
//     how it came back to the CI.
// Desktop AND mobile: DRAFT_VIEWPORT=mobile runs the same tests at a phone size
// (Pixel 7; cards with visible Continue / trash instead of the grid).
//   1. creation draft: draft -> listed -> Continue restores it -> delete -> gone;
//   2. resubmit draft: EE rejects -> CI edits Q1 and drafts -> the row offers
//      "Discard draft" -> Continue shows the edit -> discard -> the resubmit
//      form holds V1's answers again -> resubmitted unchanged -> EE and QI see
//      V1's answers and approve.
// Ground: A-06c / BL01 (RFI_DATA). Test 1 never picks a Work Section; test 2
// raises one RFI. CI / EE / QI are the .env users; skips without the rfi block.
// Run (desktop): npx cross-env PULSE_ENV=qa playwright test tests/specs/56_rfi_draft_delete_and_discard.spec.js --project=chromium --workers=1
// Run (mobile):  npx cross-env PULSE_ENV=qa DRAFT_VIEWPORT=mobile playwright test tests/specs/56_rfi_draft_delete_and_discard.spec.js --project=chromium --workers=1
// ===========================================================================

const MOBILE = process.env.DRAFT_VIEWPORT === 'mobile';
// Same device the smoke chains use for mobile (playwright.config.js SMOKE_VIEWPORTS).
const DEVICE = MOBILE ? (({ defaultBrowserType, ...d }) => d)(devices['Pixel 7']) : {};
const VIEW = MOBILE ? 'mobile' : 'desktop';
const V1_ANSWERS = (total) => Array.from({ length: total }, (_, i) => `OK - as per standard ${i + 1}`);
const DRAFT_EDIT = 'Draft edit - to be discarded';

test.describe.configure({ mode: 'serial' });

test.describe(`RFI draft: delete at creation, discard at resubmission (${VIEW})`, () => {
  test.skip(!((createData() || {}).rfi), 'needs the rfi block for this PULSE_ENV in tests/fixtures/pulse-create-data.json');

  let context, page;
  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext({
      ...DEVICE,
      permissions: ['geolocation', 'camera'],
      geolocation: { latitude: 23.0225, longitude: 72.5714 },
    });
    page = await context.newPage();
  });
  test.afterAll(async () => { if (context) await context.close(); });

  test(`creation draft: listed, resumed with Continue, deleted with the trash (${VIEW})`, async () => {
    test.setTimeout(20 * 60 * 1000);
    await loginAsRole(page, 'CI');
    expect(await hasDraft(page, 'rfi'), 'the CI should start with no creation draft (clean up any left-over first)').toBe(false);

    // Work Location + Package only: never reaches the Work Section, so nothing is consumed.
    const myTasks = new MyTasksPage(page);
    await page.goto(`${process.env.BASE_URL}/my-tasks`);
    await myTasks.waitForLoad();
    await myTasks.clickCreateRFI();
    const form = new RFICreatePage(page);
    await form.fillForm({ workLocation: RFI_DATA.workLocation, package: RFI_DATA.package, assignees: null, workSection: '__skip__' });
    await form.clickSaveDraft();
    await page.waitForTimeout(3000);

    expect(await hasDraft(page, 'rfi'), `${VIEW}: the draft should be listed as "New RFI" / In-Draft in Pending with me`).toBe(true);

    await continueDraft(page, 'rfi');
    expect(page.url(), `${VIEW}: Continue should open the editable draft form`).toContain('/create');
    await expect(form.workLocationDropdown, `${VIEW}: the resumed draft keeps its Work Location`).toContainText(RFI_DATA.workLocation);
    await expect(form.packageDropdown, `${VIEW}: the resumed draft keeps its Package`).toContainText(RFI_DATA.package);

    await page.goto(`${process.env.BASE_URL}/my-tasks`); // leave it as a draft again
    await page.waitForTimeout(2000);
    await discardDraft(page, 'rfi');
    expect(await hasDraft(page, 'rfi'), `${VIEW}: after "Discard this draft?" Yes the creation draft should be gone`).toBe(false);
    console.log(`  [${VIEW}] creation draft: listed, resumed, deleted`);
  });

  test(`resubmit draft: the CI's edits are discarded, the RFI goes back to V1 (${VIEW})`, async () => {
    test.setTimeout(30 * 60 * 1000);

    // CI raises it; EE rejects it from the checklist page.
    await loginAsRole(page, 'CI');
    const rfiId = await createNewRfi(page);
    const code = await readRecordCode(page, 'rfi', rfiId);
    console.log(`  [${VIEW}] raised ${code}`);

    await loginAsRole(page, 'EE');
    await openFromPendingWithMe(page, code);
    await new RFIReviewPage(page).rejectFromChecklistPage('Automated draft-discard test - reject so the CI resubmits');

    // CI: before any edit, does the rejected row offer Discard? (recorded, not assumed)
    await loginAsRole(page, 'CI');
    console.log(`  [${VIEW}] ${code} offers "Discard draft" before any edit: ${await offersDiscard(page, 'rfi', { code })}`);

    // Start the resubmit, change only Q1, save it as a draft.
    const checklist = await openResubmitChecklist(page, code);
    const total = (await checklist.readObservationInputs()).length;
    await checklist.setObservation(1, DRAFT_EDIT);
    await checklist.saveDraftButton.click();
    await page.waitForTimeout(3000);

    expect(await offersDiscard(page, 'rfi', { code }), `${VIEW}: with drafted edits, ${code}'s row should offer "Discard draft"`).toBe(true);

    // Continue brings the edit back.
    await continueDraft(page, 'rfi', { code });
    const resumed = await reachChecklist(page);
    expect((await resumed.readObservationInputs())[0], `${VIEW}: Continue should show the drafted Q1 edit`).toBe(DRAFT_EDIT);
    await page.goto(`${process.env.BASE_URL}/my-tasks`);
    await page.waitForTimeout(2000);

    // Discard: the edits are gone, the record is as it came back to the CI.
    await discardDraft(page, 'rfi', { code });
    expect(await offersDiscard(page, 'rfi', { code }), `${VIEW}: after discarding, ${code} should hold no draft`).toBe(false);

    const fresh = await openResubmitChecklist(page, code);
    expect(await fresh.readObservationInputs(), `${VIEW}: after discarding, the resubmit form should hold V1's answers again`).toEqual(V1_ANSWERS(total));
    await fresh.submitRFI();
    const newId = (page.url().match(/rfi\/([a-f0-9-]+)\/view/i) || [])[1];
    expect(newId, `${VIEW}: the unchanged resubmit should land on the new version's view`).toBeTruthy();
    const newCode = await readRecordCode(page, 'rfi', newId);

    // EE and QI see V1's answers - nothing of the discarded edit.
    for (const role of ['EE', 'QI']) {
      await loginAsRole(page, role);
      await openFromPendingWithMe(page, newCode);
      const review = new RFIReviewPage(page);
      await review.goToChecklistPage().catch(() => {});
      await review.expandAllChecklist();
      expect(await review.getAllObservationValues(), `${VIEW}: ${role} should see V1's answers, not the discarded edit`).toEqual(V1_ANSWERS(total));
      await review.approve();
      console.log(`  [${VIEW}] ${role} saw V1's answers on ${newCode} and approved`);
    }
  });
});

// Rejected RFI -> its view -> Resubmit -> (Page 1 locked) Proceed -> checklist.
async function openResubmitChecklist(page, code) {
  await openFromPendingWithMe(page, code);
  if (!page.url().includes('/re-submit')) {
    const resubmit = page.getByRole('button', { name: /resubmit|edit/i }).first();
    await resubmit.waitFor({ state: 'visible', timeout: 15000 });
    await resubmit.click();
    await page.waitForLoadState('networkidle');
  }
  return reachChecklist(page);
}

// A resubmit / resumed form may open on Page 1: Proceed to the checklist if so.
async function reachChecklist(page) {
  const checklist = new RFIChecklistPage(page);
  // The checklist page shows "Answer all the questions" (its questions may be
  // collapsed, so an observation input is not a reliable sign); Page 1 does not.
  const onChecklist = await page.locator('text=Answer all the questions').first()
    .waitFor({ state: 'visible', timeout: 5000 }).then(() => true).catch(() => false);
  if (!onChecklist) await new RFICreatePage(page).clickProceed();
  return checklist;
}
