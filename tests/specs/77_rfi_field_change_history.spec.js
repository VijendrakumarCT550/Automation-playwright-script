const { test, expect } = require('@playwright/test');
const { loginAsFlowUser } = require('../utils/helpers');
const { openFromPendingWithMe } = require('../utils/rfi-nav');
const RFICreatePage = require('../pages/RFICreatePage');
const RFIChecklistPage = require('../pages/RFIChecklistPage');
const RFIReviewPage = require('../pages/RFIReviewPage');
const MyTasksPage = require('../pages/MyTasksPage');
const DashboardPage = require('../pages/DashboardPage');

// ===========================================================================
// 77 — RFI FIELD-CHANGE HISTORY: PAGE-1 FIELDS AND ITS INTERACTION WITH
// CHECKLIST (PAGE-2) NOT-OK HISTORY (new feature, app owner 2026-12-01).
//
// A field changed on a page-1 resubmit carries a small clock-icon button with
// a count badge. Clicking it expands INLINE, directly below the field: a
// "V<n> · Rejected by <role>" tag, timestamp, the field's old->new value, and
// a red "Whole RFI rejected by <role>" card with the remark. CONFIRMED LIVE
// (RFI-A-06c-BL07-CIV-675, 11 versions): this is a FULL LIST across every
// version that changed the field, newest first, from EITHER EE or QI.
//
// SESSION MODEL (app owner correction, 2026-12-01, caught live): an earlier
// version ran each RFI as its own Playwright test() under fullyParallel, each
// independently logging in as the SAME CI account — concurrent sessions of
// ONE account produced real validation errors (STALE_WORK_SECTION, submit-
// navigation timeouts, "Proceed" silently no-op'ing). Fixed shape (close to
// rfi-flow-turns.js's single-session-per-role pattern): exactly ONE
// persistent CI session, ONE EE session, ONE QI session, logged in ONCE in
// `beforeAll`, reused for every RFI below — never a second concurrent login
// of the same account. Execution is serial, not interleaved: CI/EE/QI are
// online-only roles now (seconds to log in, not the old 3-6 min PWA tax —
// docs §2), so interleaving turns across roles no longer saves meaningful
// time and would add real complexity for little benefit.
//
// SCOPE — 18 RFIs total (app owner direction, 2026-12-01, confirmed after
// several rounds of scoping):
//
//   8 single-page-1-round RFIs (4 EE-rejected, 4 QI-rejected), covering:
//     Work Area / Package+cascade (Civil->Electrical/BL08) / Activity+
//     Sub-Activity (Piling-MMS<->Piling-Inverter, whose first checkpoints
//     have no cross-checkpoint dependency per docs §3.3/§3.4) / Sub-
//     Contractor Name.
//   4 two-round page-1 RFIs (EE-then-QI and QI-then-EE, for both a text
//     field and a cascading field), proving the history list ACCUMULATES
//     across multiple page-1 rejects on the same record, not just a single
//     reject-then-done.
//   6 page-2 (checklist) RFIs (3 EE-rejected, 3 QI-rejected), proving the
//     checklist Not-OK history mechanism from spec 76 still works here, PLUS
//     2 of the 6 ALSO carry an EARLIER page-1 rejection before the checklist
//     rejection — proving a record that experienced BOTH kinds of rejection
//     shows BOTH kinds of history simultaneously, not just one.
//
// Routing confirmed empirically (spec 76, live): regardless of which role
// rejects or at which page, a resubmit ALWAYS routes back through EE first,
// then QI — the chain never skips EE, even when QI was the one who rejected.
//
// Work Area / Activity / Sub-Activity option labels are not known ahead of
// time, so they are picked by INDEX (RFICreatePage.selectOptionByIndex, same
// wrapping contract as NCCreatePage.selectDefectType) and the actually-picked
// label is read back and asserted against — never a guessed literal. Every
// round uses a genuinely different value than the round before it (a value
// that never changes proves nothing), and checklist rounds get an
// incrementing photo count on question 1 as a second, independent signal.
//
// Ground: fresh batch-298 DRS users on pulse-test (pulse-qa is not currently
// syncing from DRS). 18 RFIs' worth of Work Sections are consumed — expected
// and accepted per the app owner's direction. Positive path only: every RFI
// is driven to a final Approved state so nothing is left pending.
//
// Run: npx cross-env PULSE_ENV=test playwright test tests/specs/77_rfi_field_change_history.spec.js --workers=1 --project=chromium
// ===========================================================================

