const path = require('path');
const { test, expect } = require('@playwright/test');
const { createFlowTracker } = require('../utils/flow-tracker');
const { makeNcContext, runCITurn, runEETurn, runQITurn } = require('../utils/smoke-nc-turns');
const NCCreatePage = require('../pages/NCCreatePage');
const catState = require('./cat-state');
const CAT = require('./cat-data');
const { ENV, assignees, loginFreshRoleSession } = require('./cat-flow-users');

// ===========================================================================
// Catalog-Release — 11. NC GROUND BATCH, WA01-08, FROZEN AT EACH STATUS.
//
// Second half of the record-status ground (app owner's own ordering: all RFI
// first - CAT10 - THEN all NC). Same design and sizing as CAT10's RFI batch
// (app owner, 2026-12-15: "Records frozen at each status", "keep at least
// two RFI at each stage" / "same for NC"), reusing the SAME proven engine
// shape (tests/utils/smoke-nc-turns.js + flow-tracker.js) with custom,
// MINIMAL per-status seeds instead of the 4-TC canonical matrix:
//
//   pending   steps: []                                    -> QI creates,
//             never responded; QI's create turn is implicit (not itself a
//             steps[] entry - a TC with no ncId is always the create
//             actor's turn), so an empty array freezes it right there,
//             "Pending with CI" for a response.
//   rejected  steps: [{actor:'CI',action:'respond'},{actor:'EE',action:'reject'}]
//             -> CI responds once, EE rejects once, nothing resubmits it -
//             left "open/actionable" for CI, same choice as RFI's rejected
//             ground.
//   approved  steps: [...respond, EE approve, QI approve] -> driven all the
//             way through, final state Approved.
//   draft     NOT part of this engine (NC has no "create-but-never-submit"
//             step shape either) - built separately via
//             NCCreatePage.fillForm + clickSaveDraft (the same mechanism
//             32_nc_draft_autosave.spec.js proved), by the QI session since
//             QI is who creates an NC.
//
// NC differs from RFI in ways that SIMPLIFY this ground (confirmed by
// smoke-nc-turns.js's own header): QI creates (not CI), there is only ONE
// reject mechanism (no P1/P2 split), and - the big one - NO WORK SECTION
// CONSUMPTION, so there is no pool/exclusion bookkeeping at all: `workArea`
// is a single value, not a list to fall back across.
//
// GROUND: Civil package, the dedicated vendor (CAT.vendor.name), activity/
// sub-activity "<code>.1"/"<code>.1.1" of each Work Area's own mapped
// catalog - same code resolution CAT10 uses (CAT01's build for WA01/02/05/
// 06, CAT02's for WA03/04/07/08). One Work Area at a time, split into the
// SAME parallel groups as CAT10 (own CI/EE/QI session triple per group,
// running concurrently) - this ground's whole point (CAT07) is one CI/EE/QI
// able to act across every WA01-08.
//
// Needs CAT10 to have run first conceptually (ordering), but has no file
// dependency on it - this spec only needs CAT01/CAT02 (catalogs), CAT04
// (Work Areas + workLocation), CAT05 (WA01-08 pinned), CAT06/CAT07/CAT08/
// CAT09 (users, vendor, SO, SO Configuration all green).
//
// Run:
//   npx cross-env DRS_ENV=dev playwright test --project=catalog-release tests/Catalog-Release/CAT11_nc_ground.spec.js --workers=1
// ===========================================================================

test.describe.configure({ mode: 'serial' });

const WORK_AREAS = ['WA01', 'WA02', 'WA03', 'WA04', 'WA05', 'WA06', 'WA07', 'WA08'];
const PER_STATUS = 2;

function catalogCodeFor(run, workArea) {
  const kind = CAT.workAreaCatalogMap[workArea];
  const rec = kind === 'all-site' ? run.allSiteCatalog : kind === 'site' ? run.siteCatalog : null;
  if (!rec || !rec.codes) throw new Error(`${workArea}: no locked catalog recorded (kind "${kind}") - run CAT01/CAT02 first`);
  return rec.codes.Civil[0]; // e.g. "PC07" / "PC08"
}

