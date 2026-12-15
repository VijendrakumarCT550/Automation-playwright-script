// ===========================================================================
// Pulse+DRS_Smoke — 19. NC FULL FLOW MATRIX (all 5 creator roles),
// DESKTOP THEN MOBILE.
//
// Ported from tests/Pulse-Smoke/PS14_nc_flow_matrix.spec.js, unchanged in
// mechanism - only the ground is this suite's own (PDSWA1 / Civil / PC05.1,
// P1 roster). PM/EL/QL (P1PM/P1EL/P1QL) were added to the PDSWA1 roster
// specifically for this stage (pds-mvg-data.js, 2026-12-15) - PDS08/PDS09
// were rerun to create + WAM them before this spec was written.
//
// The FULL 4-TC NC round-robin (happy path, EE-reject, QI-reject, both), run
// once per creator role: PM, EL, QL, EE, QI - all 5 roles the app lets raise
// an NC. PM/EL/QL never review, so their only turn is the create step;
// CI/EE/QI are always the fixed flow actors who respond/review whoever
// raised each TC.
//
// REUSES THE SAME ENGINE Pulse-Smoke's PS14 and the E2E smoke chain's
// SM06_nc_flow.spec.js use (tests/utils/smoke-nc-turns.js +
// tests/utils/flow-tracker.js + tests/utils/smoke-tracker.js's
// prepareRun/printRunSummary/NC_SEED-via-nc-tracker-utils) - NOT a copy.
// Only the CREATOR set, the users (this suite's own P1 roster, via
// pds-flow-users.js) and the tracker file (own fixtures/pds-smoke path) are
// this suite's own.
//
//   PM/EL/QL create the NC (pick CI + EE + QI) -> CI responds -> EE reviews
//   -> QI reviews (final)
//   QI creates the NC (picks CI + EE)  ->  CI responds  ->  EE reviews  ->
//   QI reviews (final)
//   EE creates the NC (picks CI + QI)  ->  CI responds  ->  EE reviews
//   (own dual 'EEC'/'EE' session trick, same as SM06/PS14) -> QI reviews
//   (final)
//
// Ground: PDSWA1 / Civil / PC05.1 Activity (this suite's own, matching
// PDS10/PDS13/PDS18's ground). Desktop then mobile, sequential passes, each
// bound to its OWN tracker file so neither pass can read/clobber the
// other's state.
//
// Needs PDS08_users + PDS09_wam (P1CI/P1EE/P1QI/P1PM/P1EL/P1QL created and
// mapped @ PDSWA1). Run:
//   npx cross-env DRS_ENV=dev PULSE_ENV=test playwright test --project=pulse-drs-smoke -g "PDS19" --workers=1
// ===========================================================================
const { test, expect, devices } = require('@playwright/test');
const { loginFreshUserSession } = require('../utils/helpers');
const { createFlowTracker } = require('../utils/flow-tracker');
const { SEED_TRACKER: NC_SEED } = require('../utils/nc-tracker-utils');
const { prepareRun, printRunSummary } = require('../utils/smoke-tracker');
const {
  makeNcContext, ncRolesFor, ncUserRolesFor, sessionUsers, runNcRound,
} = require('../utils/smoke-nc-turns');
const { ENV, flowUser } = require('./pds-flow-users');
const { currentProject } = require('./pds-mvg-state');

test.describe.configure({ mode: 'serial' });

const CREATORS = ['PM', 'EL', 'QL', 'EE', 'QI'];
// ROLES are SESSION keys (EE gets a create-only 'EEC' session plus its
// reviewer 'EE' session, same user, same as SM06/PS14); USER_ROLES are the
// accounts actually logged into.
const ROLES = ncRolesFor(CREATORS);
const USER_ROLES = ncUserRolesFor(CREATORS);

const WORK_AREA = 'PDSWA1';

// NC_FORM is a function, not a const — workLocation is only known once
// PDS01 has run, and test collection happens before that (same reasoning as
// PDS13/PDS18's FORM getters).
function ncForm() {
  return {
    workLocation: currentProject(ENV).workLocation,
    workArea: WORK_AREA,
    package: 'Civil',
    vendorName: 'CR-MVG Civil Vendor 1',
    activity: 'PC05.1 Activity',
    subActivity: 'PC05.1.1 Sub Activity',
    workSectionCount: 2,
    ncQuantity: 2,
    unit: 'Per Unit',
    defectType: '__first__',
    category: 'Critical',
    targetDateClosureDays: 14,
  };
}

