const fs = require('fs');
const path = require('path');
const { test, expect, devices } = require('@playwright/test');
const { drsEnv } = require('../../drs/utils/drs-ui');
const state = require('../../drs/utils/drs-state');
const { createSmokeRfiTracker, createSmokeNcTracker, prepareRun, printRunSummary } = require('../../utils/smoke-tracker');
const { makeRfiContext, runCITurn: runRfiCI, runEETurn: runRfiEE, runQITurn: runRfiQI } = require('../../utils/smoke-rfi-turns');
const { makeNcContext, runCITurn: runNcCI, runEETurn: runNcEE, runQITurn: runNcQI } = require('../../utils/smoke-nc-turns');
const { loginFlowSessions } = require('../../integration/flow-sessions');
const { stateKey, currentProject } = require('./cr-mvg-state');
const { buildAllGroups } = require('./cr-mvg-matrix');

// ===========================================================================
// CR MULTI-VENDOR WA GROUND — 10. THE 5-PARALLEL-GROUP RFI/NC MATRIX.
// docs/cr-multi-vendor-wa-ground.md.
//
// THE POINT (app owner, 2026-11-28 redirect): running the 9-TC RFI matrix +
// 4-TC NC matrix on "Pulse-Site 06 v3"'s OWN checkpoints (PC04.x/QC04.x/
// PE04.x/QE04.x) proves two things at once - DRS -> Pulse catalog sync is
// working for a brand-new site version, and the new per-package-per-Work-
// Area WAM model (spec 09) actually lets a scoped CI/EE/QI create and review
// through the full flow, not just save cleanly in User Assignments.
//
// ALL 5 WORK AREA GROUPS RUN FULLY CONCURRENTLY (app owner's explicit ask,
// "these 5 set of CI EE and QI group parallelly ... this will save time") -
// reusing the integration suite's OWN proven engine (loginFlowSessions +
// smoke-rfi-turns/smoke-nc-turns + the resumable flow-tracker), the same one
// IN05/IN06 run, rather than the doc's own single-session turn-by-turn
// engines. Each group opens its own RFI session set (CI/EE/QI), runs the full
// 9-TC matrix, closes, then its own NC session set, runs the full 4-TC
// matrix, closes - and that whole per-group sequence runs in parallel with
// every other group's.
//
// FAILURES ARE TRACKED PER GROUP (one tracker file + one failure-evidence
// directory each, exactly as the integration suite's own trackers do) AND
// SUMMARIZED TOGETHER at matrix-run-<tag>.json, so one group's trouble is
// never lost in another's console output.
//
// CR_MVG_VIEWPORT=desktop|mobile (default desktop) - run desktop first, then
// mobile, as two separate invocations (each gets its own tracker file per
// group, so neither run's TCs or consumed Work Sections collide with the
// other's). Business logic and flow are identical across viewports; only UI
// visibility and some page values differ (same reasoning as the main smoke
// chain's SMOKE_FLOW_STAGES).
//
// Needs 09_wam (every roster user mapped). Run:
//   npx cross-env DRS_ENV=dev PULSE_ENV=dev playwright test --project=chromium tests/specs/cr-multi-vendor-wa/10_rfi_nc_matrix.spec.js --workers=1
//   CR_MVG_VIEWPORT=mobile npx cross-env DRS_ENV=dev PULSE_ENV=dev playwright test --project=chromium tests/specs/cr-multi-vendor-wa/10_rfi_nc_matrix.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const STATE_KEY = stateKey(ENV);
const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;
const RFI_ROLES = ['CI', 'EE', 'QI'];
const NC_ROLES = ['CI', 'EE', 'QI'];
const MAX_RFI_ROUNDS = 10;
const MAX_NC_ROUNDS = 8;
// CR_MVG_VIEWPORT=desktop|mobile (default desktop) - same device descriptor
// the main smoke chain's SMOKE_VIEWPORTS uses (playwright.config.js), so the
// mobile pass gets the real Pixel 7 emulation, not just a resized window.
// defaultBrowserType is part of the device descriptor but not a valid
// context option (same strip the main config/recon specs do).
const VIEWPORT = (process.env.CR_MVG_VIEWPORT || 'desktop').trim().toLowerCase();
if (!['desktop', 'mobile'].includes(VIEWPORT)) {
  throw new Error(`CR_MVG_VIEWPORT must be "desktop" or "mobile", got "${VIEWPORT}"`);
}
const { defaultBrowserType, ...MOBILE_DEVICE } = devices['Pixel 7'];
const VIEWPORT_CONTEXT = VIEWPORT === 'mobile' ? MOBILE_DEVICE : {};
const OUT = path.resolve(__dirname, '../../../drs-explore/cr-mvg');

