const fs = require("fs");
const path = require("path");
const { expect } = require("@playwright/test");
const {
  loadTracker, getPendingStepsForActor, setRfiId, setRfiCode, advanceStep,
  markFailed, recordCheck, getLastRejectPage, getLastRejectStep,
} = require("./tracker-utils");
const { openFromPendingWithMe } = require("./rfi-nav");
const { loginAsRole } = require("./helpers");
const DashboardPage    = require("../pages/DashboardPage");
const MyTasksPage      = require("../pages/MyTasksPage");
const RFICreatePage    = require("../pages/RFICreatePage");
const RFIChecklistPage = require("../pages/RFIChecklistPage");
const RFIReviewPage    = require("../pages/RFIReviewPage");

// Added 2026-08-27 (user-requested): every run*Turn catches its own errors
// (via markFailed) so the round-robin loop can keep processing OTHER TCs —
// but that means Playwright's own automatic screenshot-on-failure never
// fires for these, since the test() itself never sees the error at the
// point it happened. Without this, the ONLY record of a failure was a
// plain-text message — no way to actually SEE what the page looked like
// when e.g. clickProceed() got stuck. Best-effort by design: a screenshot
// failure must never itself break the flow being diagnosed. Saved under
// test-results/ (already covered by playwright.config's outputDir, so no
// separate .gitignore entry needed) so these accumulate per-run without
// their own cleanup step.
const REPO_ROOT = path.join(__dirname, "..", "..");
const FAILURE_EVIDENCE_DIR = path.join(REPO_ROOT, "test-results", "negative-scenarios");

async function captureFailureEvidence(page, tcId, stage) {
  try {
    fs.mkdirSync(FAILURE_EVIDENCE_DIR, { recursive: true });
    const safeStage = String(stage).replace(/[^a-z0-9]+/gi, "-");
    const base = `${tcId}-${safeStage}-${Date.now()}`;
    const screenshotAbs = path.join(FAILURE_EVIDENCE_DIR, `${base}.png`);
    await page.screenshot({ path: screenshotAbs, fullPage: true });
    // HTML alongside the screenshot — a screenshot alone can't be grepped
    // for e.g. "is the Work Location dropdown actually disabled right
    // now", which matters for diagnosing this specific class of "form
    // didn't validate, Proceed silently no-op'd" failure.
    const htmlAbs = path.join(FAILURE_EVIDENCE_DIR, `${base}.html`);
    fs.writeFileSync(htmlAbs, await page.content());
    return {
      screenshotPath: path.relative(REPO_ROOT, screenshotAbs),
      htmlPath: path.relative(REPO_ROOT, htmlAbs),
      url: page.url(),
    };
  } catch {
    return null;
  }
}

// Shared by BOTH the original pass-chain specs (08/09/10_rfi_flow_*.spec.js,
// one login per pass) AND the single-session spec
// (21_rfi_flow_single_session.spec.js, one login for the whole regression) —
// extracted here so the two run paths can never silently drift apart. Each
// runXTurn() re-reads the tracker itself and processes EVERY step currently
// pending for that actor, exactly once, then returns — the caller decides
// how many times / how often to call it.

// Confirmed live (single-session-login-fix-for-passes branch, NC side —
// see nc-flow-turns.js's identical helper): an actor's very first couple of
// actions right after a fresh login can hit a transient failure unrelated
// to the action itself — the exact same action succeeded immediately after
// for later TCs in the SAME session, consistent with the backend/app still
// settling right after simultaneous role logins. Without a retry,
// markFailed() is PERMANENT — getPendingStepsForActor() skips "failed" TCs
// forever after, so a purely transient hiccup on attempt 1 gets zero
// chances to recover. One retry, after a short pause, absorbs this; a
// genuinely broken action still fails for real on the second attempt.
async function withRetry(action) {
  try {
    return await action();
  } catch (err) {
    await new Promise(resolve => setTimeout(resolve, 3000));
    return await action();
  }
}

