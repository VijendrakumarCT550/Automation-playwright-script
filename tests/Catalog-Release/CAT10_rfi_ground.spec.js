const path = require('path');
const { test, expect } = require('@playwright/test');
const { createFlowTracker } = require('../utils/flow-tracker');
const { makeRfiContext, runCITurn, runEETurn, runQITurn } = require('../utils/smoke-rfi-turns');
const MyTasksPage = require('../pages/MyTasksPage');
const RFICreatePage = require('../pages/RFICreatePage');
const catState = require('./cat-state');
const CAT = require('./cat-data');
const { ENV, assignees, loginFreshRoleSession, loginAsRole } = require('./cat-flow-users');

// ===========================================================================
// Catalog-Release — 10. RFI GROUND BATCH, WA01-08, FROZEN AT EACH STATUS.
//
// Builds AT LEAST 2 RFI records per status (draft / pending / rejected /
// approved) on every one of WA01-08 (app owner, 2026-12-15: "Records frozen
// at each status" + "keep at least two RFI at each stage") — NOT the full
// round-robin matrix the regression/smoke suites run (that engine always
// drives every TC to a final, mostly-Approved state; it cannot leave one
// genuinely stuck mid-flow). Reuses the SAME proven engine
// (tests/utils/smoke-rfi-turns.js + flow-tracker.js) with custom, MINIMAL
// per-status seeds instead of the 9-TC canonical matrix:
//   pending   steps: []                                   -> created, never
//             reviewed; CI's own create turn is implicit (not a steps[]
//             entry), so an empty array freezes it right there.
//   rejected  steps: [{actor:'EE', action:'reject', page:'P1'}] -> EE rejects
//             once and nothing resubmits it — left "open/actionable" for CI
//             (app owner's own choice), exactly the real app state after a
//             reject.
//   approved  steps: [{actor:'EE',action:'approve'},{actor:'QI',action:'approve'}]
//             -> driven all the way through, final state Approved.
//   draft     NOT part of this engine at all (confirmed: tracker-utils.js's
//             SEED_TRACKER has no "create-but-never-submit" step shape) —
//             built separately below via RFICreatePage.fillForm +
//             clickSaveDraft, same mechanism PDS12_rfi_draft_autosave.spec.js
//             proved.
//
// `pool` (makeRfiContext's third field, forwarded into walkAndCreateRfi) is
// just the ordered list of Work Areas one call may try — confirmed by
// reading rfi-smoke-walk.js's own `for (const workArea of pool)` loop. Every
// one of our Work Areas is itself exhaustion-proof (500 Work Sections each,
// many-per-work-area), so a single-element pool (`[workArea]`) is all any
// one call ever needs; no fallback area is required.
//
// GROUND: Civil package only, catalog checkpoint "a" of each Work Area's own
// mapped catalog (CAT01's "All sites" build for WA01/02/05/06, CAT02's
// site-specific build for WA03/04/07/08) — checkpoint "a" binds "Micro Pile
// Checklist" by default (pc-data.js's CHECKLIST map), matching every other
// suite's RFI ground. One Work Area at a time, SAME 3 sessions (CI/EE/QI)
// reused throughout — this ground's whole point (CAT07) is that one
// CI/EE/QI can act across every WA01-08, so there is no per-area login cost.
//
// Needs CAT01/CAT02 (catalogs locked), CAT04 (Work Areas + workLocation),
// CAT05 (WA01-08 pinned), CAT06/CAT07/CAT08/CAT09 (users, vendor, SO, SO
// Configuration all green) before this can create a single RFI.
//
// Run:
//   npx cross-env DRS_ENV=dev playwright test --project=catalog-release tests/Catalog-Release/CAT10_rfi_ground.spec.js --workers=1
// ===========================================================================

test.describe.configure({ mode: 'serial' });

const WORK_AREAS = ['WA01', 'WA02', 'WA03', 'WA04', 'WA05', 'WA06', 'WA07', 'WA08'];
const PER_STATUS = 2;
const OBSERVATION_VALUE = 'OK - as per standard (catalog-release ground)';

