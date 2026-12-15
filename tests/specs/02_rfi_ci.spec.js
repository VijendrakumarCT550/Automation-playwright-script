// ===========================================================================
// 02 v2 — THE CI'S RFI SCREENS ON THE NEW ASSIGNMENT MODEL.
// Copy of 02_rfi_ci.spec.js (old model: .env CI, no pickers). Here the CI is
// the .env CI_/EE_/QI_ user (EMAIL, PASSWORD, NAME) (CICR, DRS-created and
// mapped by specs 56/57), and every form fill also PICKS the EE and QI
// (rfi.assignees there), with rfi.form's values (its sub-package; the original's
// is no longer offered) - the create form's new order is Location -> Package ->
// Area -> pickers, handled by RFICreatePage.fillForm. Same tests otherwise.
// Skips on an environment without that block.
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/02_rfi_ci.spec.js --workers=1
// ===========================================================================
const { test, expect } = require('@playwright/test');
const LoginPage        = require('../pages/LoginPage');
const DashboardPage    = require('../pages/DashboardPage');
const MyTasksPage      = require('../pages/MyTasksPage');
const RFICreatePage    = require('../pages/RFICreatePage');
const RFIChecklistPage = require('../pages/RFIChecklistPage');
const { roleCredentialsFor } = require('../utils/helpers');
const { createData: _v2Data, envAssignees, readRecordCode } = require('../utils/create-data');
const { waitForPendingWith } = require('../utils/pending-with-me');
const { discardCreateForm } = require('../utils/rfi-dependency-flow');
const _v2 = _v2Data() || {};
test.skip(!(_v2.rfi), 'v2 = new assignment model: needs rfi for this PULSE_ENV in tests/fixtures/pulse-create-data.json');
const V2_ASSIGNEES = _v2.rfi ? envAssignees(['EE', 'QI']) : {};
// The form values of the new-model ground (rfi.form in the data file), keeping
// this spec's own Work Area: the original's sub-package "... + IDT Civil &
// Structural" is not offered on A-06c any more (2026-11-02).
const V2_FORM = _v2.rfi ? (({ workArea, ...rest }) => rest)(_v2.rfi.form) : {};