// A tracker already fully clean (nothing pending, nothing failed) needs no
// session at all - prepareRun() would otherwise throw on it (by design: a
// run that resumes an already-finished tracker would do no work and read as
// a false pass), but a retry across several groups legitimately hits this
// for whichever groups a previous pass already finished cleanly.
function alreadyClean(tracker) {
  const t = tracker.load();
  const entries = Object.entries(t);
  const pendingActors = ['CI', 'EE', 'QI', 'PM', 'EL', 'QL'];
  const pending = pendingActors.some((actor) => tracker.getPendingStepsForActor(t, actor).length > 0);
  const failed = entries.filter(([, tc]) => tc.status === 'failed');
  if (pending || failed.length) return null;
  return entries.filter(([, tc]) => tc.status === 'done');
}

// alreadyClean() is skipped entirely when SMOKE_RESET is set - otherwise a
// requested fresh rerun on an already-fully-done tracker (exactly this
// matrix's normal end state) would silently no-op instead of resetting, since
// "already clean" looks identical to "freshly reset and not yet touched".
// Found live 2026-11-28: a SMOKE_RESET=1 "rerun" finished in 1.0s having done
// nothing at all, reporting the OLD pass back as if it were new.
async function runRfiMatrix(browser, group) {
  const { tracker, tcSet, file } = createSmokeRfiTracker({ profileKey: group.rfiProfile.key, viewport: VIEWPORT });
  if (!process.env.SMOKE_RESET) {
    const clean = alreadyClean(tracker);
    if (clean) {
      console.log(`[${group.workArea}/RFI] already fully done (${clean.length} TC(s)) - nothing to do`);
      return { tcSet, file, done: clean.length, problems: [] };
    }
  }
  prepareRun(tracker);
  const { sessions, close } = await loginFlowSessions(browser, group.rfiUsers, RFI_ROLES, PASSWORD, VIEWPORT_CONTEXT);
  const ctx = makeRfiContext({ profile: group.rfiProfile, tracker, pool: group.rfiProfile.matrix.rfi, viewport: VIEWPORT, users: group.rfiUsers, log: (m) => console.log(`[${group.workArea}/RFI] ${m}`) });
  let roundsRun = 0;
  try {
    for (let round = 1; round <= MAX_RFI_ROUNDS; round += 1) {
      const t = tracker.load();
      if (!RFI_ROLES.some((role) => tracker.getPendingStepsForActor(t, role).length > 0)) break;
      await runRfiCI(sessions.CI.page, ctx);
      await runRfiEE(sessions.EE.page, ctx);
      await runRfiQI(sessions.QI.page, ctx);
      roundsRun = round;
    }
  } finally {
    await close();
  }
  const { done, problems } = printRunSummary(tracker, roundsRun, {
    title: `CR-MVG RFI (${group.workArea} / ${tcSet})`, extraProblems: ctx.problems,
    log: (m) => console.log(`[${group.workArea}/RFI] ${m}`),
  });
  return { tcSet, file, done: done.length, problems };
}

