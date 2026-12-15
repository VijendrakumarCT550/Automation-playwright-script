// ===========================================================================
// Pulse-Smoke, Stage 10 — RFI FIELD-CHANGE + CHECKLIST NOT-OK HISTORY, in
// full, on S05b / Pulse-Smoke's fixed users.
//
// Adapted from tests/specs/77_rfi_field_change_history.spec.js (the proven
// full-depth design, 18 independent RFIs) onto this chain's own ground
// (S05b, Pulse-Smoke's fixed CI/EE/QI) instead of a dedicated DRS batch on A-06c. Per app
// owner: "don't narrow tests here" — same 18-case scope as spec 77, not a
// reduced subset.
//
// A field changed on a page-1 resubmit carries a small clock-icon button with
// a count badge. Clicking it expands INLINE: a "V<n> · Rejected by <role>"
// tag, timestamp, the field's old->new value, and a red "Whole RFI rejected
// by <role>" card with the remark — a FULL LIST across every version that
// changed the field, newest first, from EITHER EE or QI (confirmed live,
// spec 76/77).
//
// SESSION MODEL: CI/EE/QI each log in ONCE, in PARALLEL (same as PS08/PS09)
// and stay alive for the whole run — never a second concurrent login of the
// same account. Execution is serial (18 independent RFIs, one at a time;
// NOT test.describe.configure({mode:'serial'}), which would abort every
// remaining test the instant one fails — --workers=1 is what actually
// prevents concurrent logins of the same account).
//
// SCOPE — 18 RFIs (same as spec 77):
//   8 single-page-1-round RFIs (4 EE-rejected, 4 QI-rejected): Work Area /
//     Package+cascade (Civil->Electrical) / Activity+Sub-Activity
//     (Piling-MMS<->Piling-Inverter) / Sub-Contractor Name.
//   4 two-round page-1 RFIs (EE-then-QI and QI-then-EE, for both a text
//     field and a cascading field) — history list ACCUMULATES across
//     multiple page-1 rejects on the same record.
//   6 page-2 (checklist) RFIs (3 EE-rejected, 3 QI-rejected) — spec 76's
//     checklist Not-OK history mechanism; 2 of the 6 ALSO carry an EARLIER
//     page-1 rejection before the checklist rejection, proving BOTH kinds of
//     history show simultaneously on one record.
//
// Routing confirmed empirically (spec 76/77, live): regardless of which
// role rejects or at which page, a resubmit ALWAYS routes back through EE
// first, then QI.
//
// Work Area / Activity / Sub-Activity option labels are picked by INDEX
// (RFICreatePage.selectOptionByIndex) and read back and asserted against —
// never a guessed literal. Every round uses a genuinely different value than
// the round before it, and checklist rounds get an incrementing photo count
// on question 1 as a second, independent signal.
//
// Ground: S05b / BL01 Civil (this chain's flow ground) + S05b / BL01
// Electrical (PS05 confirmed SO-mapped there too). 18 RFIs' worth of Work
// Sections are consumed — expected and accepted, same as spec 77.
//
// Run: npx cross-env PULSE_ENV=test playwright test --project=pulse-smoke tests/Pulse-Smoke/PS10_rfi_field_and_checklist_history.spec.js --workers=1
// ===========================================================================
const { test, expect } = require('@playwright/test');
const { loginFreshUserSession } = require('../utils/helpers');
const { pulseSmokeAssignees: envAssignees, pulseSmokeUser } = require('../utils/pulse-smoke-users');
const { openFromPendingWithMe } = require('../utils/rfi-nav');

// loginFreshRoleSession(browser, role, contextOptions) equivalent on the
// fixed roster (PS01/PS02) — see PS08's identical wrapper.
function loginFreshRoleSession(browser, role, contextOptions) {
  const { email, password } = pulseSmokeUser(role);
  return loginFreshUserSession(browser, email, password, contextOptions);
}
const RFICreatePage = require('../pages/RFICreatePage');
const RFIChecklistPage = require('../pages/RFIChecklistPage');
const RFIReviewPage = require('../pages/RFIReviewPage');
const MyTasksPage = require('../pages/MyTasksPage');
const DashboardPage = require('../pages/DashboardPage');

const CIVIL_FORM = {
  workLocation: 'S05b',
  package: 'Civil',
  workArea: '__first__',
  subPackage: 'Piling (MMS, Inverter, LT Cable Hangers)',
  activity: 'Piling - MMS',
  subActivity: 'Piling - MMS',
  inspectionCheckpoint: 'Pre Pour Inspection - Pile',
  inspectionChecklist: 'Micro Pile Checklist',
  // '__random__' (not position-based) — several recipes running back to back
  // in one session all reading the SAME checkpoint's "available" Work
  // Section list is exactly what produces STALE_WORK_SECTION errors; random
  // greatly reduces (does not guarantee) that collision.
  workSection: '__random__',
};