// App owner confirmed live (2026-08-19): RFICreatePage.clickProceed()'s
// "already exists for the workSections" rejection is a known symptom of
// cookies not being fully cleared before login — the fix is a fresh
// re-login, not picking a different Work Section. Only retries on that
// specific tagged error (`err.staleWorkSection`, see clickProceed's
// comments); anything else rethrows immediately so this doesn't mask
// unrelated failures. `action` is re-run from scratch after the relogin —
// it must be safe to call again from the top (createNewRfi/resubmitRfi
// both are: they start from My Tasks / the RFI's own row, not from
// mid-form state).
async function withLoginRetryOnStaleWorkSection(page, role, action) {
  try {
    return await action();
  } catch (err) {
    if (!err.staleWorkSection) throw err;
    await loginAsRole(page, role);
    return await action();
  }
}

// Same location/activity data used for all 9 TCs — the versioning/routing
// logic under test doesn't depend on field values, only on reject/approve
// sequencing, so every RFI can share one definition.
const RFI_DATA = {
  workLocation:         'A-06c',
  // workLocation:         'S05b',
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

// ---------------------------------------------------------------------------
// IMAGES PER CHECKLIST QUESTION, BY VERSION (app owner, 2026-11-02)
// ---------------------------------------------------------------------------
// RFI checklist photos are optional, but the flow now exercises them - add,
// carry, REMOVE - and checks the reviewers see exactly what the CI left. For
// TC-n, version v = k + 1 (k = resubmits done):
//   * V1 (create): 1 image on question q(0) = n (TC-01 -> Q1, TC-07 -> Q7);
//   * each resubmit: v images on the NEXT question q(k) = q(k-1) + 1;
//   * from V3 on, the CI also removes ALL images from q(k-2), so at most two
//     questions ever hold images: q(k) with v and q(k-1) with v - 1;
//   * questions wrap back to Q1 past the last (Q read live - 16 on the Micro
//     Pile Checklist; at least 3 are needed so the two never meet);
//   * EE and QI must see exactly those counts and none on any other question -
//     proving the new images reached them and the removed ones are gone.
// Image count follows the VERSION, not the question number, to keep runs short.
// k is read from the tracker's own steps, so nothing extra is stored. Measured
// in tests/specs/inspection/00_inspect_rfi_question_attachments.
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

// What every question should hold after round k (V = k + 1).
function expectedImages(n, k, total) {
  const counts = new Array(total).fill(0);
  counts[questionFor(n, k, total) - 1] = k + 1;
  if (k >= 1) counts[questionFor(n, k - 1, total) - 1] = k;
  return counts;
}

// A checklist data check that fails is a named negative scenario, not a
// generic error: the thrown error carries the tag (-> tracker failureScenario)
// and every wrong question with expected vs actual (-> tracker failureDetail).
// The three tags:
//   CHECKLIST_ANSWER_MISMATCH       an answer is wrong, missing or under another question
//   CHECKLIST_IMAGE_MISMATCH        a question holds the wrong number of photos
//   RESUBMIT_LOST_PREVIOUS_ANSWERS  the resubmit form did not keep the previous version's answers
function checklistMismatches(expected, actual) {
  const out = [];
  for (let i = 0; i < Math.max(expected.length, actual.length); i += 1) {
    if (expected[i] !== actual[i]) out.push({ q: i + 1, expected: expected[i] ?? null, actual: actual[i] ?? null });
  }
  return out;
}

function assertChecklist(scenario, expected, actual, { tcId, who, version, what }) {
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

// CI side, round k: clear q(k-2) (from V3), then put k + 1 images on q(k).
async function placeRoundImages(checklist, tcId, n, k) {
  const total = (await checklist.checklistImageCounts()).length;
  expect(total, `${tcId}: the checklist needs at least 3 questions with "Use Camera" boxes`).toBeGreaterThanOrEqual(3);
  if (k >= 2) {
    const old = questionFor(n, k - 2, total);
    const before = await checklist.checklistImageCounts();
    await checklist.removePhotosFromQuestion(old);
    const want = [...before]; want[old - 1] = 0;
    assertChecklist('CHECKLIST_IMAGE_MISMATCH', want, await checklist.checklistImageCounts(), { tcId, who: 'CI', version: k + 1, what: `photos after clearing V${k - 1}'s from Q${old}` });
  }
  const q = questionFor(n, k, total);
  const beforeAttach = await checklist.checklistImageCounts();
  await checklist.attachPhotosToQuestion(q, k + 1);
  const wantAttach = [...beforeAttach]; wantAttach[q - 1] = k + 1;
  assertChecklist('CHECKLIST_IMAGE_MISMATCH', wantAttach, await checklist.checklistImageCounts(), { tcId, who: 'CI', version: k + 1, what: `photos after attaching ${k + 1} on Q${q}` });
  const now = await checklist.checklistImageCounts();
  assertChecklist('CHECKLIST_IMAGE_MISMATCH', expectedImages(n, k, total), now, { tcId, who: 'CI', version: k + 1, what: 'photos per question on the form' });
  recordCheck(loadTracker(), tcId, { who: 'CI', version: k + 1, check: 'images on the form', result: describeCounts(now) });
  console.log(`  ${tcId} V${k + 1}: ${describeCounts(now)} of ${total} questions${k >= 2 ? ` (cleared Q${questionFor(n, k - 2, total)})` : ''}`);
}

// Reviewer side: exactly the round's counts, none anywhere else.
async function assertRoundImages(review, tcId, tc, who) {
  const n = tcNumber(tcId);
  if (!n) return;
  const k = resubmitsDone(tc);
  await review.goToChecklistPage().catch(() => {});
  await review.expandAllChecklist().catch(() => {});
  const total = k === 0 ? 1 : (2 * k) + 1; // V1: 1 image; later k + (k + 1)
  let counts = await review.checklistImageCounts();
  for (let t = 0; t < 10 && counts.reduce((a, b) => a + b, 0) < total; t += 1) {
    await review.page.waitForTimeout(1000); // thumbnails load after the list
    counts = await review.checklistImageCounts();
  }
  const expected = expectedImages(n, k, counts.length);
  assertChecklist('CHECKLIST_IMAGE_MISMATCH', expected, counts, { tcId, who, version: k + 1, what: 'photos per question' });
  recordCheck(loadTracker(), tcId, { who, version: k + 1, check: 'images per question', result: describeCounts(counts) });
}

// ---------------------------------------------------------------------------
// ANSWERS per question (app owner, 2026-11-03): on a resubmit the CI changes
// only SOME answers; the changed ones must reach the EE / QI as changed, every
// other one as it was, and none under another question. For TC-n, round k:
//   * V1: question i is answered "OK - as per standard i" (fillAllObservations);
//   * each resubmit r: the CI first checks the form still holds round r-1's
//     answers, then clears + rewrites ONLY two questions - the round's image
//     question q(r) and the one half the checklist further on - as
//     "Updated in V<r+1> - TC-0n - Q<i>";
//   * the EE and QI read every answer and must see exactly that.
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

// CI side, resubmit round k: prove the previous answers are still there,
// change only this round's questions, prove the form now holds exactly that.
async function placeRoundAnswers(checklist, tcId, n, k) {
  const before = await checklist.readObservationInputs();
  const total = before.length;
  assertChecklist('RESUBMIT_LOST_PREVIOUS_ANSWERS', expectedAnswers(n, k - 1, total), before, { tcId, who: 'CI', version: k + 1, what: `resubmit form vs V${k}'s answers` });
  const expected = expectedAnswers(n, k, total);
  for (const q of changedQuestions(n, k, total)) await checklist.setObservation(q, expected[q - 1]);
  assertChecklist('CHECKLIST_ANSWER_MISMATCH', expected, await checklist.readObservationInputs(), { tcId, who: 'CI', version: k + 1, what: 'answers on the form' });
  recordCheck(loadTracker(), tcId, { who: 'CI', version: k + 1, check: 'answers on the form', result: `${total}/${total} as expected; kept V${k}'s, changed ${changedQuestions(n, k, total).map((q) => `Q${q}`).join(' ')}` });
  console.log(`  ${tcId} V${k + 1}: answers changed this round: ${changedQuestions(n, k, total).map((q) => `Q${q}`).join(' ')} (all changed so far: ${describeChanged(expected)})`);
}

// Reviewer side: every answer exactly as the CI left it for this version.
async function assertRoundAnswers(review, tcId, tc, who) {
  const n = tcNumber(tcId);
  if (!n) return;
  const k = resubmitsDone(tc);
  await review.goToChecklistPage().catch(() => {});
  await review.expandAllChecklist().catch(() => {});
  const shown = await review.getAllObservationValues();
  const expected = expectedAnswers(n, k, shown.length);
  if (!shown.length) assertChecklist('CHECKLIST_ANSWER_MISMATCH', expected.length ? expected : ['(answers)'], [], { tcId, who, version: k + 1, what: 'answers per question (none shown)' });
  assertChecklist('CHECKLIST_ANSWER_MISMATCH', expected, shown, { tcId, who, version: k + 1, what: 'answers per question' });
  recordCheck(loadTracker(), tcId, { who, version: k + 1, check: 'answers per question', result: `${shown.length}/${shown.length} as expected; changed so far: ${describeChanged(expected)}` });
}

// NEW ASSIGNMENT MODEL (2026-11-02): the CI picks the EE and QI on the create
// form. On an environment with an `rfi` block in tests/fixtures/pulse-create-data.json
// (a new-model env) they are the flow's own EE and QI from .env (EE_NAME /
// QI_NAME), so every TC goes to the users loginAsRole('EE' / 'QI') logs in.
// Old-model forms show no pickers and the data carries none.
function rfiDataForThisEnv() {
  const { createData, envAssignees } = require('./create-data');
  return (createData() || {}).rfi ? { ...RFI_DATA, assignees: envAssignees(['EE', 'QI']) } : RFI_DATA;
}

// `images` (optional, e.g. { 2: 1, 5: 2 }): photos per question for an
// untracked caller (23 v2). Tracked TCs use the image rule instead.
async function createNewRfi(page, tcId = null, { images = null } = {}) {
  // Reset to a clean My Tasks state, cancelling any auto-resumed draft from
  // a previous TC's iteration (same defensive pattern as 03_rfi_bulk_create.spec.js).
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
  await rfiCreate.fillForm(rfiDataForThisEnv());
  await rfiCreate.clickProceed();

  const checklist = new RFIChecklistPage(page);
  await checklist.fillAllObservations('OK - as per standard', true);
  // Optional, so spec 23's createNewRfi(page) is unchanged: images per question.
  if (tcNumber(tcId)) await placeRoundImages(checklist, tcId, tcNumber(tcId), 0);
  for (const [q, count] of Object.entries(images || {})) {
    const before = await checklist.checklistImageCounts();
    await checklist.attachPhotosToQuestion(Number(q), count);
    const want = [...before]; want[Number(q) - 1] = count;
    assertChecklist('CHECKLIST_IMAGE_MISMATCH', want, await checklist.checklistImageCounts(), { tcId: tcId || 'create', who: 'CI', version: 1, what: `photos after attaching ${count} on Q${q}` });
  }
  await checklist.submitRFI();

  const match = page.url().match(/rfi\/([a-f0-9-]+)\/view/i);
  if (!match) throw new Error(`Could not extract RFI id from URL: ${page.url()}`);

  // Only the id — the visible code is read later, in one batch, after every
  // TC due this pass has been created/resubmitted (see backfillRfiCodes
  // below), not right here. See DashboardPage/backfillRfiCodes header
  // comments for why (DRAFT-code race).
  return match[1];
}

// Opens the rejected RFI through the UI — My Tasks -> "Pending with me" ->
// find the row by its visible code -> eye icon (see rfi-nav.js) — instead of
// a direct page.goto to a known URL. rfiCode is expected to already be
// known: backfillRfiCodes (below) fills it in right after every
// create/resubmit in this same CI session, before this is ever called for
// a later resubmit.
async function resubmitRfi(page, rfiCode, lastRejectPage, context, images = null) {
  await openFromPendingWithMe(page, rfiCode, context);

  // That eye icon always lands on the read-only /view page, even for a row
  // whose actual next action is "resubmit" — once an RFI is rejected,
  // /view has no Submit button and no editable fields. The actual editable
  // form only exists at /re-submit, reached from /view via a Resubmit/Edit
  // action on the page itself.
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
  // A tracked TC changes only a few answers (see placeRoundAnswers); any
  // other caller refills every answer, as before.
  if (images) await placeRoundAnswers(checklist, images.tcId, images.n, images.k);
  else await checklist.fillAllObservations('OK - as per standard', true);
  if (images) await placeRoundImages(checklist, images.tcId, images.n, images.k);
  await checklist.submitRFI();

  // Resubmitting creates a NEW CHILD RECORD with its OWN id — the original
  // becomes ARCHIVED. Every step after this one must operate on THIS new
  // id, not the one passed in — the caller saves it back to the tracker.
  const match = page.url().match(/rfi\/([a-f0-9-]+)\/view/i);
  if (!match) throw new Error(`Could not extract new RFI id after resubmit from URL: ${page.url()}`);

  return { newRfiId: match[1] };
}

// After every create/resubmit this pass is done — still the same CI login
// session, never re-logging in — revisits each one's real data by going to
// the DASHBOARD FIRST, then to its /view page by known UUID, and reads the
// now-finalized visible code (and, for a resubmit, the now-bumped version
// badge) off the page, storing them via setRfiCode. Going through the
// dashboard first is what actually clears the stale/DRAFT state and forces
// a full data refresh.
async function backfillRfiCodes(page, pending) {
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
      setRfiCode(loadTracker(), tcId, code, version);
    } catch {
      // Best-effort — a miss here just means this TC's next "Pending with
      // me" lookup fails loudly and diagnosably later, rather than the
      // whole CI turn being lost over one bad read.
    }
  }
}

