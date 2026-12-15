// ===========================================================================
// RFI REMARK + PDMS LINK (app owner, 2026-12-09).
//
// New CI-facing fields on Create/Resubmit RFI: an optional "Remark" (free
// text, Page 1) and an optional "PDMS Link" (a URL, checklist/submit page).
// Both appear on the RFI view and the approved checklist PDF when filled in.
// Locators confirmed live via tests/specs/inspection/00_inspect_rfi_remark_pdms_link.spec.js:
//   - Remark:    <textarea placeholder="Enter remark (optional)">, Page 1.
//     Persists onto the checklist page too, but DISABLED there.
//   - PDMS Link: <input type="url" placeholder="https://pdms.adani.com/…">,
//     checklist/submit page ONLY - no Page-1 equivalent.
//
// PDMS LINK VALIDATION, CORRECTED (app owner, 2026-12-09): TODAY it is
// adani.com-DOMAIN-only - any https/http adani.com link is accepted. An
// https-ONLY restriction is a PLANNED FUTURE change, not shipped - do not
// assert it here (see docs/project memory project_rfi_remark_pdms_link_feature.md).
//
// Ground: S05b / BL01 / Civil (this chain's own flow ground, same as
// tests/Pulse-Smoke/PS05's cascade) - ".env" CI/EE/QI, not the DRS CR batch.
//
// PDF-CONTENT CHECK (does the approved checklist PDF actually print Remark /
// PDMS Link) is NOT YET BUILT - it needs a PDF-text-extraction dependency
// (pdf-parse) that isn't installed and whose installation needs the app
// owner's approval (blocked by the permission system, 2026-12-09). Everything
// else - validation, RFI view display, review-screen display, draft-with-
// attachment survival - is covered below.
// ===========================================================================
const { test, expect } = require('@playwright/test');
const { loginAsRole } = require('../utils/helpers');
const { envAssignees, envFlowUser } = require('../utils/create-data');
const { openFromPendingWithMe } = require('../utils/rfi-nav');
const { readRoutedUsers } = require('../utils/pending-with-me');
const MyTasksPage      = require('../pages/MyTasksPage');
const RFICreatePage    = require('../pages/RFICreatePage');
const RFIChecklistPage = require('../pages/RFIChecklistPage');
const RFIReviewPage    = require('../pages/RFIReviewPage');
const RFIListPage      = require('../pages/RFIListPage');

const FORM = {
  workLocation:         'S05b',
  package:              'Civil',
  workArea:             'BL01',
  assignees:            envAssignees(['EE', 'QI']),
  subPackage:           'Piling (MMS, Inverter, LT Cable Hangers)',
  activity:             'Piling - MMS',
  subActivity:          'Piling - MMS',
  inspectionCheckpoint: 'Pre Pour Inspection - Pile',
  inspectionChecklist:  'Micro Pile Checklist',
  workSection:          '__random__',
};

const VALID_PDMS_LINK = 'https://pdms.adani.com/project/S05b/doc/1';
const INVALID_DOMAIN_LINKS = [
  'https://pdms.example.com/project/S05b/doc/1',
  'https://notadani.com/doc',
];

async function resetToMyTasks(page, myTasks) {
  for (let attempt = 0; attempt < 5 && page.url().includes('/create'); attempt++) {
    const cancelBtn = page.getByRole('button', { name: 'Cancel' });
    if (await cancelBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
      await cancelBtn.click();
      await page.waitForTimeout(2000);
    }
    await page.goto(`${process.env.BASE_URL}/my-tasks`);
    await page.waitForTimeout(2000);
  }
  await page.goto(`${process.env.BASE_URL}/my-tasks`);
  await myTasks.waitForLoad();
}