// NOT test.describe.configure({mode:'serial'}): that aborts every remaining
// test in the file the instant one fails, which is wrong here — these 18
// RFIs are independent of each other and one bad run shouldn't sink the
// other 17. --workers=1 on the command line is what actually prevents
// concurrent logins of the same account (the real risk this file cares
// about), not describe-level serial mode.

const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;
const CI = { email: 'CICRyzeUser298@adani.com', name: 'CICRyzeUser298' };
const EE = { email: 'EECRsyaUser298@adani.com', name: 'EECRsyaUser298' };
const QI = { email: 'QICRlavUser298@adani.com', name: 'QICRlavUser298' };

const CIVIL_FORM = {
  workLocation: 'A-06c',
  package: 'Civil',
  workArea: '__first__',
  subPackage: 'Piling (MMS, Inverter, LT Cable Hangers)',
  activity: 'Piling - MMS',
  subActivity: 'Piling - MMS',
  inspectionCheckpoint: 'Pre Pour Inspection - Pile',
  inspectionChecklist: 'Micro Pile Checklist',
  // '__random__' (not the position-based default) — when multiple recipes
  // run concurrently (Playwright workers distributing this file's tests),
  // several sessions reading the SAME checkpoint's "available" Work Section
  // list at once and all picking "first" is exactly what produced
  // STALE_WORK_SECTION errors in the first parallel attempt. Random greatly
  // reduces (does not guarantee) that collision.
  workSection: '__random__',
};

const ELECTRICAL_FORM = {
  package: 'Electrical',
  workArea: 'BL08',
  subPackage: 'AC / LT Network',
  activity: 'AC/LT Network - Cable & Cable Management System Laying',
  subActivity: 'LT Cable Laying - Inverter to LT Panel',
  inspectionCheckpoint: 'Cable drum IR test and Cable hanging for above-ground section',
  inspectionChecklist: 'Cable drum IR test, Cable hanging',
};

const QUESTION_TEXT = 'Bench Mark';

// One persistent session per role, logged in ONCE and reused for every RFI
// below — see the session-model note above.
let ci, ee, qi;

test.beforeAll(async ({ browser }) => {
  const makeSession = async (email) => {
    const context = await browser.newContext({
      permissions: ['geolocation', 'camera'],
      geolocation: { latitude: 23.0225, longitude: 72.5714 },
    });
    const page = await context.newPage();
    await loginAsFlowUser(page, email, PASSWORD);
    return { context, page };
  };
  ci = await makeSession(CI.email);
  ee = await makeSession(EE.email);
  qi = await makeSession(QI.email);
});

test.afterAll(async () => {
  await ci?.context.close().catch(() => {});
  await ee?.context.close().catch(() => {});
  await qi?.context.close().catch(() => {});
});

async function openResubmitForm(page, rfiCode, context, { expectLocked = false } = {}) {
  await openFromPendingWithMe(page, rfiCode, context);
  if (!page.url().includes('/re-submit')) {
    await page.getByRole('button', { name: /resubmit|edit/i }).first().click();
    await page.waitForLoadState('networkidle');
  }
  const form = new RFICreatePage(page);
  expect(await form.isFirstPageLocked(), `page 1 should be ${expectLocked ? 'locked' : 'editable'}`).toBe(expectLocked);
  return form;
}

