const fs = require('fs');
const path = require('path');
const { expect } = require('@playwright/test');
const { openFromPendingWithMe } = require('./rfi-nav');
const { loginAsRole } = require('./helpers');
const { pulseSmokeAssignees: envAssignees } = require('./pulse-smoke-users');
const DashboardPage    = require('../pages/DashboardPage');
const MyTasksPage      = require('../pages/MyTasksPage');
const RFICreatePage    = require('../pages/RFICreatePage');
const RFIChecklistPage = require('../pages/RFIChecklistPage');
const RFIReviewPage    = require('../pages/RFIReviewPage');

// THE 9-TC RFI TURN DRIVER, FOR PULSE-SMOKE (app owner, 2026-12-09).
//
// Mirrors tests/utils/rfi-flow-turns.js's engine (same reject/resubmit/
// approve sequencing, same per-version checklist image/answer rules) one
// function per actor, each doing every step currently owed by that actor —
// but takes its TRACKER as a parameter instead of a module-level import, the
// same reason tests/utils/smoke-rfi-turns.js exists as its own file:
// rfi-flow-turns.js requires ./tracker-utils at module scope, which is bound
// to the SHARED fixtures/rfi-tracker.json used by specs 08/09/10/15/21/23/24.
// Pulse-Smoke must never read or write that file, or a run here could
// corrupt/misread an in-progress regression run elsewhere and vice versa.
//
// Ground is S05b/BL01/Civil (this chain's own flow ground, same cascade as
// PS03/PS05/PS06 already proved is mapped and WAM'd there) with .env
// CI/EE/QI, ALWAYS with assignees set (unlike rfi-flow-turns.js's
// rfiDataForThisEnv(), which gates assignees on createData().rfi — pulse-test
// has no 'rfi' entry in pulse-create-data.json, so that gate would silently
// omit them here).
const RFI_DATA = {
  workLocation:         'S05b',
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

function rfiData() {
  return { ...RFI_DATA, assignees: envAssignees(['EE', 'QI']) };
}

const FAILURE_EVIDENCE_DIR = path.join('test-results', 'pulse-smoke-rfi-failures');

async function captureFailureEvidence(page, tcId, stage) {
  try {
    fs.mkdirSync(FAILURE_EVIDENCE_DIR, { recursive: true });
    const safeStage = String(stage).replace(/[^a-z0-9]+/gi, '-');
    const base = `${tcId}-${safeStage}-${Date.now()}`;
    const screenshotAbs = path.join(FAILURE_EVIDENCE_DIR, `${base}.png`);
    await page.screenshot({ path: screenshotAbs, fullPage: true });
    const htmlAbs = path.join(FAILURE_EVIDENCE_DIR, `${base}.html`);
    fs.writeFileSync(htmlAbs, await page.content());
    return { screenshotPath: screenshotAbs, htmlPath: htmlAbs, url: page.url() };
  } catch {
    return null;
  }
}

// Same transient-hiccup-right-after-login absorber as rfi-flow-turns.js.
async function withRetry(action) {
  try {
    return await action();
  } catch (err) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    return await action();
  }
}

async function withLoginRetryOnStaleWorkSection(page, role, action) {
  try {
    return await action();
  } catch (err) {
    if (!err.staleWorkSection) throw err;
    await loginAsRole(page, role);
    return await action();
  }
}

// ---------------------------------------------------------------------------
// IMAGES / ANSWERS PER CHECKLIST QUESTION, BY VERSION — identical rule to
// rfi-flow-turns.js (see its own header comment for the full rationale):
//   V1 (create): 1 image on question q(0) = TC number;
//   each resubmit r: r+1 images on the NEXT question; from V3 on, the CI also
//   clears all images from the question two back;
//   answers: V1 answers every question "OK - as per standard i"; each
//   resubmit changes only the round's image question plus the one half the
//   checklist further on.
// ---------------------------------------------------------------------------
function tcNumber(tcId) {
  const m = String(tcId || '').match(/(\d+)\s*$/);
  return m ? Number(m[1]) : null;
}