test.describe('RFI Remark + PDMS Link', () => {
  test('PDMS Link rejects a non-adani.com domain, accepts an adani.com one', async ({ browser }) => {
    test.setTimeout(10 * 60 * 1000);
    const context = await browser.newContext({ permissions: ['geolocation', 'camera'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
    const page = await context.newPage();
    await loginAsRole(page, 'CI');
    const myTasks = new MyTasksPage(page);

    await myTasks.clickCreateRFI();
    const rfiCreate = new RFICreatePage(page);
    await rfiCreate.fillForm({ ...FORM, remark: 'PDMS link validation check' });
    await rfiCreate.clickProceed();

    const checklist = new RFIChecklistPage(page);
    await checklist.fillAllObservations('OK - as per standard', true);

    for (const bad of INVALID_DOMAIN_LINKS) {
      await checklist.fillPdmsLink(bad);
      await checklist.clickSubmit().catch(() => {});
      await page.waitForTimeout(1000);
      const stillOnChecklist = await checklist.pdmsLinkInput.isVisible({ timeout: 3000 }).catch(() => false);
      const message = await checklist.pdmsLinkValidationMessage();
      console.log(`  "${bad}" -> stayed on checklist page: ${stillOnChecklist}, message: "${message}"`);
      expect(
        stillOnChecklist,
        `A PDMS Link outside adani.com ("${bad}") should be rejected, not silently submitted`
      ).toBe(true);
      // Clear the confirm popup if Submit somehow opened one, so the next
      // iteration starts clean.
      if (await checklist.confirmPopup.isVisible({ timeout: 1000 }).catch(() => false)) {
        await checklist.cancelSubmit().catch(() => {});
      }
    }

    await checklist.fillPdmsLink(VALID_PDMS_LINK);
    await checklist.submitRFI();

    const match = page.url().match(/rfi\/([a-f0-9-]+)\/view/i);
    expect(match, `A valid adani.com PDMS Link should let the RFI submit - landed on ${page.url()} instead`).toBeTruthy();
    console.log(`  valid adani.com PDMS Link accepted, submitted as rfi id ${match[1]}`);

    await context.close();
  });

  test('Remark + PDMS Link survive a draft-with-attachment round trip, then appear on RFI view and EE/QI review', async ({ browser }) => {
    test.setTimeout(15 * 60 * 1000);
    const context = await browser.newContext({ permissions: ['geolocation', 'camera'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
    const page = await context.newPage();
    await loginAsRole(page, 'CI');
    const myTasks = new MyTasksPage(page);

    const remarkText = `Remark+attachment draft check ${Date.now()}`;

    // ---- Draft WITH a Remark and a checklist photo attachment, then resume ----
    await myTasks.clickCreateRFI();
    const rfiCreate = new RFICreatePage(page);
    await rfiCreate.fillForm({ ...FORM, remark: remarkText });
    await rfiCreate.clickProceed();

    const checklist = new RFIChecklistPage(page);
    await checklist.fillAllObservations('OK - as per standard', true);
    await checklist.attachPhotosToQuestion(1, 1);
    const imagesBeforeDraft = await checklist.checklistImageCounts();
    console.log(`  before draft: image counts = ${JSON.stringify(imagesBeforeDraft)}`);

    // Draft trigger: in-app nav click away (same proven autosave path as
    // tests/Pulse-Smoke/PS05 / tests/specs/18_rfi_draft_autosave.spec.js).
    await page.locator('a:has-text("My Tasks"), nav >> text=My Tasks').first().click();
    await page.waitForTimeout(3000);
    await resetToMyTasks(page, myTasks);

    await myTasks.pendingWithMeTile.waitFor({ state: 'visible' });
    await myTasks.clickPendingWithMe();
    await expect(page.getByText('In-Draft').first(), 'the draft should show as an In-Draft row').toBeVisible({ timeout: 10000 });

    const rfiList = new RFIListPage(page);
    await rfiList.waitForGrid();
    await rfiList.openDraftRow();
    if (!page.url().includes('/create')) {
      await page.goto(`${process.env.BASE_URL}/my-tasks`);
      await myTasks.waitForLoad();
      await myTasks.clickCreateRFI();
    }
    expect(page.url(), 'should have landed back on the editable draft form').toContain('/create');

    await expect(rfiCreate.remarkInput, 'Remark should survive the draft/resume round trip').toContainText(remarkText, { timeout: 15000 });

    // ---- Resume onto the checklist page and confirm the photo survived ----
    // Polled rather than read once, in case the thumbnail mounts a beat after
    // the page renders (same class of delay BasePage.attachPhotosToQuestion's
    // own comment documents for a freshly-captured photo).
    await rfiCreate.clickProceed();
    const checklist2 = new RFIChecklistPage(page);
    let imagesAfterResume = await checklist2.checklistImageCounts();
    for (let t = 0; t < 10 && (imagesAfterResume[0] || 0) < 1; t += 1) {
      await page.waitForTimeout(1000);
      imagesAfterResume = await checklist2.checklistImageCounts();
    }
    console.log(`  after draft resume (polled): image counts = ${JSON.stringify(imagesAfterResume)}`);
    expect(imagesAfterResume[0], 'the checklist photo attached before drafting should survive the round trip').toBeGreaterThanOrEqual(1);

    await expect(rfiCreate.remarkInput, 'Remark should still read on the checklist page (disabled, but present)').toContainText(remarkText);

    // ---- Complete and submit, with a valid PDMS Link ----
    await checklist2.fillPdmsLink(VALID_PDMS_LINK);
    await checklist2.submitRFI();

    const match = page.url().match(/rfi\/([a-f0-9-]+)\/view/i);
    expect(match, `could not extract an RFI id after submit - landed on ${page.url()}`).toBeTruthy();

    let rfiCode = await checklist2.getVisibleCode();
    const codeDeadline = Date.now() + 20000;
    while (/-DRAFT$/i.test(rfiCode || '') && Date.now() < codeDeadline) {
      await page.waitForTimeout(500);
      rfiCode = await checklist2.getVisibleCode();
    }
    expect(rfiCode, `the submitted RFI never got a real code - still reads "${rfiCode}"`).not.toMatch(/-DRAFT$/i);
    console.log(`  submitted as ${rfiCode}`);

    // ---- CI's own RFI view: both fields visible ----
    const review = new RFIReviewPage(page);
    await review.expandAllChecklist();
    expect(await review.getFieldValue('Remark'), 'CI view: Remark should show the value just entered').toBe(remarkText);
    expect(await review.getFieldValue('PDMS Link'), 'CI view: PDMS Link should show the value just entered').toBe(VALID_PDMS_LINK);

    await context.close();

    // ---- EE and QI review: both fields visible to them too ----
    for (const role of ['EE', 'QI']) {
      const c2 = await browser.newContext({ permissions: ['geolocation', 'camera'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
      const p2 = await c2.newPage();
      await loginAsRole(p2, role);

      const routed = await readRoutedUsers(p2, 'rfi', rfiCode);
      expect(routed, `${role}: ${rfiCode} should be routed to the CI and the picked EE/QI`)
        .toEqual({ CI: envFlowUser('CI').name, EE: envFlowUser('EE').name, QI: envFlowUser('QI').name });

      await openFromPendingWithMe(p2, rfiCode);
      const reviewAsRole = new RFIReviewPage(p2);
      await reviewAsRole.expandAllChecklist();
      expect(await reviewAsRole.getFieldValue('Remark'), `${role} view: Remark should show the CI's value`).toBe(remarkText);
      expect(await reviewAsRole.getFieldValue('PDMS Link'), `${role} view: PDMS Link should show the CI's value`).toBe(VALID_PDMS_LINK);
      await reviewAsRole.approve();
      console.log(`  ${role}: approved ${rfiCode}, Remark + PDMS Link verified`);

      await c2.close();
    }
  });
});