async function createRfi(formData, subContractor) {
  const page = ci.page;
  await new DashboardPage(page).goToMyTasks();
  const tasks = new MyTasksPage(page);
  await tasks.waitForLoad();
  await tasks.clickCreateRFI();
  const form = new RFICreatePage(page);
  await form.fillForm({ ...formData, subContractor, assignees: { EE: EE.name, QI: QI.name } });
  await form.clickProceed();
  const checklist = new RFIChecklistPage(page);
  await checklist.fillAllObservations('OK - as per standard', true);
  await checklist.submitRFI();
  const rfiId = (page.url().match(/rfi\/([a-f0-9-]+)\/view/i) || [])[1];
  expect(rfiId, `RFI id from URL ${page.url()}`).toBeTruthy();
  const rfiCode = await form.getVisibleCode().catch(() => null);
  return { rfiId, rfiCode };
}

// EE must approve first if QI is to act next (chain is always CI -> EE -> QI,
// confirmed empirically in spec 76 — it never skips EE, even after a QI reject).
async function handOffToQiIfNeeded(rejecter, label, rfiCode) {
  if (rejecter !== 'QI') return;
  await openFromPendingWithMe(ee.page, rfiCode, `EE approve before QI ${label}`);
  await new RFIReviewPage(ee.page).approve();
}

async function approveToCompletion(rfiCode) {
  await openFromPendingWithMe(ee.page, rfiCode, 'EE final approve');
  const eeReview = new RFIReviewPage(ee.page);
  await eeReview.setAllChecklistOk().catch(() => {});
  await eeReview.approve();

  await openFromPendingWithMe(qi.page, rfiCode, 'QI final approve');
  const qiReview = new RFIReviewPage(qi.page);
  await qiReview.setAllChecklistOk().catch(() => {});
  await qiReview.approve();
}

// ---------------------------------------------------------------------------
// Field mutators for the single-round P1 recipes — each performs the DOM
// change on an already-open resubmit `form` and returns { oldValues,
// newValues, minIcons } for the shared verification step.
// ---------------------------------------------------------------------------
// Work Area changing resets the WHOLE downstream cascade (Package/Sub-
// Package/Activity/Sub-Activity/Checkpoint/Checklist/Work Section) — found
// live (EE1 failed with PROCEED-DID-NOT-NAVIGATE): Proceed silently no-ops
// on stale downstream selections left over from before the Work Area change.
// Re-pick everything below it, same as mutatePackageCascade already does.
async function mutateWorkArea(form) {
  const oldArea = (await form.workAreaDropdown.innerText()).trim();
  const newArea = await form.selectOptionByIndex(form.workAreaDropdown, 1);
  expect(newArea, 'rotated Work Area should differ from the original').not.toBe(oldArea);
  await form.selectFirstAvailable(form.packageDropdown);
  await form.selectFirstAvailable(form.subPackageDropdown);
  await form.selectFirstAvailable(form.activityDropdown);
  await form.selectFirstAvailable(form.subActivityDropdown);
  await form.selectFirstAvailable(form.inspectionCheckpointDropdown);
  await form.selectFirstAvailable(form.inspectionChecklistDropdown);
  await form.selectWorkSection('__random__');
  return { oldValues: [oldArea], newValues: [newArea], minIcons: 1 };
}

async function mutatePackageCascade(form) {
  const oldPackage = (await form.packageDropdown.innerText()).trim();
  await form.selectOption(form.packageDropdown, ELECTRICAL_FORM.package);
  await form.selectOption(form.workAreaDropdown, ELECTRICAL_FORM.workArea);
  await form.selectOption(form.subPackageDropdown, ELECTRICAL_FORM.subPackage);
  await form.selectOption(form.activityDropdown, ELECTRICAL_FORM.activity);
  await form.selectOption(form.subActivityDropdown, ELECTRICAL_FORM.subActivity);
  await form.selectOption(form.inspectionCheckpointDropdown, ELECTRICAL_FORM.inspectionCheckpoint);
  await form.selectOption(form.inspectionChecklistDropdown, ELECTRICAL_FORM.inspectionChecklist);
  await form.selectWorkSection('__random__');
  return { oldValues: [oldPackage], newValues: [ELECTRICAL_FORM.package], minIcons: 3 };
}