// Safety cap, not a round count — the loop exits as soon as every TC is
// done or failed. TC-04's eight steps take 4 rounds for QI, 5 for EE (its
// create lands after CI's turn, same reasoning as SM06/PS14's comment).
const MAX_ROUNDS = 8;

function ncSeedForCreators(creators) {
  const seed = {};
  for (const creator of creators) {
    for (const tcId of Object.keys(NC_SEED)) {
      seed[tcId + '-' + creator] = { ...JSON.parse(JSON.stringify(NC_SEED[tcId])), creator };
    }
  }
  return seed;
}

function makeTracker(viewport) {
  return createFlowTracker({
    trackerPath: `tests/fixtures/pds-smoke/nc-flow-tracker-${viewport}.json`,
    seed: ncSeedForCreators(CREATORS),
    idField: 'ncId',
    codeField: 'ncCode',
    createActor: 'QI',
    seedIfMissing: true,
  });
}

function runPass(viewport, deviceContextOptions) {
  test(`NC full flow, 4 TC x ${CREATORS.join('/')} creators, one session per role (${viewport})`, async ({ browser }) => {
    test.setTimeout(120 * 60 * 1000);

    const tracker = makeTracker(viewport);
    prepareRun(tracker);

    const ncForm_ = ncForm();
    // users keyed by role, same shape ensureSmokeUsers/sessionUsers expect
    // ({ name, email, password }) — built straight from this suite's P1
    // roster via pds-flow-users.js instead of DRS-creating a fresh batch per
    // profile.
    const baseUsers = {};
    for (const role of USER_ROLES) baseUsers[role] = flowUser(role);
    const users = sessionUsers(baseUsers);

    console.log(
      `\n=== Pulse+DRS_Smoke NC flow matrix: ${viewport} ===\n` +
      `    ${ncForm_.workLocation} / ${WORK_AREA} / ${ncForm_.package} / ${ncForm_.activity}\n` +
      `    tracker: ${tracker.trackerPath}`
    );
    for (const role of ROLES) console.log(`    ${role}: ${users[role].name} <${users[role].email}>`);
    console.log('');

    const results = await Promise.allSettled(
      ROLES.map((role) => loginFreshUserSession(browser, users[role].email, users[role].password, deviceContextOptions))
    );
    const failures = results
      .map((r, i) => ({ role: ROLES[i], r }))
      .filter(({ r }) => r.status === 'rejected');
    if (failures.length) {
      await Promise.all(
        results.filter((r) => r.status === 'fulfilled').map((r) => r.value.context.close().catch(() => {}))
      );
      throw new Error(
        'Login failed for: ' +
        failures.map((f) => f.role + ' (' + String(f.r.reason && f.r.reason.message).split('\n')[0] + ')').join('; ')
      );
    }

    const sessions = {};
    ROLES.forEach((role, i) => { sessions[role] = results[i].value; });
    console.log(`  all ${ROLES.length} sessions live: ` + ROLES.map((r) => `${r}=${sessions[r].email}`).join(', ') + '\n');

    const profile = { key: 'pds-smoke-pdswa1', nc: ncForm_ };
    const ctx = makeNcContext({ profile, tracker, workArea: WORK_AREA, viewport, users });
    let roundsRun = 0;

    try {
      for (let round = 1; round <= MAX_ROUNDS; round++) {
        const t = tracker.load();
        const stillPending = ROLES.some((role) => tracker.getPendingStepsForActor(t, role).length > 0);
        if (!stillPending) {
          console.log('\nNothing left pending after round ' + (round - 1) + '.');
          break;
        }
        console.log('\n--- Round ' + round + ' ---');
        await runNcRound(sessions, ctx, ROLES);
        roundsRun = round;
        if (round === MAX_ROUNDS) {
          console.log('Reached MAX_ROUNDS (' + MAX_ROUNDS + ') with work still pending — check the tracker for a stuck TC.');
        }
      }
    } finally {
      await Promise.all(ROLES.map((role) => sessions[role].context.close().catch(() => {})));
    }

    const { done, problems } = printRunSummary(tracker, roundsRun, {
      title: `PULSE+DRS_SMOKE NC FLOW (${viewport})`,
      extraProblems: ctx.problems,
    });

    expect(problems, 'Some TCs did not complete cleanly — see the summary above').toEqual([]);
    expect(done.length, 'No TC completed, so nothing was actually proven').toBeGreaterThan(0);
  });
}

test.describe('Pulse+DRS_Smoke Stage 19 - NC full flow matrix (PM/EL/QL/EE/QI creators, PDSWA1)', () => {
  runPass('desktop', {});
  runPass('mobile', (({ defaultBrowserType, ...d }) => d)(devices['Pixel 7']));
});