// Human-readable "where in the flow" label for a step, used both to build
// openFromPendingWithMe's diagnostic `context` and to tag a failure's
// `stage` in the tracker (see markFailed). Kept as one shared function so
// the three run*Turn functions below can't describe the same step
// differently from each other.
function describeStep(actor, step) {
  if (step.action === "reject") return `${actor} reject${step.page ? ` ${step.page}` : ''}`;
  return `${actor} ${step.action}`;
}

// Builds the {stage, scenario} markFailed expects from whatever just threw —
// `scenario` only comes through when the error was tagged at its source
// (currently only openFromPendingWithMe's row-not-found case sets
// `negativeScenario`); anything else's scenario stays null, which the
// end-of-run report treats as "some other kind of failure", not a false
// negative-scenario match.
// Also captures a screenshot+HTML dump of `page` at the moment of failure
// (see captureFailureEvidence above) — best-effort, so a screenshot hiccup
// never masks the real error being reported.
async function failureContext(actor, step, err, page, tcId) {
  const evidence = await captureFailureEvidence(page, tcId, describeStep(actor, step));
  return { stage: describeStep(actor, step), scenario: err.negativeScenario || null, detail: err.checkDetail || null, ...evidence };
}

// Processes every TC currently pending for CI (create OR resubmit) exactly
// once, then returns. Safe to call repeatedly in a loop — each call re-reads
// the tracker fresh, so it naturally picks up new resubmit work created by
// EE/QI rejections that happened since the last call.
async function runCITurn(page) {
  const tracker = loadTracker();
  const myTurns = getPendingStepsForActor(tracker, "CI");
  const pendingCodeBackfill = [];

  for (const { tcId, tc, step } of myTurns) {
    try {
      await withRetry(async () => {
        if (!tc.rfiId) {
          const rfiId = await withLoginRetryOnStaleWorkSection(page, "CI", () => createNewRfi(page, tcId));
          setRfiId(loadTracker(), tcId, rfiId);
          pendingCodeBackfill.push({ tcId, rfiId, isResubmit: false });
          return;
        }

        if (step.action === "resubmit") {
          const lastReject = getLastRejectStep(tc);
          // Context for openFromPendingWithMe's error message ONLY — the
          // negative scenario this is guarding against is exactly "the
          // reject above reported success, but this RFI never became
          // resubmittable/visible to CI".
          const context = `CI resubmit after ${lastReject?.actor ?? '?'} ${lastReject?.page ?? '?'} reject`;
          const { newRfiId } = await withLoginRetryOnStaleWorkSection(
            page, "CI", () => resubmitRfi(page, tc.rfiCode, lastReject?.page ?? null, context,
              tcNumber(tcId) ? { tcId, n: tcNumber(tcId), k: resubmitsDone(tc) + 1 } : null)
          );
          advanceStep(loadTracker(), tcId, { newRfiId, newRfiCode: null });
          pendingCodeBackfill.push({ tcId, rfiId: newRfiId, isResubmit: true });
        }
      });
    } catch (err) {
      markFailed(loadTracker(), tcId, err.message, await failureContext("CI", step, err, page, tcId));
    }
  }

  await backfillRfiCodes(page, pendingCodeBackfill);
}

