const { test, expect } = require('@playwright/test');
const { loginAsFlowUser } = require('../utils/helpers');
const { openFromPendingWithMe } = require('../utils/rfi-nav');
const RFICreatePage = require('../pages/RFICreatePage');
const RFIChecklistPage = require('../pages/RFIChecklistPage');
const RFIReviewPage = require('../pages/RFIReviewPage');
const MyTasksPage = require('../pages/MyTasksPage');
const DashboardPage = require('../pages/DashboardPage');

// ===========================================================================
// 76 — CHECKLIST-LEVEL "NOT OK" HISTORY (new feature, app owner 2026-12-01).
//
// A checklist question that was marked "Not Ok" at any past version shows a
// "View all responses (n)" link under its current verdict cards once
// expanded; expanding it lists the older answer(s), photo(s) and verdict(s),
// newest first, tagged "V<n> · Rejected by <role>". A question never marked
// Not Ok shows no such link at all.
//
// CONFIRMED LIVE (app owner): the count can exceed 1 (a question read "View
// all responses (5)"), and rejections can come from EITHER EE or QI. So this
// spec drives TWO checklist-reject/resubmit rounds on the same question,
// alternating QI and EE as the rejecter, and asserts the history list's
// length and newest-first version ordering — not just that a link exists.
//
// Ground: fresh batch-298 DRS users on pulse-test (pulse-qa is not currently
// syncing from DRS), A-06c / BL01 / Piling - MMS. Positive path only: the
// RFI is driven all the way to a final Approved state so nothing is left
// pending.
//
// Run: npx cross-env PULSE_ENV=test playwright test tests/specs/76_rfi_checklist_notok_history.spec.js --workers=1 --project=chromium
// ===========================================================================

test.describe.configure({ mode: 'serial' });

const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;
const CI = { email: 'CICRyzeUser298@adani.com', name: 'CICRyzeUser298' };
const EE = { email: 'EECRsyaUser298@adani.com', name: 'EECRsyaUser298' };
const QI = { email: 'QICRlavUser298@adani.com', name: 'QICRlavUser298' };

const RFI_FORM = {
  workLocation: 'A-06c',
  package: 'Civil',
  workArea: '__first__',
  subPackage: 'Piling (MMS, Inverter, LT Cable Hangers)',
  activity: 'Piling - MMS',
  subActivity: 'Piling - MMS',
  inspectionCheckpoint: 'Pre Pour Inspection - Pile',
  inspectionChecklist: 'Micro Pile Checklist',
};

const QUESTION_TEXT = 'Bench Mark';
const ROUNDS = [
  { rejecter: 'QI', label: 'Quality Inspector' },
  { rejecter: 'EE', label: 'Execution Engineer' },
];

// V1's answer, then one genuinely different string per round — proves the
// history list holds DISTINCT per-version values, not the same string
// redisplayed (app owner correction, 2026-12-01). Index 0 = V1 (creation),
// index i+1 = the answer written on round i's resubmit.
const ANSWERS = ['Spec 76 answer V1 (creation)', 'Spec 76 answer V2 (round 1 resubmit)', 'Spec 76 answer V3 (round 2 resubmit)'];

let rfiId, rfiCode;
// Photo count on question 1 after each version, read back (not assumed) —
// a second, deterministic per-version signal alongside the distinct answer
// text, in the spirit of rfi-flow-turns.js's per-version image rule.
const photoCounts = [];

test('CI creates RFI', async ({ page }) => {
  test.setTimeout(10 * 60 * 1000);
  await loginAsFlowUser(page, CI.email, PASSWORD);
  await new DashboardPage(page).goToMyTasks();
  const tasks = new MyTasksPage(page);
  await tasks.waitForLoad();
  await tasks.clickCreateRFI();
  const form = new RFICreatePage(page);
  await form.fillForm({ ...RFI_FORM, assignees: { EE: EE.name, QI: QI.name } });
  await form.clickProceed();
  const checklist = new RFIChecklistPage(page);
  await checklist.fillAllObservations('OK - as per standard', true);
  await checklist.setObservation(1, ANSWERS[0]);
  await checklist.attachPhotosToQuestion(1, 1);
  photoCounts.push((await checklist.checklistImageCounts())[0]);
  console.log(`  V1 question 1: answer "${ANSWERS[0]}", photo count ${photoCounts[0]}`);
  await checklist.submitRFI();
  rfiId = (page.url().match(/rfi\/([a-f0-9-]+)\/view/i) || [])[1];
  expect(rfiId, `RFI id from URL ${page.url()}`).toBeTruthy();
  rfiCode = await form.getVisibleCode().catch(() => null);
  console.log(`  RFI created: ${rfiCode} / ${rfiId}`);
});