function resubmitsDone(tc) {
  return tc.steps.slice(0, tc.currentStepIndex).filter((s) => s.action === 'resubmit').length;
}

function questionFor(n, k, total) {
  return ((n - 1 + k) % total) + 1;
}

function expectedImages(n, k, total) {
  const counts = new Array(total).fill(0);
  counts[questionFor(n, k, total) - 1] = k + 1;
  if (k >= 1) counts[questionFor(n, k - 1, total) - 1] = k;
  return counts;
}

function checklistMismatches(expected, actual) {
  const out = [];
  for (let i = 0; i < Math.max(expected.length, actual.length); i += 1) {
    if (expected[i] !== actual[i]) out.push({ q: i + 1, expected: expected[i] ?? null, actual: actual[i] ?? null });
  }
  return out;
}

function assertChecklist(tracker, scenario, expected, actual, { tcId, who, version, what }) {
  const mismatches = checklistMismatches(expected, actual);
  if (!mismatches.length) return;
  const shown = mismatches.slice(0, 5).map((m) => `Q${m.q}: expected ${JSON.stringify(m.expected)}, got ${JSON.stringify(m.actual)}`).join('; ');
  const err = new Error(`${scenario}: ${tcId} ${who} V${version} ${what} - ${mismatches.length} question(s) wrong: ${shown}${mismatches.length > 5 ? ' ...' : ''}`);
  err.negativeScenario = scenario;
  err.checkDetail = { who, version, what, mismatches };
  throw err;
}

function describeCounts(counts) {
  return counts.map((c, i) => (c ? `Q${i + 1}:${c}` : null)).filter(Boolean).join(' ') || 'no images';
}

async function placeRoundImages(tracker, checklist, tcId, n, k) {
  const total = (await checklist.checklistImageCounts()).length;
  expect(total, `${tcId}: the checklist needs at least 3 questions with "Use Camera" boxes`).toBeGreaterThanOrEqual(3);
  if (k >= 2) {
    const old = questionFor(n, k - 2, total);
    const before = await checklist.checklistImageCounts();
    await checklist.removePhotosFromQuestion(old);
    const want = [...before]; want[old - 1] = 0;
    assertChecklist(tracker, 'CHECKLIST_IMAGE_MISMATCH', want, await checklist.checklistImageCounts(), { tcId, who: 'CI', version: k + 1, what: `photos after clearing V${k - 1}'s from Q${old}` });
  }
  const q = questionFor(n, k, total);
  const beforeAttach = await checklist.checklistImageCounts();
  await checklist.attachPhotosToQuestion(q, k + 1);
  const wantAttach = [...beforeAttach]; wantAttach[q - 1] = k + 1;
  assertChecklist(tracker, 'CHECKLIST_IMAGE_MISMATCH', wantAttach, await checklist.checklistImageCounts(), { tcId, who: 'CI', version: k + 1, what: `photos after attaching ${k + 1} on Q${q}` });
  const now = await checklist.checklistImageCounts();
  assertChecklist(tracker, 'CHECKLIST_IMAGE_MISMATCH', expectedImages(n, k, total), now, { tcId, who: 'CI', version: k + 1, what: 'photos per question on the form' });
  tracker.recordCheck(tracker.load(), tcId, { who: 'CI', version: k + 1, check: 'images on the form', result: describeCounts(now) });
  console.log(`  ${tcId} V${k + 1}: ${describeCounts(now)} of ${total} questions${k >= 2 ? ` (cleared Q${questionFor(n, k - 2, total)})` : ''}`);
}

async function assertRoundImages(tracker, review, tcId, tc, who) {
  const n = tcNumber(tcId);
  if (!n) return;
  const k = resubmitsDone(tc);
  await review.goToChecklistPage().catch(() => {});
  await review.expandAllChecklist().catch(() => {});
  const total = k === 0 ? 1 : (2 * k) + 1;
  let counts = await review.checklistImageCounts();
  for (let t = 0; t < 10 && counts.reduce((a, b) => a + b, 0) < total; t += 1) {
    await review.page.waitForTimeout(1000);
    counts = await review.checklistImageCounts();
  }
  const expected = expectedImages(n, k, counts.length);
  assertChecklist(tracker, 'CHECKLIST_IMAGE_MISMATCH', expected, counts, { tcId, who, version: k + 1, what: 'photos per question' });
  tracker.recordCheck(tracker.load(), tcId, { who, version: k + 1, check: 'images per question', result: describeCounts(counts) });
}

