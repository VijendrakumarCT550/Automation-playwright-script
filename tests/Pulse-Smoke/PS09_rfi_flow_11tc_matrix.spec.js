// ===========================================================================
// Pulse-Smoke, Stage 9 — THE FULL 11-TC RFI REGRESSION, on S05b / Pulse-Smoke's
// fixed users, DESKTOP THEN MOBILE.
//
// App owner (2026-12-09): PS08's 3-lane flow was too shallow ("not only
// plain single flow") — this stage runs the SAME canonical 9-TC matrix the
// main regression (tests/specs/15_rfi_flow_single_session.spec.js, and the
// ci-pass-N/ee-pass-N/qi-pass-N chain in playwright.config.js) runs, PLUS 2
// locally-added deeper cases (TC-10/11, see below), as its own Pulse-Smoke
// stage so it's part of this folder's one-command report. Runs once on
// desktop, then the identical matrix again on a mobile viewport
// (devices['Pixel 7']) — same Pulse-Smoke fixed CI/EE/QI both times, sequential between
// the two viewport passes (app owner's standing instruction for this
// folder), each pass logging CI/EE/QI in once, in PARALLEL (within the
// pass), same model as PS08.
//
// THE 9 CANONICAL TCs (seed data reused from tests/utils/tracker-utils.js's
// SEED_TRACKER - pure data, shared with the main regression and the E2E
// smoke chain without pulling in their state):
//   TC-01  no reject at all (EE approve, QI approve)
//   TC-02  EE rejects page 1       TC-03  EE rejects the checklist
//   TC-04  QI rejects page 1       TC-05  QI rejects the checklist
//   TC-06  EE then QI, both page 1          TC-07  EE page 1, QI checklist
//   TC-08  EE checklist, QI page 1          TC-09  EE then QI, both checklist
//
// TC-10 / TC-11 (app owner, 2026-12-09, ADDED LOCALLY — not in
// tracker-utils.js's shared SEED_TRACKER, which the main regression reuses
// unchanged): the 9 canonical TCs' deepest cases (TC-06..09) reach V3
// exactly ONCE — enough to prove the "from V3 on, clear the question two
// rounds back" rule STARTS firing, not that it keeps firing correctly on
// every later round. TC-10/11 add a THIRD reject round each, reaching V4,
// so the clear-two-back check runs twice (V3, then V4) and rolls onto
// different question pairs than TC-06..09 ever exercise.
//
// Each TC is driven to a final Approved state. Checklist photos and answers
// are tracked per-version (V1 puts 1 image on question TC-n; each resubmit
// adds v images to the next question and, from V3, clears the one two back;
// answers follow the same per-version change rule) — see
// tests/utils/pulse-smoke-rfi-turns.js's header for the exact rule, copied
// verbatim from tests/utils/rfi-flow-turns.js.
//
// WHY A SEPARATE ENGINE FILE, NOT rfi-flow-turns.js DIRECTLY: that file
// imports ./tracker-utils at module scope, which is bound to the SHARED
// fixtures/rfi-tracker.json the main regression/pass-chain uses — reading or
// writing that file from here could corrupt an in-progress run there (or
// pick up ITS leftover state). pulse-smoke-rfi-turns.js mirrors the engine
// exactly but takes its tracker as a parameter (same reason
// tests/utils/smoke-rfi-turns.js exists for the E2E smoke chain), bound here
// to Pulse-Smoke's OWN tracker file(s) + S05b ground + Pulse-Smoke fixed CI/EE/QI. EACH
// VIEWPORT gets its OWN tracker file (…-desktop.json / …-mobile.json) so a
// run of one pass can never read or clobber the other's state, even though
// in practice they never overlap (always run sequentially, --workers=1).
//
// Ground: S05b / BL01 / Civil — this chain's own flow ground (PS05 confirmed
// SO-mapped, PS06 confirmed WAM'd, PS07/PS08 already proven live on it).
// 11 RFIs' worth of Work Sections are consumed per viewport pass (22 total) —
// expected and accepted, same as spec 77's equivalent note.
// ===========================================================================
const path = require('path');
const { test, expect, devices } = require('@playwright/test');
const { createFlowTracker } = require('../utils/flow-tracker');
const { SEED_TRACKER } = require('../utils/tracker-utils');
const { loginFreshUserSession } = require('../utils/helpers');
const { pulseSmokeUser } = require('../utils/pulse-smoke-users');
const { runCITurn, runEETurn, runQITurn } = require('../utils/pulse-smoke-rfi-turns');