async function runNcMatrix(browser, group) {
  const { tracker, tcSet, file } = createSmokeNcTracker({ profileKey: group.ncProfile.key, viewport: VIEWPORT, creators: ['QI'] });
  if (!process.env.SMOKE_RESET) {
    const clean = alreadyClean(tracker);
    if (clean) {
      console.log(`[${group.workArea}/NC] already fully done (${clean.length} TC(s)) - nothing to do`);
      return { tcSet, file, done: clean.length, problems: [] };
    }
  }
  prepareRun(tracker);
  const { sessions, close } = await loginFlowSessions(browser, group.ncUsers, NC_ROLES, PASSWORD, VIEWPORT_CONTEXT);
  const ctx = makeNcContext({ profile: group.ncProfile, tracker, workArea: group.ncProfile.nc.workArea, viewport: VIEWPORT, users: group.ncUsers, log: (m) => console.log(`[${group.workArea}/NC] ${m}`) });
  let roundsRun = 0;
  try {
    for (let round = 1; round <= MAX_NC_ROUNDS; round += 1) {
      const t = tracker.load();
      if (!NC_ROLES.some((role) => tracker.getPendingStepsForActor(t, role).length > 0)) break;
      await runNcQI(sessions.QI.page, ctx);
      await runNcCI(sessions.CI.page, ctx);
      await runNcEE(sessions.EE.page, ctx);
      roundsRun = round;
    }
  } finally {
    await close();
  }
  const { done, problems } = printRunSummary(tracker, roundsRun, {
    title: `CR-MVG NC (${group.workArea} / ${tcSet})`, extraProblems: ctx.problems,
    log: (m) => console.log(`[${group.workArea}/NC] ${m}`),
  });
  return { tcSet, file, done: done.length, problems };
}

async function runGroup(browser, group) {
  console.log(`\n=== ${group.workArea}: RFI (${group.rfiProfile.rfi.package}/${group.rfiProfile.rfi.activity}) + NC (${group.ncProfile.nc.package}/${group.ncProfile.nc.activity}) ===`);
  const rfi = await runRfiMatrix(browser, group);
  const nc = await runNcMatrix(browser, group);
  return { workArea: group.workArea, rfi, nc };
}

test(`10. the 5-parallel-group RFI (9-TC) + NC (4-TC) matrix on the new catalog (${VIEWPORT})`, async ({ browser }) => {
  test.setTimeout(4 * 60 * 60 * 1000);
  expect(PASSWORD, 'BULK_USER_DEFAULT_PASSWORD must be set in .env').toBeTruthy();

  const project = currentProject(ENV);
  expect(project, `no project recorded for ${STATE_KEY} - run 01_project_setup first`).toBeTruthy();
  const recordedUsers = state.envRecord(STATE_KEY).users || {};
  expect(Object.keys(recordedUsers).length, `no users recorded for ${STATE_KEY} - run 08_users first`).toBeGreaterThan(0);

  // CR_MVG_GROUPS=MVGWA1,MVGWA2 narrows which Work Area groups run (piloting
  // aid before committing all 5 to a full concurrent run); default is all 5.
  const only = process.env.CR_MVG_GROUPS ? process.env.CR_MVG_GROUPS.split(',').map((s) => s.trim()) : null;
  const groups = buildAllGroups(project, recordedUsers).filter((g) => !only || only.includes(g.workArea));
  console.log(`  ${groups.length} group(s): ${groups.map((g) => g.workArea).join(', ')} - running fully concurrently`);

  const settled = await Promise.allSettled(groups.map((g) => runGroup(browser, g)));

  const summary = settled.map((r, i) => (r.status === 'fulfilled'
    ? r.value
    : { workArea: groups[i].workArea, error: String((r.reason && r.reason.message) || r.reason) }));

  fs.mkdirSync(OUT, { recursive: true });
  const summaryPath = path.join(OUT, `matrix-run-${project.tag}-${Date.now()}.json`);
  fs.writeFileSync(summaryPath, JSON.stringify({ project: project.name, tag: project.tag, at: new Date().toISOString(), groups: summary }, null, 2));
  console.log(`\n  matrix run summary: ${summaryPath}`);

  const bar = '='.repeat(72);
  console.log(`\n${bar}\nCR-MVG MATRIX — ALL GROUPS\n${bar}`);
  const allProblems = [];
  for (const g of summary) {
    if (g.error) {
      console.log(`  ${g.workArea}: GROUP ERRORED - ${g.error}`);
      allProblems.push(`${g.workArea}: ${g.error}`);
      continue;
    }
    console.log(`  ${g.workArea}: RFI ${g.rfi.done} done / ${g.rfi.problems.length} problem(s); NC ${g.nc.done} done / ${g.nc.problems.length} problem(s)`);
    for (const p of g.rfi.problems) allProblems.push(`${g.workArea}/RFI: ${p}`);
    for (const p of g.nc.problems) allProblems.push(`${g.workArea}/NC: ${p}`);
  }
  console.log(bar);

  expect(allProblems, `some TC(s) across the 5 groups did not complete cleanly:\n${allProblems.join('\n')}`).toEqual([]);
});