function changedQuestions(n, r, total) {
  const q = questionFor(n, r, total);
  return [...new Set([q, ((q - 1 + Math.floor(total / 2)) % total) + 1])];
}

function expectedAnswers(n, k, total) {
  const answers = Array.from({ length: total }, (_, i) => `OK - as per standard ${i + 1}`);
  for (let r = 1; r <= k; r += 1) {
    for (const q of changedQuestions(n, r, total)) answers[q - 1] = `Updated in V${r + 1} - TC-${String(n).padStart(2, '0')} - Q${q}`;
  }
  return answers;
}

function describeChanged(answers) {
  return answers.map((a, i) => (a.startsWith('Updated') ? `Q${i + 1}` : null)).filter(Boolean).join(' ') || 'none changed';
}

async function placeRoundAnswers(tracker, checklist, tcId, n, k) {
  const before = await checklist.readObservationInputs();
  const total = before.length;
  assertChecklist(tracker, 'RESUBMIT_LOST_PREVIOUS_ANSWERS', expectedAnswers(n, k - 1, total), before, { tcId, who: 'CI', version: k + 1, what: `resubmit form vs V${k}'s answers` });
  const expected = expectedAnswers(n, k, total);
  for (const q of changedQuestions(n, k, total)) await checklist.setObservation(q, expected[q - 1]);
  assertChecklist(tracker, 'CHECKLIST_ANSWER_MISMATCH', expected, await checklist.readObservationInputs(), { tcId, who: 'CI', version: k + 1, what: 'answers on the form' });
  tracker.recordCheck(tracker.load(), tcId, { who: 'CI', version: k + 1, check: 'answers on the form', result: `${total}/${total} as expected; kept V${k}'s, changed ${changedQuestions(n, k, total).map((q) => `Q${q}`).join(' ')}` });
  console.log(`  ${tcId} V${k + 1}: answers changed this round: ${changedQuestions(n, k, total).map((q) => `Q${q}`).join(' ')} (all changed so far: ${describeChanged(expected)})`);
}

async function assertRoundAnswers(tracker, review, tcId, tc, who) {
  const n = tcNumber(tcId);
  if (!n) return;
  const k = resubmitsDone(tc);
  await review.goToChecklistPage().catch(() => {});
  await review.expandAllChecklist().catch(() => {});
  const shown = await review.getAllObservationValues();
  const expected = expectedAnswers(n, k, shown.length);
  if (!shown.length) assertChecklist(tracker, 'CHECKLIST_ANSWER_MISMATCH', expected.length ? expected : ['(answers)'], [], { tcId, who, version: k + 1, what: 'answers per question (none shown)' });
  assertChecklist(tracker, 'CHECKLIST_ANSWER_MISMATCH', expected, shown, { tcId, who, version: k + 1, what: 'answers per question' });
  tracker.recordCheck(tracker.load(), tcId, { who, version: k + 1, check: 'answers per question', result: `${shown.length}/${shown.length} as expected; changed so far: ${describeChanged(expected)}` });
}

async function createNewRfi(tracker, page, tcId = null) {
  for (let attempt = 0; attempt < 5; attempt++) {
    await page.goto(`${process.env.BASE_URL}/my-tasks`);
    await page.waitForTimeout(300);
    if (!page.url().includes('/create')) break;
    const cancelBtn = page.getByRole('button', { name: 'Cancel' });
    if (await cancelBtn.isVisible({ timeout: 500 }).catch(() => false)) {
      await cancelBtn.click();
      await page.waitForTimeout(300);
    }
  }

  const myTasks = new MyTasksPage(page);
  await myTasks.waitForLoad();
  await myTasks.clickCreateRFI();

  const rfiCreate = new RFICreatePage(page);
  await rfiCreate.fillForm(rfiData());
  await rfiCreate.clickProceed();

  const checklist = new RFIChecklistPage(page);
  await checklist.fillAllObservations('OK - as per standard', true);
  if (tcNumber(tcId)) await placeRoundImages(tracker, checklist, tcId, tcNumber(tcId), 0);
  await checklist.submitRFI();

  const match = page.url().match(/rfi\/([a-f0-9-]+)\/view/i);
  if (!match) throw new Error(`Could not extract RFI id from URL: ${page.url()}`);
  return match[1];
}