for (const [i, round] of ROUNDS.entries()) {
  const rejecter = round.rejecter === 'QI' ? QI : EE;

  test(`round ${i + 1}: ${round.rejecter} rejects question 1 from the checklist, CI resubmits`, async ({ page }) => {
    test.setTimeout(10 * 60 * 1000);

    // The chain is always CI -> EE -> QI, regardless of who rejects — after
    // CI's (re)submit the record is pending with EE FIRST. So when this
    // round's rejecter is QI, EE must approve (pass it along) before QI has
    // anything to act on; when the rejecter is EE, EE already holds it.
    if (round.rejecter === 'QI') {
      await loginAsFlowUser(page, EE.email, PASSWORD);
      await openFromPendingWithMe(page, rfiCode, `EE approve before QI round ${i + 1}`);
      await new RFIReviewPage(page).approve();
      console.log(`  EE approved, handing off to QI for round ${i + 1}`);
    }

    await loginAsFlowUser(page, rejecter.email, PASSWORD);
    await openFromPendingWithMe(page, rfiCode, `${round.rejecter} checklist reject round ${i + 1}`);
    const review = new RFIReviewPage(page);
    await review.goToChecklistPage();
    await review.expandAllChecklist();
    await review.markChecklistItemNotOk(0, `Automated ${round.label} checklist rejection round ${i + 1} - exploring Not-OK history (76)`);
    await review.submitChecklistRejection();
    console.log(`  ${round.rejecter} rejected from checklist (round ${i + 1})`);

    await loginAsFlowUser(page, CI.email, PASSWORD);
    await openFromPendingWithMe(page, rfiCode, `CI resubmit after round ${i + 1} checklist reject`);
    if (!page.url().includes('/re-submit')) {
      await page.getByRole('button', { name: /resubmit|edit/i }).first().click();
      await page.waitForLoadState('networkidle');
    }
    const form = new RFICreatePage(page);
    expect(await form.isFirstPageLocked(), 'page 1 should be locked after a checklist-page rejection').toBe(true);
    await form.clickProceed();
    const checklist = new RFIChecklistPage(page);
    await checklist.fillAllObservations('OK - as per standard', true);
    await checklist.setObservation(1, ANSWERS[i + 1]);
    await checklist.attachPhotosToQuestion(1, 1);
    photoCounts.push((await checklist.checklistImageCounts())[0]);
    console.log(`  V${i + 2} question 1: answer "${ANSWERS[i + 1]}", photo count ${photoCounts[i + 1]}`);
    await checklist.submitRFI();
    rfiId = (page.url().match(/rfi\/([a-f0-9-]+)\/view/i) || [])[1];
    rfiCode = await form.getVisibleCode().catch(() => rfiCode);
    console.log(`  RFI resubmitted (round ${i + 1}): ${rfiCode} / ${rfiId}`);
  });
}

test('EE and QI approve to completion', async ({ page }) => {
  test.setTimeout(15 * 60 * 1000);
  await loginAsFlowUser(page, EE.email, PASSWORD);
  await openFromPendingWithMe(page, rfiCode, 'EE final approve');
  await new RFIReviewPage(page).approve();
  console.log('  EE approved');

  await loginAsFlowUser(page, QI.email, PASSWORD);
  await openFromPendingWithMe(page, rfiCode, 'QI final approve');
  const review = new RFIReviewPage(page);
  await review.setAllChecklistOk().catch(() => {});
  await review.approve();
  console.log(`  QI approved — RFI ${rfiCode} is now COMPLETED`);
});

test('the Not-OK question accumulates both rounds, newest first; an untouched question has none', async ({ page }) => {
  test.setTimeout(10 * 60 * 1000);
  await loginAsFlowUser(page, CI.email, PASSWORD);
  await page.goto(`${process.env.BASE_URL}/my-tasks/rfi/${rfiId}/view`);
  await page.waitForLoadState('networkidle');

  const review = new RFIReviewPage(page);
  const linkCount = await review.getChecklistHistoryCount(QUESTION_TEXT);
  console.log(`  "View all responses" count for question 1: ${linkCount} (expect ${ROUNDS.length})`);
  expect(linkCount).toBe(ROUNDS.length);

  const historyText = await review.openChecklistHistory(QUESTION_TEXT);
  const entries = review.parseFieldHistoryEntries(historyText);
  console.log(`  parsed ${entries.length} history entrie(s): ${JSON.stringify(entries)}`);
  expect(entries.length, 'the history list should have one entry per reject round').toBe(ROUNDS.length);

  const versions = entries.map((e) => e.version);
  const sortedDesc = [...versions].sort((a, b) => b - a);
  expect(versions, 'history entries should be ordered newest-first by version').toEqual(sortedDesc);

  const rejectors = entries.map((e) => e.rejectedBy);
  expect(rejectors.some((r) => /quality inspector/i.test(r)), 'at least one entry credited to Quality Inspector').toBe(true);
  expect(rejectors.some((r) => /execution engineer/i.test(r)), 'at least one entry credited to Execution Engineer').toBe(true);

  // Both OLD versions' answers must be genuinely distinct and both present —
  // not the same string redisplayed for every version (app owner correction,
  // 2026-12-01). V1's and V2's answers are history (V3 is the current one).
  // NOTE: historyText is the whole page's visible text (openChecklistHistory
  // doesn't scope to just the expanded block), so this only proves the old
  // answers are SOMEWHERE on the page post-expand, not that they're excluded
  // from being the CURRENT answer too — the current (V3) answer is asserted
  // separately below via getAllObservationValues().
  expect(historyText, 'V1 answer should appear in history').toContain(ANSWERS[0]);
  expect(historyText, 'V2 answer should appear in history').toContain(ANSWERS[1]);

  const currentAnswers = await review.getAllObservationValues();
  expect(currentAnswers[0], 'the CURRENT (V3) answer on question 1 should be the latest, distinct value').toContain(ANSWERS[2]);

  console.log(`  per-version photo counts on question 1 (secondary signal): ${JSON.stringify(photoCounts)}`);
  expect(photoCounts.every((c, idx) => idx === 0 || c > photoCounts[idx - 1]), 'photo count on question 1 should increase every version').toBe(true);

  console.log('  Not-OK question history confirmed: 2-entry list, newest-first, mixed EE/QI rejectors, distinct per-version answers');

  // No other question on this checklist was ever marked Not Ok — none of
  // them should offer a history link at all.
  const totalLinks = await page.getByText(/view all responses|hide responses/i).count();
  console.log(`  total "view all responses" links on this checklist: ${totalLinks} (expect exactly 1 — only question 1 was ever Not Ok)`);
  expect(totalLinks).toBe(1);
});