// Processes every TC currently pending for EE (approve OR reject) exactly
// once, then returns. Same re-read-fresh-each-call contract as runCITurn.
async function runEETurn(page) {
  const tracker = loadTracker();
  const myTurns = getPendingStepsForActor(tracker, "EE");

  for (const { tcId, tc, step } of myTurns) {
    try {
      await withRetry(async () => {
        // Context covers the negative scenario one hop earlier in the flow:
        // CI's create/resubmit reported success, but this RFI never became
        // visible in EE's OWN "Pending with me" queue.
        await openFromPendingWithMe(page, tc.rfiCode, `EE review (${describeStep("EE", step)})`);
        const review = new RFIReviewPage(page);
        await review.expandAllChecklist();
        await assertRoundImages(review, tcId, tc, "EE");
        await assertRoundAnswers(review, tcId, tc, "EE");

        if (step.action === "approve") {
          await review.approve();
          advanceStep(loadTracker(), tcId);
        }

        if (step.action === "reject") {
          if (step.page === "P1") {
            await review.rejectFromFirstPage("Automated EE rejection - P1");
          } else {
            await review.rejectFromChecklistPage("Automated EE rejection - checklist");
          }
          advanceStep(loadTracker(), tcId);
        }
      });
    } catch (err) {
      markFailed(loadTracker(), tcId, err.message, await failureContext("EE", step, err, page, tcId));
    }
  }
}