async function resubmitRfi(tracker, page, rfiCode, lastRejectPage, context, images = null) {
  await openFromPendingWithMe(page, rfiCode, context);

  if (!page.url().includes('/re-submit')) {
    const resubmitButton = page.getByRole('button', { name: /resubmit|edit/i }).first();
    await resubmitButton.waitFor({ state: 'visible', timeout: 15000 });
    await resubmitButton.click();
    await page.waitForLoadState('networkidle');
  }

  const rfiCreate = new RFICreatePage(page);
  const locked = await rfiCreate.isFirstPageLocked();
  if (lastRejectPage === 'P1') {
    expect(locked, 'Page 1 should be editable after a Page-1 rejection').toBe(false);
  } else {
    expect(locked, 'Page 1 should be locked after a checklist-page rejection').toBe(true);
  }

  await rfiCreate.clickProceed();

  const checklist = new RFIChecklistPage(page);
  if (images) await placeRoundAnswers(tracker, checklist, images.tcId, images.n, images.k);
  else await checklist.fillAllObservations('OK - as per standard', true);
  if (images) await placeRoundImages(tracker, checklist, images.tcId, images.n, images.k);
  await checklist.submitRFI();

  const match = page.url().match(/rfi\/([a-f0-9-]+)\/view/i);
  if (!match) throw new Error(`Could not extract new RFI id after resubmit from URL: ${page.url()}`);
  return { newRfiId: match[1] };
}

async function backfillRfiCodes(tracker, page, pending) {
  for (const { tcId, rfiId, isResubmit } of pending) {
    try {
      const dashboard = new DashboardPage(page);
      await dashboard.goToDashboard();
      await dashboard.waitForContentOnly();
      await page.goto(`${process.env.BASE_URL}/my-tasks/rfi/${rfiId}/view`);
      await page.waitForLoadState('networkidle');
      const checklist = new RFIChecklistPage(page);
      const code = await checklist.getVisibleCode().catch(() => null);
      const version = isResubmit ? await checklist.getVersionBadge().catch(() => null) : null;
      tracker.setCode(tracker.load(), tcId, code, version);
    } catch {
      // Best-effort — see rfi-flow-turns.js's identical comment.
    }
  }
}

function describeStep(actor, step) {
  if (step.action === 'reject') return `${actor} reject${step.page ? ` ${step.page}` : ''}`;
  return `${actor} ${step.action}`;
}

async function failureContext(actor, step, err, page, tcId) {
  const evidence = await captureFailureEvidence(page, tcId, describeStep(actor, step));
  return { stage: describeStep(actor, step), scenario: err.negativeScenario || null, detail: err.checkDetail || null, ...evidence };
}

async function runCITurn(tracker, page) {
  const current = tracker.load();
  const myTurns = tracker.getPendingStepsForActor(current, 'CI');
  const pendingCodeBackfill = [];

  for (const { tcId, tc, step } of myTurns) {
    try {
      await withRetry(async () => {
        if (!tc.rfiId) {
          const rfiId = await withLoginRetryOnStaleWorkSection(page, 'CI', () => createNewRfi(tracker, page, tcId));
          tracker.setId(tracker.load(), tcId, rfiId);
          pendingCodeBackfill.push({ tcId, rfiId, isResubmit: false });
          return;
        }

        if (step.action === 'resubmit') {
          const lastReject = tracker.getLastRejectStep(tc);
          const context = `CI resubmit after ${lastReject?.actor ?? '?'} ${lastReject?.page ?? '?'} reject`;
          const { newRfiId } = await withLoginRetryOnStaleWorkSection(
            page, 'CI', () => resubmitRfi(tracker, page, tc.rfiCode, lastReject?.page ?? null, context,
              tcNumber(tcId) ? { tcId, n: tcNumber(tcId), k: resubmitsDone(tc) + 1 } : null)
          );
          tracker.advanceStep(tracker.load(), tcId, { newId: newRfiId, newCode: null });
          pendingCodeBackfill.push({ tcId, rfiId: newRfiId, isResubmit: true });
        }
      });
    } catch (err) {
      tracker.markFailed(tracker.load(), tcId, err.message, await failureContext('CI', step, err, page, tcId));
    }
  }

  await backfillRfiCodes(tracker, page, pendingCodeBackfill);
}