function ncFormFor(run, workArea) {
  const code = catalogCodeFor(run, workArea);
  return {
    workLocation: run.workLocation,
    workArea,
    package: 'Civil',
    vendorName: CAT.vendor.name,
    activity: `${code}.1 Activity`,
    subActivity: `${code}.1.1 Sub Activity`,
    workSectionCount: 1,
    ncQuantity: 1,
    unit: 'Per Unit',
    defectType: '__first__',
    category: 'Critical',
    targetDateClosureDays: 14,
  };
}

function seedFor(workArea) {
  const seed = {};
  for (let i = 1; i <= PER_STATUS; i += 1) {
    seed[`${workArea}-PENDING-${i}`] = {
      ncId: null, ncCode: null, currentStepIndex: 0, currentVersion: 'V1', status: 'pending', steps: [],
    };
    seed[`${workArea}-REJECTED-${i}`] = {
      ncId: null, ncCode: null, currentStepIndex: 0, currentVersion: 'V1', status: 'pending',
      steps: [{ actor: 'CI', action: 'respond' }, { actor: 'EE', action: 'reject' }],
    };
    seed[`${workArea}-APPROVED-${i}`] = {
      ncId: null, ncCode: null, currentStepIndex: 0, currentVersion: 'V1', status: 'pending',
      steps: [{ actor: 'CI', action: 'respond' }, { actor: 'EE', action: 'approve' }, { actor: 'QI', action: 'approve' }],
    };
  }
  return seed;
}

// Scoped by SITE, not just Work Area - same gap and fix as CAT10's own
// makeTracker (app owner, 2026-12-15: caught before any second full run).
function makeTracker(site, workArea) {
  const trackerPath = path.join(__dirname, '..', 'fixtures', 'drs', `cat-nc-ground-tracker-${site}-${workArea}.json`);
  return createFlowTracker({
    trackerPath, seed: seedFor(workArea), idField: 'ncId', codeField: 'ncCode', createActor: 'QI',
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
    await runQITurn(sessions.QI.page, sessions.QI.ctx);
    await runCITurn(sessions.CI.page, sessions.CI.ctx);
    await runEETurn(sessions.EE.page, sessions.EE.ctx);
  }

  const finalTracker = tracker.load();
  const failed = Object.entries(finalTracker).filter(([, tc]) => tc.status === 'failed');
  for (const [id, tc] of failed) {
    console.log(`  !! ${id} FAILED at step ${tc.currentStepIndex + 1}/${tc.steps.length}: ${tc.failureReason}`);
  }
  console.log(`[${label}] done after ${round - 1} round(s): ${Object.keys(finalTracker).length} TC(s), ${failed.length} failed.`);
  return { finalTracker, failed };
}

// Same two-group parallel-worker split as CAT10 (app owner, 2026-12-15).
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
    for (const workArea of groupWorkAreas) {
      const form = ncFormFor(run, workArea);
      const names = { CI: assignees(['CI']).CI, EE: assignees(['EE']).EE, QI: assignees(['QI']).QI };

      // ---- draft batch for this Work Area (QI only - QI is who creates an NC) ----
      for (let i = 1; i <= PER_STATUS; i += 1) {
        const create = new NCCreatePage(qi.page);
        await create.goto();
        await create.clickCreateNC();
        await create.fillForm({
          ...form,
          assignees: { CI: names.CI, EE: names.EE },
          ncDescription: `Automated Catalog-Release draft NC - ${workArea}-DRAFT-${i}`,
          capturePhoto: false,
        });
        await create.clickSaveDraft();
        console.log(`[${label}] NC draft ${i}/${PER_STATUS} on ${workArea}: saved`);
      }

      // ---- pending / rejected / approved batch for this Work Area ----
      const tracker = makeTracker(run.site, workArea);
      const ctx = makeNcContext({
        profile: { key: 'cat-release-nc', nc: form },
        tracker,
        workArea,
        users: { CI: { name: names.CI }, EE: { name: names.EE }, QI: { name: names.QI } },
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

test('CAT11. NC ground: at least 2 records per status (draft/pending/rejected/approved), WA01-08', async ({ browser }) => {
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
    ncGround: { workAreas: WORK_AREAS, perStatus: PER_STATUS, builtAt: new Date().toISOString() },
  });
});