function catalogCodeFor(run, workArea) {
  const kind = CAT.workAreaCatalogMap[workArea];
  const rec = kind === 'all-site' ? run.allSiteCatalog : kind === 'site' ? run.siteCatalog : null;
  if (!rec || !rec.codes) throw new Error(`${workArea}: no locked catalog recorded (kind "${kind}") - run CAT01/CAT02 first`);
  return rec.codes.Civil[0]; // e.g. "PC07" / "PC08"
}

function rfiFormFor(run, workArea) {
  const code = catalogCodeFor(run, workArea);
  return {
    workLocation: run.workLocation,
    workArea,
    package: 'Civil',
    subPackage: `${code} Sub Package`,
    activity: `${code}.1 Activity`,
    subActivity: `${code}.1.1 Sub Activity`,
    rfiQuantity: null,
    unit: null,
    subContractor: null,
    observationValue: OBSERVATION_VALUE,
    checkpointChain: [{
      code: 'a',
      checkpoint: `${code}.1.1 Checkpoint a`,
      subActivity: `${code}.1.1 Sub Activity`,
      checklist: 'Micro Pile Checklist',
    }],
  };
}

function seedFor(workArea) {
  const seed = {};
  for (let i = 1; i <= PER_STATUS; i += 1) {
    seed[`${workArea}-PENDING-${i}`] = {
      rfiId: null, rfiCode: null, currentStepIndex: 0, currentVersion: 'V1', status: 'pending', steps: [],
    };
    seed[`${workArea}-REJECTED-${i}`] = {
      rfiId: null, rfiCode: null, currentStepIndex: 0, currentVersion: 'V1', status: 'pending',
      steps: [{ actor: 'EE', action: 'reject', page: 'P1' }],
    };
    seed[`${workArea}-APPROVED-${i}`] = {
      rfiId: null, rfiCode: null, currentStepIndex: 0, currentVersion: 'V1', status: 'pending',
      steps: [{ actor: 'EE', action: 'approve' }, { actor: 'QI', action: 'approve' }],
    };
  }
  return seed;
}

// Scoped by SITE, not just Work Area (app owner, 2026-12-15, catching the
// gap before a second full run: CAT04 creates WA01-WA16 fresh under EVERY
// new site, so a tracker file keyed on Work Area name alone would read a
// PRIOR run's leftover ids/codes for "WA01" and try to resume/review records
// that belong to a different site's (already locked, unrelated) catalog.
function makeTracker(site, workArea) {
  const trackerPath = path.join(__dirname, '..', 'fixtures', 'drs', `cat-rfi-ground-tracker-${site}-${workArea}.json`);
  return createFlowTracker({
    trackerPath, seed: seedFor(workArea), idField: 'rfiId', codeField: 'rfiCode', createActor: 'CI',
    seedIfMissing: true,
  });
}

async function runToCompletion(label, tracker, sessions) {
  const MAX_ROUNDS = 6;
  let round = 0;
  for (round = 1; round <= MAX_ROUNDS; round += 1) {
    const current = tracker.load();
    const stillPending = ['CI', 'EE', 'QI'].some(
      (actor) => tracker.getPendingStepsForActor(current, actor).length > 0
    );
    if (!stillPending) break;

    console.log(`--- [${label}] round ${round} ---`);
    await runCITurn(sessions.CI.page, sessions.CI.ctx);
    await runEETurn(sessions.EE.page, sessions.EE.ctx);
    await runQITurn(sessions.QI.page, sessions.QI.ctx);
  }

  const finalTracker = tracker.load();
  const failed = Object.entries(finalTracker).filter(([, tc]) => tc.status === 'failed');
  for (const [id, tc] of failed) {
    console.log(`  !! ${id} FAILED at step ${tc.currentStepIndex + 1}/${tc.steps.length}: ${tc.failureReason}`);
  }
  console.log(`[${label}] done after ${round - 1} round(s): ${Object.keys(finalTracker).length} TC(s), ${failed.length} failed.`);
  return { finalTracker, failed };
}