// Processes every TC currently pending for QI (approve OR reject) exactly
// once, then returns. Same re-read-fresh-each-call contract as runCITurn.
async function runQITurn(page) {
  const tracker = loadTracker();
  const myTurns = getPendingStepsForActor(tracker, "QI");

  for (const { tcId, tc, step } of myTurns) {
    try {
      await withRetry(async () => {
        // Same reasoning as EE's turn above — covers "EE's approve/CI's
        // resubmit reported success, but this RFI never reached QI".
        await openFromPendingWithMe(page, tc.rfiCode, `QI review (${describeStep("QI", step)})`);
        const review = new RFIReviewPage(page);
        await review.expandAllChecklist();
        await assertRoundImages(review, tcId, tc, "QI");
        await assertRoundAnswers(review, tcId, tc, "QI");

        if (step.action === "approve") {
          await review.approve();
          // QI approving is the final step — capture the version for the
          // tracker record even though approval itself doesn't change it.
          const newVersion = await review.getVersionBadge();
          advanceStep(loadTracker(), tcId, { newVersion });
        }

        if (step.action === "reject") {
          if (step.page === "P1") {
            await review.rejectFromFirstPage("Automated QI rejection - P1");
          } else {
            await review.rejectFromChecklistPage("Automated QI rejection - checklist");
          }
          advanceStep(loadTracker(), tcId);
        }
      });
    } catch (err) {
      markFailed(loadTracker(), tcId, err.message, await failureContext("QI", step, err, page, tcId));
    }
  }
}

module.exports = {
  RFI_DATA, createNewRfi, resubmitRfi, backfillRfiCodes,
  runCITurn, runEETurn, runQITurn, withLoginRetryOnStaleWorkSection,
  assertChecklist,
};