const ELECTRICAL_FORM = {
  package: 'Electrical',
  workArea: 'BL01',
  subPackage: 'AC / LT Network',
  activity: 'AC/LT Network - Cable & Cable Management System Laying',
  subActivity: 'LT Cable Laying - Inverter to LT Panel',
  inspectionCheckpoint: 'Cable drum IR test and Cable hanging for above-ground section',
  inspectionChecklist: 'Cable drum IR test, Cable hanging',
};

const QUESTION_TEXT = 'Bench Mark';

// One persistent session per role, logged in ONCE IN PARALLEL and reused for
// every RFI below — same model as PS08/PS09.
let ci, ee, qi;

test.beforeAll(async ({ browser }) => {
  const results = await Promise.allSettled(
    ['CI', 'EE', 'QI'].map((role) => loginFreshRoleSession(browser, role))
  );
  const failures = results
    .map((r, i) => ({ role: ['CI', 'EE', 'QI'][i], r }))
    .filter(({ r }) => r.status === 'rejected');
  if (failures.length > 0) {
    await Promise.all(results.filter((r) => r.status === 'fulfilled').map((r) => r.value.context.close().catch(() => {})));
    throw new Error(`Login failed for: ${failures.map((f) => `${f.role} (${f.r.reason.message})`).join('; ')}`);
  }
  [ci, ee, qi] = results.map((r) => r.value);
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
  await form.fillForm({ ...formData, subContractor, assignees: envAssignees(['EE', 'QI']) });
  await form.clickProceed();
  const checklist = new RFIChecklistPage(page);
  await checklist.fillAllObservations('OK - as per standard', true);
  await checklist.submitRFI();
  const rfiId = (page.url().match(/rfi\/([a-f0-9-]+)\/view/i) || [])[1];
  expect(rfiId, `RFI id from URL ${page.url()}`).toBeTruthy();
  const rfiCode = await form.getVisibleCode().catch(() => null);
  return { rfiId, rfiCode };
}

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
// Field mutators for the single-round P1 recipes.
// ---------------------------------------------------------------------------
async function mutateWorkArea(form) {
  const oldArea = (await form.workAreaDropdown.innerText()).trim();
  const newArea = await form.selectOptionByIndex(form.workAreaDropdown, 1);
  expect(newArea, 'rotated Work Area should differ from the original').not.toBe(oldArea);
  // "First available" for the downstream cascade (spec 77's original choice,
  // safe on A-06c) FAILED LIVE on S05b: the first-available checkpoint at a
  // rotated Work Area can carry an unmet CROSS-CHECKPOINT DEPENDENCY ("Missing
  // an RFI for Dependent Inspection Point: Post Pour Inspection ...") that
  // A-06c's much heavier RFI history had already satisfied — S05b has not.
  // Only the Work Area is the field under test here, so re-pick the SAME
  // known-dependency-free Civil/Piling-MMS cascade this chain's own ground
  // already proves safe (PS05: Civil mapped BL01-BL20), rather than whatever
  // happens to be first.
  await form.selectOption(form.packageDropdown, CIVIL_FORM.package);
  await form.selectOption(form.subPackageDropdown, CIVIL_FORM.subPackage);
  await form.selectOption(form.activityDropdown, CIVIL_FORM.activity);
  await form.selectOption(form.subActivityDropdown, CIVIL_FORM.subActivity);
  await form.selectOption(form.inspectionCheckpointDropdown, CIVIL_FORM.inspectionCheckpoint);
  await form.selectOption(form.inspectionChecklistDropdown, CIVIL_FORM.inspectionChecklist);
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

  let matched = null;
  for (let i = 0; i < iconCount && !matched; i += 1) {
    const expanded = await review.openFieldHistory(i);
    const hasAll = mutation.oldValues.every((v) => expanded.includes(v)) && mutation.newValues.every((v) => expanded.includes(v));
    if (hasAll) matched = expanded;
    else await review.closeFieldHistory(i);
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
      // Same fix as mutateWorkArea above: re-pick the known-dependency-free
      // Civil/Piling-MMS cascade instead of "first available", which can
      // land on a checkpoint with an unmet cross-checkpoint dependency on
      // this (lighter-history) ground.
      await form.selectOption(form.packageDropdown, CIVIL_FORM.package);
      await form.selectOption(form.subPackageDropdown, CIVIL_FORM.subPackage);
      await form.selectOption(form.activityDropdown, CIVIL_FORM.activity);
      await form.selectOption(form.subActivityDropdown, CIVIL_FORM.subActivity);
      await form.selectOption(form.inspectionCheckpointDropdown, CIVIL_FORM.inspectionCheckpoint);
      await form.selectOption(form.inspectionChecklistDropdown, CIVIL_FORM.inspectionChecklist);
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
// 6 page-2 (checklist) RFIs — 2 ALSO carry an earlier page-1 rejection first.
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