// Splits WORK_AREAS into N roughly-even groups, each driven by its OWN
// CI/EE/QI session triple running CONCURRENTLY with the other groups (app
// owner, 2026-12-15, pointing out the earlier version logged all 3 sessions
// in parallel but then looped every Work Area through that ONE triple
// serially - no different in wall-clock terms from a single session. Same
// parallel-worker model already authorized and proven for CAT01/CAT02's
// catalog builds).
const GROUP_COUNT = 2;
function splitIntoGroups(items, n) {
  const size = Math.ceil(items.length / n);
  const groups = [];
  for (let i = 0; i < items.length; i += size) groups.push(items.slice(i, i + size));
  return groups;
}

async function runGroup(browser, run, groupWorkAreas, label) {
  const results = await Promise.allSettled(
    ['CI', 'EE', 'QI'].map((role) => loginFreshRoleSession(browser, role, {}))
  );
  const bad = results.map((r, i) => ({ role: ['CI', 'EE', 'QI'][i], r })).filter(({ r }) => r.status === 'rejected');
  if (bad.length) throw new Error(`[${label}] login failed for: ${bad.map((b) => `${b.role} (${b.r.reason.message})`).join('; ')}`);
  const [ci, ee, qi] = results.map((r) => r.value);

  const allFailed = [];
  try {
    const myTasks = new MyTasksPage(ci.page);

    for (const workArea of groupWorkAreas) {
      const form = rfiFormFor(run, workArea);
      const cp = form.checkpointChain[0];

      // ---- draft batch for this Work Area (CI only, no tracker) ----
      for (let i = 1; i <= PER_STATUS; i += 1) {
        await ci.page.goto(`${process.env.BASE_URL}/my-tasks`);
        await myTasks.waitForLoad();
        await myTasks.clickCreateRFI();
        const rfiCreate = new RFICreatePage(ci.page);
        await rfiCreate.fillForm({
          workLocation: form.workLocation,
          workArea: form.workArea,
          package: form.package,
          subPackage: form.subPackage,
          activity: form.activity,
          subActivity: form.subActivity,
          assignees: assignees(['EE', 'QI']),
          inspectionCheckpoint: cp.checkpoint,
          inspectionChecklist: cp.checklist,
          workSection: '__skip__',
        });
        await rfiCreate.clickSaveDraft();
        console.log(`[${label}] draft ${i}/${PER_STATUS} on ${workArea}: saved`);
      }

      // ---- pending / rejected / approved batch for this Work Area ----
      const tracker = makeTracker(run.site, workArea);
      const ctx = makeRfiContext({
        profile: { rfi: form, workSectionGranularity: 'many-per-work-area' },
        tracker,
        pool: [workArea],
        users: { EE: { name: assignees(['EE']).EE }, QI: { name: assignees(['QI']).QI } },
        log: (m) => console.log(`[${label}/${workArea}] ${m}`),
      });
      const sessions = {
        CI: { page: ci.page, ctx },
        EE: { page: ee.page, ctx },
        QI: { page: qi.page, ctx },
      };

      const { failed } = await runToCompletion(`${label}/${workArea}`, tracker, sessions);
      allFailed.push(...failed.map(([id]) => `${workArea}/${id}`));
    }
  } finally {
    await Promise.all([
      ci.context.close().catch(() => {}),
      ee.context.close().catch(() => {}),
      qi.context.close().catch(() => {}),
    ]);
  }
  return allFailed;
}

test('CAT10. RFI ground: at least 2 records per status (draft/pending/rejected/approved), WA01-08', async ({ browser }) => {
  test.setTimeout(90 * 60 * 1000);

  const run = catState.currentRun(ENV);
  expect(run, 'no Catalog-Release run recorded - run CAT00 first').toBeTruthy();
  expect(run.workLocation, 'no Work Location recorded - run CAT04 first').toBeTruthy();

  const groups = splitIntoGroups(WORK_AREAS, GROUP_COUNT);
  const groupResults = await Promise.all(
    groups.map((g, i) => runGroup(browser, run, g, `G${i + 1}`))
  );
  const allFailed = groupResults.flat();

  expect(allFailed, `some TCs failed - see tracker file(s) for detail: ${allFailed.join(', ')}`).toEqual([]);

  catState.patchCurrentRun(ENV, {
    rfiGround: { workAreas: WORK_AREAS, perStatus: PER_STATUS, builtAt: new Date().toISOString() },
  });
});