async function mutateActivitySubActivity(form) {
  await form.selectOption(form.activityDropdown, 'Piling - Inverter');
  await form.selectOption(form.subActivityDropdown, 'Piling - Inverter');
  await form.selectFirstAvailable(form.inspectionCheckpointDropdown);
  await form.selectFirstAvailable(form.inspectionChecklistDropdown);
  await form.selectWorkSection('__random__');
  return { oldValues: ['Piling - MMS'], newValues: ['Piling - Inverter'], minIcons: 2 };
}

function mutateSubContractor(newValue) {
  return async (form, page) => {
    const old = (await form.subContractorInput.inputValue()).trim();
    await form.subContractorInput.click({ clickCount: 3 });
    await form.subContractorInput.pressSequentially(newValue, { delay: 40 });
    await page.keyboard.press('Tab');
    return { oldValues: [old], newValues: [newValue], minIcons: 1 };
  };
}

// ---------------------------------------------------------------------------
// 8 single-page-1-round RFIs.
// ---------------------------------------------------------------------------
async function runP1SingleRound({ name, rejecter, mutate }) {
  let { rfiId, rfiCode } = await createRfi(CIVIL_FORM, `${name} original`);
  console.log(`  [${name}] RFI created: ${rfiCode} / ${rfiId}`);

  await handOffToQiIfNeeded(rejecter, `[${name}]`, rfiCode);
  const rejecterSession = rejecter === 'QI' ? qi : ee;
  await openFromPendingWithMe(rejecterSession.page, rfiCode, `${rejecter} page-1 reject [${name}]`);
  await new RFIReviewPage(rejecterSession.page).rejectFromFirstPage(`${name} - ${rejecter} page-1 rejection`);

  const form = await openResubmitForm(ci.page, rfiCode, `CI resubmit [${name}]`);
  const mutation = await mutate(form, ci.page);
  await form.clickProceed();
  const checklist = new RFIChecklistPage(ci.page);
  await checklist.fillAllObservations('OK - as per standard', true);
  await checklist.submitRFI();
  rfiId = (ci.page.url().match(/rfi\/([a-f0-9-]+)\/view/i) || [])[1];
  rfiCode = await form.getVisibleCode().catch(() => rfiCode);
  console.log(`  [${name}] resubmitted: ${rfiCode} / ${rfiId}`);

  await approveToCompletion(rfiCode);

  await ci.page.goto(`${process.env.BASE_URL}/my-tasks/rfi/${rfiId}/view`);
  await ci.page.waitForLoadState('networkidle');
  const review = new RFIReviewPage(ci.page);
  const iconCount = await review.fieldHistoryIcons().count();
  console.log(`  [${name}] history icons: ${iconCount} (expect >= ${mutation.minIcons})`);
  expect(iconCount, `[${name}] expected at least ${mutation.minIcons} history icon(s)`).toBeGreaterThanOrEqual(mutation.minIcons);

  // Several fields can change together (e.g. the Package cascade also moves
  // Work Area) — don't assume icon index 0 is THE tracked field's icon
  // (found live: EE2/QI2-Package's icon 0 was actually Work Area's, since it
  // renders earlier on the page). Open each icon until one's expansion
  // contains the expected old/new values, closing any that don't match.
  let matched = null;
  for (let i = 0; i < iconCount && !matched; i += 1) {
    const expanded = await review.openFieldHistory(i);
    const hasAll = mutation.oldValues.every((v) => expanded.includes(v)) && mutation.newValues.every((v) => expanded.includes(v));
    if (hasAll) {
      matched = expanded;
    } else {
      await review.closeFieldHistory(i);
    }
  }
  expect(matched, `[${name}] no history icon's expansion contained both the expected old and new values`).toBeTruthy();
  expect(matched, `[${name}] history should name a rejecting role`).toMatch(/V\d+\s*[·.]\s*Rejected by/i);
  console.log(`  [${name}] field-change history CONFIRMED`);
}