// loginFreshRoleSession(browser, role, contextOptions) equivalent on the
// fixed roster (PS01/PS02) — see PS08's identical wrapper.
function loginFreshRoleSession(browser, role, contextOptions) {
  const { email, password } = pulseSmokeUser(role);
  return loginFreshUserSession(browser, email, password, contextOptions);
}

const EXTRA_TCS = {
  'TC-10': {
    rfiId: null, rfiCode: null, currentStepIndex: 0, currentVersion: 'V1', status: 'pending',
    steps: [
      { actor: 'EE', action: 'reject', page: 'P1' },
      { actor: 'CI', action: 'resubmit' },
      { actor: 'EE', action: 'approve' },
      { actor: 'QI', action: 'reject', page: 'P1' },
      { actor: 'CI', action: 'resubmit' },
      { actor: 'EE', action: 'approve' },
      { actor: 'QI', action: 'reject', page: 'P2' },
      { actor: 'CI', action: 'resubmit' },
      { actor: 'EE', action: 'approve' },
      { actor: 'QI', action: 'approve' },
    ],
  },
  'TC-11': {
    rfiId: null, rfiCode: null, currentStepIndex: 0, currentVersion: 'V1', status: 'pending',
    steps: [
      { actor: 'EE', action: 'reject', page: 'P2' },
      { actor: 'CI', action: 'resubmit' },
      { actor: 'EE', action: 'approve' },
      { actor: 'QI', action: 'reject', page: 'P1' },
      { actor: 'CI', action: 'resubmit' },
      { actor: 'EE', action: 'approve' },
      { actor: 'QI', action: 'reject', page: 'P2' },
      { actor: 'CI', action: 'resubmit' },
      { actor: 'EE', action: 'approve' },
      { actor: 'QI', action: 'approve' },
    ],
  },
};

const { defaultBrowserType, ...PIXEL_7 } = devices['Pixel 7'];

function makeTracker(viewportKey) {
  const trackerPath = path.join(__dirname, '..', 'fixtures', 'pulse-smoke', `rfi-11tc-tracker-${viewportKey}.json`);
  return createFlowTracker({
    trackerPath,
    seed: { ...SEED_TRACKER, ...EXTRA_TCS },
    idField: 'rfiId',
    codeField: 'rfiCode',
    createActor: 'CI',
  });
}

function printRunSummary(label, finalTracker, roundsRun) {
  const entries = Object.entries(finalTracker);
  const done = entries.filter(([, tc]) => tc.status === 'done');
  const failed = entries.filter(([, tc]) => tc.status === 'failed');
  const stuck = entries.filter(([, tc]) => tc.status !== 'done' && tc.status !== 'failed');

  console.log('\n' + '='.repeat(72));
  console.log(`PS09 [${label}] - RFI 11-TC MATRIX (S05b) - ${roundsRun} round(s) run`);
  console.log('='.repeat(72));
  console.log(`Total: ${entries.length}  |  Done: ${done.length}  |  Failed: ${failed.length}  |  Stuck: ${stuck.length}`);

  for (const [id, tc] of failed) {
    console.log(`${id}: FAILED at step ${tc.currentStepIndex + 1}/${tc.steps.length} [${tc.failureStage || 'unknown'}]${tc.failureScenario ? ` {${tc.failureScenario}}` : ''}`);
    console.log(`   ${tc.failureReason}`);
    if (tc.failureScreenshot) console.log(`   screenshot: ${tc.failureScreenshot}`);
  }
  for (const [id, tc] of stuck) {
    console.log(`${id}: STUCK at step ${tc.currentStepIndex + 1}/${tc.steps.length}, status "${tc.status}"`);
  }
  for (const [id, tc] of entries) {
    const checks = tc.checks || [];
    console.log(`${id}: ${checks.length} check(s) passed${tc.rfiCode ? ` - final code ${tc.rfiCode}` : ''}`);
  }
  console.log('='.repeat(72) + '\n');

  return { done, failed, stuck };
}