async function runEETurn(tracker, page) {
  const current = tracker.load();
  const myTurns = tracker.getPendingStepsForActor(current, 'EE');

  for (const { tcId, tc, step } of myTurns) {
    try {
      await withRetry(async () => {
        await openFromPendingWithMe(page, tc.rfiCode, `EE review (${describeStep('EE', step)})`);
        const review = new RFIReviewPage(page);
        await review.expandAllChecklist();
        await assertRoundImages(tracker, review, tcId, tc, 'EE');
        await assertRoundAnswers(tracker, review, tcId, tc, 'EE');

        if (step.action === 'approve') {
          await review.approve();
          tracker.advanceStep(tracker.load(), tcId);
        }
        if (step.action === 'reject') {
          if (step.page === 'P1') {
            // MOBILE: assertRoundImages/assertRoundAnswers above already
            // hopped onto the checklist page via goToChecklistPage() (a
            // no-op on desktop, which shows both panes already - but a real
            // Proceed click on mobile). rejectFromFirstPage needs Page 1's
            // own "Reject RFI" button, which a mobile checklist-page view
            // does not show the same way - confirmed live, 2026-12-09.
            // Re-opening lands back on the fresh Page-1 view on every
            // viewport, independent of whatever hop the assertions did.
            await openFromPendingWithMe(page, tc.rfiCode, `EE reject P1 (re-open for Page 1) [${tcId}]`);
            await review.rejectFromFirstPage('Automated EE rejection - P1');
          } else {
            await review.rejectFromChecklistPage('Automated EE rejection - checklist');
          }
          tracker.advanceStep(tracker.load(), tcId);
        }
      });
    } catch (err) {
      tracker.markFailed(tracker.load(), tcId, err.message, await failureContext('EE', step, err, page, tcId));
    }
  }
}

async function runQITurn(tracker, page) {
  const current = tracker.load();
  const myTurns = tracker.getPendingStepsForActor(current, 'QI');

  for (const { tcId, tc, step } of myTurns) {
    try {
      await withRetry(async () => {
        await openFromPendingWithMe(page, tc.rfiCode, `QI review (${describeStep('QI', step)})`);
        const review = new RFIReviewPage(page);
        await review.expandAllChecklist();
        await assertRoundImages(tracker, review, tcId, tc, 'QI');
        await assertRoundAnswers(tracker, review, tcId, tc, 'QI');

        if (step.action === 'approve') {
          await review.approve();
          const newVersion = await review.getVersionBadge();
          tracker.advanceStep(tracker.load(), tcId, { newVersion });
        }
        if (step.action === 'reject') {
          if (step.page === 'P1') {
            // Same mobile fix as runEETurn above.
            await openFromPendingWithMe(page, tc.rfiCode, `QI reject P1 (re-open for Page 1) [${tcId}]`);
            await review.rejectFromFirstPage('Automated QI rejection - P1');
          } else {
            await review.rejectFromChecklistPage('Automated QI rejection - checklist');
          }
          tracker.advanceStep(tracker.load(), tcId);
        }
      });
    } catch (err) {
      tracker.markFailed(tracker.load(), tcId, err.message, await failureContext('QI', step, err, page, tcId));
    }
  }
}

module.exports = { RFI_DATA, runCITurn, runEETurn, runQITurn };