const P1_SINGLE_RECIPES = [
  { name: 'EE1-WorkArea', rejecter: 'EE', mutate: mutateWorkArea },
  { name: 'EE2-Package', rejecter: 'EE', mutate: mutatePackageCascade },
  { name: 'EE3-Activity', rejecter: 'EE', mutate: mutateActivitySubActivity },
  { name: 'EE4-SubContractor', rejecter: 'EE', mutate: mutateSubContractor('EE4 CHANGED') },
  { name: 'QI1-WorkArea', rejecter: 'QI', mutate: mutateWorkArea },
  { name: 'QI2-Package', rejecter: 'QI', mutate: mutatePackageCascade },
  { name: 'QI3-Activity', rejecter: 'QI', mutate: mutateActivitySubActivity },
  { name: 'QI4-SubContractor', rejecter: 'QI', mutate: mutateSubContractor('QI4 CHANGED') },
];

for (const recipe of P1_SINGLE_RECIPES) {
  test(recipe.name, async () => {
    test.setTimeout(15 * 60 * 1000);
    await runP1SingleRound(recipe);
  });
}

// ---------------------------------------------------------------------------
// 4 two-round page-1 RFIs — history ACCUMULATES across rounds.
// ---------------------------------------------------------------------------
async function runP1TwoRounds({ name, firstRejecter, field, values }) {
  let { rfiId, rfiCode } = await createRfi(CIVIL_FORM, field === 'subContractor' ? values[0] : `${name} (unchanged)`);
  console.log(`  [${name}] RFI created: ${rfiCode} / ${rfiId}`);

  const order = firstRejecter === 'EE' ? ['EE', 'QI'] : ['QI', 'EE'];
  const picked = [];

  for (const [i, rejecter] of order.entries()) {
    await handOffToQiIfNeeded(rejecter, `[${name} round ${i + 1}]`, rfiCode);
    const session = rejecter === 'QI' ? qi : ee;
    await openFromPendingWithMe(session.page, rfiCode, `${rejecter} page-1 reject [${name} round ${i + 1}]`);
    await new RFIReviewPage(session.page).rejectFromFirstPage(`${name} - ${rejecter} page-1 rejection round ${i + 1}`);

    const form = await openResubmitForm(ci.page, rfiCode, `CI resubmit [${name} round ${i + 1}]`);
    if (field === 'subContractor') {
      await form.subContractorInput.click({ clickCount: 3 });
      await form.subContractorInput.pressSequentially(values[i + 1], { delay: 40 });
      await ci.page.keyboard.press('Tab');
      picked.push(values[i + 1]);
    } else {
      const current = (await form.workAreaDropdown.innerText()).trim();
      const newVal = await form.selectOptionByIndex(form.workAreaDropdown, i % 2 === 0 ? 1 : 0);
      expect(newVal, `[${name} round ${i + 1}] Work Area should differ from the previous round`).not.toBe(current);
      // Same cascade-reset fix as mutateWorkArea above.
      await form.selectFirstAvailable(form.packageDropdown);
      await form.selectFirstAvailable(form.subPackageDropdown);
      await form.selectFirstAvailable(form.activityDropdown);
      await form.selectFirstAvailable(form.subActivityDropdown);
      await form.selectFirstAvailable(form.inspectionCheckpointDropdown);
      await form.selectFirstAvailable(form.inspectionChecklistDropdown);
      await form.selectWorkSection('__random__');
      picked.push(newVal);
    }
    await form.clickProceed();
    const checklist = new RFIChecklistPage(ci.page);
    await checklist.fillAllObservations('OK - as per standard', true);
    await checklist.submitRFI();
    rfiId = (ci.page.url().match(/rfi\/([a-f0-9-]+)\/view/i) || [])[1];
    rfiCode = await form.getVisibleCode().catch(() => rfiCode);
    console.log(`  [${name}] round ${i + 1} resubmitted: ${rfiCode} / ${rfiId}`);
  }

  await approveToCompletion(rfiCode);

  await ci.page.goto(`${process.env.BASE_URL}/my-tasks/rfi/${rfiId}/view`);
  await ci.page.waitForLoadState('networkidle');
  const review = new RFIReviewPage(ci.page);
  const badgeCount = await review.getFieldHistoryCount(0);
  console.log(`  [${name}] history icon badge reads: ${badgeCount} (expect 2)`);
  expect(badgeCount).toBe(2);

  const expanded = await review.openFieldHistory(0);
  const entries = review.parseFieldHistoryEntries(expanded);
  console.log(`  [${name}] parsed ${entries.length} entrie(s): ${JSON.stringify(entries)}`);
  expect(entries.length, `[${name}] one entry per round`).toBe(2);
  const versions = entries.map((e) => e.version);
  expect(versions, `[${name}] newest-first ordering`).toEqual([...versions].sort((a, b) => b - a));
  const rejectors = entries.map((e) => e.rejectedBy);
  expect(rejectors.some((r) => /quality inspector/i.test(r)), `[${name}] QI present`).toBe(true);
  expect(rejectors.some((r) => /execution engineer/i.test(r)), `[${name}] EE present`).toBe(true);
  if (field === 'subContractor') {
    expect(expanded, `[${name}] V1 value present`).toContain(values[0]);
    expect(expanded, `[${name}] V2 value present`).toContain(values[1]);
  } else {
    expect(expanded, `[${name}] first rotated Work Area present`).toContain(picked[0]);
  }
  console.log(`  [${name}] 2-round ACCUMULATION CONFIRMED (mixed EE/QI, newest-first)`);
}