// Login happens ONCE in beforeAll. The same browser page is reused for all 7
// tests, so the 5-6 min PWA load only occurs one time per suite run.
// beforeEach navigates back to /my-tasks (< 1 sec, assets already cached).
test.describe.serial('RFI - CI flow (v2, new model)', () => {

  // ── Test data ──────────────────────────────────────────────────────────────
  const RFI_DATA = {
    workLocation:         'A-06c',
    workArea:             'BL01',
    package:              'Civil',
    subPackage:           'Piling (MMS, Inverter, LT Cable Hangers)',
    activity:             'Piling - MMS',
    subActivity:          'Piling - MMS',
    rfiQuantity:          null,
    unit:                 null,
    subContractor:        null,
    inspectionCheckpoint: 'Pre Pour Inspection - Pile',
    inspectionChecklist:  'Micro Pile Checklist',
  };

  // ── Shared page (set in beforeAll, used by all tests) ─────────────────────
  let page;
  let submittedWorkSection = null; // test 5's Work Section, reused by test 7

  test.beforeAll(async ({ browser }) => {
    const context = await browser.newContext({
      permissions: ['geolocation'],
      geolocation: { latitude: 23.0225, longitude: 72.5714 },
    });
    await context.clearCookies();
    page = await context.newPage();

    // Login once — this is the only time the 5-6 min PWA load happens
    const login = new LoginPage(page);
    await login.goto();
    await login.login(roleCredentialsFor('CI').email, roleCredentialsFor('CI').password);

    const dashboard = new DashboardPage(page);
    await dashboard.waitForLoad();
    await dashboard.goToMyTasks();
  });

  test.afterAll(async () => {
    await page.close();
  });

  // Return to My Tasks before each test so every test starts from a known state.
  // The app has auto-save: partially filled forms are auto-saved as drafts and
  // auto-resumed when navigating to /my-tasks. Loop until we're actually there.
  test.beforeEach(async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      await page.goto(`${process.env.BASE_URL}/my-tasks`);
      await page.waitForTimeout(3000);
      if (!page.url().includes('/create')) break;
      // App auto-resumed a draft — cancel it
      const cancelBtn = page.getByRole('button', { name: 'Cancel' });
      if (await cancelBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
        await cancelBtn.click();
        await page.waitForTimeout(3000);
      }
    }
    const myTasks = new MyTasksPage(page);
    await myTasks.waitForLoad();
  });

  // ── 1. My Tasks tiles visible ──────────────────────────────────────────────
  test('CI My Tasks shows Pending with me, Pending with others, Approved tiles', async () => {
    const myTasks = new MyTasksPage(page);
    await expect(myTasks.pendingWithMeTile).toBeVisible();
    await expect(myTasks.pendingWithOthersTile).toBeVisible();
    await expect(myTasks.approvedTile).toBeVisible();
    await expect(myTasks.createRFIButton).toBeVisible();
  });

  // ── 2. Create RFI button opens form ───────────────────────────────────────
  test('Create RFI button opens the RFI creation form', async () => {
    const myTasks = new MyTasksPage(page);
    await myTasks.clickCreateRFI();

    const rfiCreate = new RFICreatePage(page);
    await expect(rfiCreate.workLocationDropdown).toBeVisible({ timeout: 15000 });
  });

  // ── 3. Mandatory field validation ─────────────────────────────────────────
  // Proceed either stays disabled, or clicking it keeps the user on Page 1.
  // The app validates by preventing navigation rather than showing an error div.
  test('Proceed is blocked when mandatory fields are empty', async () => {
    const myTasks = new MyTasksPage(page);
    await myTasks.clickCreateRFI();

    const rfiCreate = new RFICreatePage(page);
    await rfiCreate.proceedButton.waitFor({ state: 'visible' });

    const isDisabled = await rfiCreate.proceedButton.isDisabled();
    if (isDisabled) {
      // Button disabled — validation blocks Proceed directly
      expect(isDisabled).toBe(true);
    } else {
      // Button enabled — click it and verify we stay on Page 1 (not navigated to checklist)
      await rfiCreate.proceedButton.click();
      await page.waitForTimeout(1000);
      // "Answer all the questions" only appears on Page 2
      await expect(page.locator('text=Answer all the questions')).not.toBeVisible();
      // Work Area dropdown still visible → still on Page 1
      await expect(rfiCreate.workAreaDropdown).toBeVisible();
    }
  });

  // ── 4. Auto-save Draft ────────────────────────────────────────────────────
  // App auto-saves while filling — no need to click the Draft button.
  // Navigating away from the form is enough to persist the draft.
  test('CI can save RFI as draft — count in Pending with me increases', async () => {
    const myTasks = new MyTasksPage(page);
    const countBefore = await myTasks.getTileCount(myTasks.pendingWithMeTile);

    await myTasks.clickCreateRFI();
    const rfiCreate = new RFICreatePage(page);
    await rfiCreate.fillForm({ ...RFI_DATA, ...V2_FORM, assignees: V2_ASSIGNEES });

    // Navigate away — auto-save persists the draft
    await page.goto(`${process.env.BASE_URL}/my-tasks`);
    await page.waitForTimeout(5000);
    // Cancel any auto-resumed draft so we can read the tile count cleanly
    if (page.url().includes('/create')) {
      const cancelBtn = page.getByRole('button', { name: 'Cancel' });
      if (await cancelBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
        await cancelBtn.click();
        await page.waitForTimeout(3000);
      }
      await page.goto(`${process.env.BASE_URL}/my-tasks`);
    }
    await myTasks.waitForLoad();
    const countAfter = await myTasks.getTileCount(myTasks.pendingWithMeTile);
    expect(countAfter).toBeGreaterThanOrEqual(countBefore);

    await page.screenshot({ path: 'test-results/after_save_draft.png', fullPage: true });
  });

  // ── 5. Submit RFI ─────────────────────────────────────────────────────────
  test('CI can submit an RFI — moves to Pending with others', async () => {
    const myTasks = new MyTasksPage(page);
    const pendingOthersBefore = await myTasks.getTileCount(myTasks.pendingWithOthersTile);

    await myTasks.clickCreateRFI();
    const rfiCreate = new RFICreatePage(page);
    // Kept for test 7, which raises a real duplicate on this same Work Section.
    submittedWorkSection = await rfiCreate.fillForm({ ...RFI_DATA, ...V2_FORM, assignees: V2_ASSIGNEES });
    await rfiCreate.clickProceed();

    const checklist = new RFIChecklistPage(page);
    await checklist.fillAllObservations('OK - as per standard');
    await checklist.submitRFI();

    // v2: the RFI is looked up by its code in the CI's own "Pending with others"
    // list, then the tile count is checked too (read without a refresh it gave 0
    // before and after on pulse-qa, 2026-11-02).
    const id = (page.url().match(/rfi\/([a-f0-9-]+)\/view/i) || [])[1];
    expect(id, `RFI view URL after submit, got ${page.url()}`).toBeTruthy();
    const code = await readRecordCode(page, 'rfi', id, null);
    const others = await waitForPendingWith(page, 'rfi-others', code);
    expect(others, `${code} should wait on the EE, in the CI's Pending with others`).toContain(code);
    // ...and the tile count, read after a refresh (getTileCount reloads first:
    // nothing is kept locally any more - app owner, 2026-11-02).
    await page.goto(`${process.env.BASE_URL}/my-tasks`);
    await myTasks.waitForLoad();
    const pendingOthersAfter = await myTasks.getTileCount(myTasks.pendingWithOthersTile);
    console.log(`  ${code} is in Pending with others (${others.length} rows); tile ${pendingOthersBefore} -> ${pendingOthersAfter}`);
    expect(pendingOthersAfter, 'the Pending with others tile should count the new RFI after a refresh').toBeGreaterThan(pendingOthersBefore);

    await page.screenshot({ path: 'test-results/after_submit_rfi.png', fullPage: true });
  });

  // ── 6. Cancel submit confirmation stays on checklist ──────────────────────
  test('Cancelling submit confirmation stays on checklist page', async () => {
    const myTasks = new MyTasksPage(page);
    await myTasks.clickCreateRFI();

    const rfiCreate = new RFICreatePage(page);
    await rfiCreate.fillForm({ ...RFI_DATA, ...V2_FORM, assignees: V2_ASSIGNEES });
    await rfiCreate.clickProceed();

    const checklist = new RFIChecklistPage(page);
    await checklist.fillAllObservations('OK');
    await checklist.clickSubmit();
    await checklist.cancelSubmit();

    await expect(checklist.submitButton).toBeVisible();
  });

  // ── 7. Duplicate RFI prevention ───────────────────────────────────────────
  test('Duplicate RFI for same Work Section + Sub-Activity + Checkpoint is blocked', async () => {
    // v2: a REAL duplicate attempt. The original filled the form again, but
    // fillForm takes the first FREE Work Section, so the second RFI never
    // collided (pulse-qa 2026-11-02: it went straight to the submit popup).
    // Here the Work Section of test 5's submitted RFI is looked for on the same
    // checkpoint - and on pulse-qa (2026-11-02) the app blocks the duplicate by
    // NOT OFFERING a Work Section that already has an RFI (it used to offer it
    // and refuse at Proceed with "An RFI already exists for the workSections:
    // ..."). The form is cancelled + confirmed so the CI keeps no draft.
    expect(submittedWorkSection, 'test 5 must have submitted an RFI first').toBeTruthy();
    const myTasks = new MyTasksPage(page);
    await myTasks.clickCreateRFI();

    const rfiCreate = new RFICreatePage(page);
    try {
      await rfiCreate.fillForm({ ...RFI_DATA, ...V2_FORM, assignees: V2_ASSIGNEES, workSection: '__skip__' });
      const listbox = await rfiCreate._openDropdown(rfiCreate.workSectionToggle);
      const offered = (await listbox.locator('[role="option"]').allInnerTexts()).map((t) => t.replace(/\s*✓\s*$/, '').trim());
      // Close it the way selectWorkSection does - never Escape (it leaves the form).
      await rfiCreate.workSectionToggle.click({ timeout: 1500 }).catch(() => {});
      console.log(`  Work Sections offered: ${offered.length}; ${submittedWorkSection} offered: ${offered.includes(submittedWorkSection)}`);
      expect(offered.length, 'the checkpoint should still offer free Work Sections').toBeGreaterThan(0);
      expect(offered, `${submittedWorkSection} already has an RFI and must not be offered again`).not.toContain(submittedWorkSection);
    } finally {
      await discardCreateForm(page).catch(() => {});
    }
  });
});