async function run11TcMatrix(browser, label, contextOpts) {
  const tracker = makeTracker(label);
  tracker.reset();

  const results = await Promise.allSettled(
    ['CI', 'EE', 'QI'].map((role) => loginFreshRoleSession(browser, role, contextOpts))
  );
  const failures = results
    .map((r, i) => ({ role: ['CI', 'EE', 'QI'][i], r }))
    .filter(({ r }) => r.status === 'rejected');
  if (failures.length > 0) {
    await Promise.all(results.filter((r) => r.status === 'fulfilled').map((r) => r.value.context.close().catch(() => {})));
    throw new Error(`[${label}] Login failed for: ${failures.map((f) => `${f.role} (${f.r.reason.message})`).join('; ')}`);
  }
  const [ci, ee, qi] = results.map((r) => r.value);
  let roundsRun = 0;

  try {
    const MAX_ROUNDS = 10;
    for (let round = 1; round <= MAX_ROUNDS; round += 1) {
      const current = tracker.load();
      const stillPending = ['CI', 'EE', 'QI'].some(
        (actor) => tracker.getPendingStepsForActor(current, actor).length > 0
      );
      if (!stillPending) {
        const failed = Object.entries(current).filter(([, tc]) => tc.status === 'failed');
        console.log(failed.length === 0
          ? `[${label}] All TCs done after round ${round - 1}.`
          : `[${label}] Stopped after round ${round - 1}: ${failed.length} TC(s) FAILED - ${failed.map(([id]) => id).join(', ')}.`);
        break;
      }

      console.log(`--- [${label}] Round ${round} ---`);
      await runCITurn(tracker, ci.page);
      await runEETurn(tracker, ee.page);
      await runQITurn(tracker, qi.page);
      roundsRun = round;

      if (round === MAX_ROUNDS) {
        console.log(`[${label}] Reached MAX_ROUNDS (${MAX_ROUNDS}) with work still pending - check tracker for a stuck TC.`);
      }
    }
  } finally {
    await Promise.all([
      ci.context.close().catch(() => {}),
      ee.context.close().catch(() => {}),
      qi.context.close().catch(() => {}),
    ]);
  }

  const finalTracker = tracker.load();
  const { failed, stuck } = printRunSummary(label, finalTracker, roundsRun);

  const problems = [
    ...failed.map(([id, tc]) => `${id} [${tc.failureStage || 'unknown stage'}]${tc.failureScenario ? ` (${tc.failureScenario})` : ''}: ${tc.failureReason}`),
    ...stuck.map(([id, tc]) => `${id}: STUCK at step ${tc.currentStepIndex + 1}/${tc.steps.length} - never reached done or failed within ${roundsRun} round(s)`),
  ];
  expect(problems, `[${label}] Some TCs did not complete cleanly - see the summary above / tracker for details`).toEqual([]);
}

test.describe('Pulse-Smoke Stage 9 - RFI flow, full 11-TC matrix (S05b), desktop + mobile', () => {
  test('Desktop: all 11 TCs reach Approved, with per-version checklist images + answers verified through V4', async ({ browser }) => {
    test.setTimeout(120 * 60 * 1000);
    await run11TcMatrix(browser, 'desktop', {});
  });

  test('Mobile (Pixel 7): same 11-TC matrix, same Pulse-Smoke fixed users', async ({ browser }) => {
    test.setTimeout(150 * 60 * 1000);
    await run11TcMatrix(browser, 'mobile', PIXEL_7);
  });
});