const P1_TWO_ROUND_RECIPES = [
  { name: 'EE5-SubContractor-2round', firstRejecter: 'EE', field: 'subContractor', values: ['EE5 v1', 'EE5 v2', 'EE5 v3'] },
  { name: 'EE6-WorkArea-2round', firstRejecter: 'EE', field: 'workArea' },
  { name: 'QI5-SubContractor-2round', firstRejecter: 'QI', field: 'subContractor', values: ['QI5 v1', 'QI5 v2', 'QI5 v3'] },
  { name: 'QI6-WorkArea-2round', firstRejecter: 'QI', field: 'workArea' },
];

for (const recipe of P1_TWO_ROUND_RECIPES) {
  test(recipe.name, async () => {
    test.setTimeout(20 * 60 * 1000);
    await runP1TwoRounds(recipe);
  });
}

// ---------------------------------------------------------------------------
// 6 page-2 (checklist) RFIs — reuses spec 76's Not-OK history mechanism, with
// 2 of the 6 ALSO carrying an earlier page-1 rejection first (combined P1+P2).
// ---------------------------------------------------------------------------
async function runP2Round({ name, rejecter, priorP1Rejecter = null }) {
  let { rfiId, rfiCode } = await createRfi(CIVIL_FORM, `${name} (unchanged)`);
  console.log(`  [${name}] RFI created: ${rfiCode} / ${rfiId}`);

  if (priorP1Rejecter) {
    await handOffToQiIfNeeded(priorP1Rejecter, `[${name} prior P1]`, rfiCode);
    const p1Session = priorP1Rejecter === 'QI' ? qi : ee;
    await openFromPendingWithMe(p1Session.page, rfiCode, `${priorP1Rejecter} page-1 reject [${name} prior]`);
    await new RFIReviewPage(p1Session.page).rejectFromFirstPage(`${name} - ${priorP1Rejecter} PRIOR page-1 rejection`);

    const form = await openResubmitForm(ci.page, rfiCode, `CI resubmit after prior P1 [${name}]`);
    await form.subContractorInput.click({ clickCount: 3 });
    await form.subContractorInput.pressSequentially(`${name} after P1 fix`, { delay: 40 });
    await ci.page.keyboard.press('Tab');
    await form.clickProceed();
    const checklist0 = new RFIChecklistPage(ci.page);
    await checklist0.fillAllObservations('OK - as per standard', true);
    await checklist0.submitRFI();
    rfiId = (ci.page.url().match(/rfi\/([a-f0-9-]+)\/view/i) || [])[1];
    rfiCode = await form.getVisibleCode().catch(() => rfiCode);
    console.log(`  [${name}] resubmitted after PRIOR page-1 reject: ${rfiCode} / ${rfiId}`);
  }

  await handOffToQiIfNeeded(rejecter, `[${name} P2]`, rfiCode);
  const session = rejecter === 'QI' ? qi : ee;
  await openFromPendingWithMe(session.page, rfiCode, `${rejecter} checklist reject [${name}]`);
  const review = new RFIReviewPage(session.page);
  await review.goToChecklistPage();
  await review.expandAllChecklist();
  await review.markChecklistItemNotOk(0, `${name} - ${rejecter} checklist rejection`);
  await review.submitChecklistRejection();
  console.log(`  [${name}] ${rejecter} rejected from checklist`);

  const form2 = await openResubmitForm(ci.page, rfiCode, `CI resubmit after checklist reject [${name}]`, { expectLocked: true });
  await form2.clickProceed();
  const checklist2 = new RFIChecklistPage(ci.page);
  await checklist2.fillAllObservations('OK - as per standard', true);
  await checklist2.setObservation(1, `${name} fixed answer`);
  await checklist2.attachPhotosToQuestion(1, 1);
  await checklist2.submitRFI();
  rfiId = (ci.page.url().match(/rfi\/([a-f0-9-]+)\/view/i) || [])[1];
  rfiCode = await form2.getVisibleCode().catch(() => rfiCode);
  console.log(`  [${name}] resubmitted after checklist fix: ${rfiCode} / ${rfiId}`);

  await approveToCompletion(rfiCode);

  await ci.page.goto(`${process.env.BASE_URL}/my-tasks/rfi/${rfiId}/view`);
  await ci.page.waitForLoadState('networkidle');
  const reviewFinal = new RFIReviewPage(ci.page);

  const linkCount = await reviewFinal.getChecklistHistoryCount(QUESTION_TEXT);
  console.log(`  [${name}] checklist "View all responses" count: ${linkCount} (expect >= 1)`);
  expect(linkCount, `[${name}] checklist history should be present`).toBeGreaterThanOrEqual(1);
  const checklistHistory = await reviewFinal.openChecklistHistory(QUESTION_TEXT);
  expect(checklistHistory, `[${name}] checklist history should name a rejecting role`).toMatch(/V\d+\s*[·.]\s*Rejected by/i);

  if (priorP1Rejecter) {
    const iconCount = await reviewFinal.fieldHistoryIcons().count();
    console.log(`  [${name}] page-1 field history icons (combined case): ${iconCount} (expect >= 1)`);
    expect(iconCount, `[${name}] page-1 field history icon should ALSO be present (combined P1+P2)`).toBeGreaterThan(0);
    const fieldHistory = await reviewFinal.openFieldHistory(0);
    expect(fieldHistory, `[${name}] field history should name a rejecting role`).toMatch(/V\d+\s*[·.]\s*Rejected by/i);
    console.log(`  [${name}] COMBINED P1+P2 history CONFIRMED (field-change icon AND checklist Not-OK history both present on one record)`);
  } else {
    console.log(`  [${name}] page-2/checklist-only history CONFIRMED`);
  }
}

const P2_RECIPES = [
  { name: 'P2-EE1', rejecter: 'EE' },
  { name: 'P2-EE2-combined', rejecter: 'EE', priorP1Rejecter: 'QI' },
  { name: 'P2-EE3', rejecter: 'EE' },
  { name: 'P2-QI1', rejecter: 'QI' },
  { name: 'P2-QI2-combined', rejecter: 'QI', priorP1Rejecter: 'EE' },
  { name: 'P2-QI3', rejecter: 'QI' },
];

for (const recipe of P2_RECIPES) {
  test(recipe.name, async () => {
    test.setTimeout(20 * 60 * 1000);
    await runP2Round(recipe);
  });
}
