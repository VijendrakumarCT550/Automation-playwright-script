const { test, expect } = require('@playwright/test');
const {
  fleetFor, PROJECTS, CROSS_CI_WIND_GROUND,
} = require('../utils/reassign-fleet');
const { getProfile } = require('../config/projects');
const { createSessionFactory } = require('../utils/reassign-session');
const { fillPageOne } = require('../utils/rfi-dependency-flow');
const { TYPE, openReassignModal, rfiQueueHas, openAs } = require('../utils/reassign-rfi-ops');
const { openUserManagement, ensureNotMapped, ensureMappedAnyCluster, isMapped } = require('../utils/drs-wam');
const RFIChecklistPage = require('../pages/RFIChecklistPage');
const RFIReviewPage = require('../pages/RFIReviewPage');
const RFICreatePage = require('../pages/RFICreatePage');
const { BasePage } = require('../pages/BasePage');

// ===========================================================================
// DEMAP A USER FROM ONE PROJECT TYPE — does their OTHER mapping, and their
// in-flight work on the demapped one, survive?
// (docs/reassignment-scenarios.md, section 3h) — REDESIGNED 2026-11-25.
// ===========================================================================
// The old version cleared a user from FOUR WAM cells inside one project type
// (two work locations x two packages), a state that does not exist any more —
// CR2 collapsed that to one place grant per project, and 49 (S3a-S3d) already
// covers "demap the record's CI from the one place they hold." What 49 does
// NOT cover, and what the app owner's cross-project focus (2026-11-25) makes
// worth asking separately, is a user mapped to TWO PROJECT TYPES AT ONCE
// (reassign-fleet.js's CROSS_CI, built by 40's second test) losing ONE of
// them.
//
// DEMAPS SOLAR, NOT WIND — reversed from the first draft of this spec.
// CROSS_CI's Wind ground (CROSS_CI_WIND_GROUND, WTG-Khavda/KH 52 — the only
// Khavda work area confirmed to carry a CHOUHAN Service Order) turned out to
// have exactly ONE Work Section for the whole area (same wind one-section-
// per-work-area rule every other wind ground follows), and it was burned by
// two earlier failed attempts at this spec (selecting a Work Section, even
// without submitting, permanently consumes it — see reference_silent_noop_
// landmines memory). Hunting for a second Chouhan-mapped Khavda area would
// cost real exploration time the app owner has repeatedly flagged as scarce
// right now (feedback_wind_ground_minimal_cross_project.md), so this spec
// demaps the DIRECTION that has safe, abundant ground instead: Solar. The
// mechanism under test (does a cross-mapped user's OTHER mapping and
// in-flight work survive losing one of two) is identical either direction.
//
//   D1  CROSS_CI is demapped from Solar only — a rescan confirms Solar is
//       gone but Wind is still held
//   D2  a Solar record CROSS_CI already holds still names them after the
//       demap (CR6 — the snapshot does not react to WAM changes)
//   D3  THE HAZARD: an EE rejects that Solar record, it lands on CROSS_CI
//       anyway, and they can open and resubmit it despite holding no Solar
//       mapping at all
//   D4  the OTHER project's mapping (Wind) was not touched by demapping
//       Solar — checked directly via isMapped(), not by creating a new
//       record (the thing that burned the Wind ground in the first place)
//   D5  the Solar record is still reassignable, so an admin has a way out
//
// Raises its OWN throwaway Solar record rather than drawing from the shared
// pool, so this file has no setup-stage dependency. RESTORES CROSS_CI's Solar
// mapping in afterAll, verified by a rescan. A FILE OF ITS OWN — never run it
// alongside 85 (both touch CROSS_CI's mapping state).
//
// Usage:
//   $env:PULSE_ENV="dev"; $env:DRS_ENV="dev"
//   npx playwright test tests/specs/43_reassign_demap_user_everywhere.spec.js --project=chromium --workers=1
// ===========================================================================
test.describe.configure({ mode: 'serial' });

const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;

let sessions, fleet, ci, ee, qi;
let drsContext, um, ua;
let record;
let demapped = false;
const findings = [];
function note(msg) { findings.push(msg); console.log(`  ${msg}`); }

function solarPlace() {
  return { cluster: PROJECTS.solar.cluster, site: PROJECTS.solar.site, workLocation: PROJECTS.solar.workLocation };
}
function windPlace() {
  return { cluster: CROSS_CI_WIND_GROUND.cluster, site: CROSS_CI_WIND_GROUND.site, workLocation: CROSS_CI_WIND_GROUND.workLocation };
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(15 * 60 * 1000);
  expect(PASSWORD, 'BULK_USER_DEFAULT_PASSWORD must be set in .env').toBeTruthy();
  fleet = fleetFor();
  ci = fleet.CROSS_CI;
  ee = fleet.CROSS_EE;
  qi = fleet.CROSS_QI;
  expect(
    ci && ee && qi && ci.email && ee.email && qi.email,
    'CROSS_CI, CROSS_EE and CROSS_QI must all be in the fleet — run spec 40 first.'
  ).toBeTruthy();

  sessions = createSessionFactory(browser, { log: () => {} });
  ({ context: drsContext, um, ua } = await openUserManagement(browser));
  console.log(
    `\n=== Demap CROSS_CI from Solar only, on ${process.env.BASE_URL} ===\n` +
    `    CI=${ci.name}  *** while this runs, ${ci.name} holds NO Solar mapping ***\n`
  );
});

test.afterAll(async () => {
  if (demapped) {
    try {
      await ensureMappedAnyCluster(ua, { ...ci, role: TYPE.CI }, solarPlace());
      const back = await isMapped(ua, { ...ci, role: TYPE.CI }, solarPlace());
      expect(back, `${ci.name}'s Solar mapping must be restored`).toBe(true);
      note(`RESTORED: ${ci.name} is mapped back on ${solarPlace().workLocation}`);
      // DRS->Pulse SYNC DELAY (feedback_drs_pulse_wam_sync_delay.md): wait so
      // nothing downstream races a not-yet-synced restore.
      await new Promise((r) => setTimeout(r, 120000));
      note(`${ci.name}: waited 2 min for the restored Solar mapping to sync to Pulse`);
    } catch (err) {
      console.log(
        `\n  *** RESTORE FAILED: map "${ci.name}" back BY HAND in DRS User Assignments ` +
        `(role "${TYPE.CI}", ${solarPlace().site} / ${solarPlace().workLocation}). ` +
        `Reason: ${String((err && err.message) || err).split(/\r?\n/)[0]} ***\n`
      );
    }
  }
  console.log('\n--- demap-cross-project findings ---');
  for (const f of findings) console.log(`  ${f}`);
  if (drsContext) await drsContext.close();
  if (sessions) await sessions.close();
});

// --- setup: raise a throwaway Solar record as CROSS_CI ----------------------
test('setup: CROSS_CI raises a Solar record to demap underneath', async () => {
  test.setTimeout(20 * 60 * 1000);
  const page = await sessions.actAs(ci.email, PASSWORD);
  const profile = getProfile(PROJECTS.solar.profileKey);
  const ground = PROJECTS.solar;
  const cp = profile.rfi.checkpointChain[0];
  const data = {
    workLocation: ground.workLocation, workArea: ground.workArea, package: ground.package,
    subPackage: cp.subPackage || profile.rfi.subPackage, activity: cp.activity || profile.rfi.activity,
    subActivity: cp.subActivity, rfiQuantity: profile.rfi.rfiQuantity, unit: profile.rfi.unit,
    subContractor: profile.rfi.subContractor,
    assignees: { EE: ee.name, QI: qi.name },
  };
  const workSection = profile.workSectionGranularity === 'one-per-work-area' ? ground.workArea : null;
  const { rfiCreate } = await fillPageOne(page, data, { name: cp.checkpoint, checklist: cp.checklist }, workSection);
  const outcome = await rfiCreate.clickProceedAndCheckOutcome();
  expect(outcome.proceeded, `setup: could not raise a Solar record for CROSS_CI: ${outcome.toastText}`).toBeTruthy();
  const checklist = new RFIChecklistPage(page);
  await checklist.fillAllObservations('OK - demap-cross-project setup', true);
  await checklist.attachRequiredDocument().catch(() => {});
  await checklist.submitRFI();
  const match = page.url().match(/\/rfi\/([a-f0-9-]+)\/view/i);
  expect(match, `setup: no /view URL after submitting — got ${page.url()}`).toBeTruthy();
  const code = await new BasePage(page).getVisibleCode();
  expect(code, 'setup: the new record needs a real code').toBeTruthy();
  record = { id: match[1], code };
  note(`setup: ${record.code} raised by ${ci.name} on Solar (${ground.workLocation}/${ground.workArea})`);
});

// --- D1 ----------------------------------------------------------------------
test('D1: CROSS_CI is demapped from Solar only — Wind mapping survives', async () => {
  test.setTimeout(15 * 60 * 1000);
  demapped = true;
  const changed = await ensureNotMapped(ua, { ...ci, role: TYPE.CI }, solarPlace());
  note(`D1: demap from Solar (${changed ? 'changed' : 'already unmapped'})`);

  const stillSolar = await isMapped(ua, { ...ci, role: TYPE.CI }, solarPlace());
  expect(stillSolar, `D1: ${ci.name} should hold NO Solar mapping after the demap`).toBe(false);

  const stillWind = await isMapped(ua, { ...ci, role: TYPE.CI }, windPlace());
  expect(stillWind, `D1: ${ci.name}'s WIND mapping must be untouched by demapping Solar only.`).toBe(true);
  note(`D1: PASS — ${ci.name} mapped nowhere on Solar, still mapped on Wind`);

  // DRS->Pulse SYNC DELAY (feedback_drs_pulse_wam_sync_delay.md): wait out the
  // window before D3 logs in as CI and reads their Solar-specific queue state.
  await new Promise((r) => setTimeout(r, 120000));
  note(`${ci.name}: waited 2 min for the Solar demap to sync to Pulse`);
});

// --- D2 ------------------------------------------------------------------------
test('D2: the Solar record still names CROSS_CI after they are demapped there', async () => {
  test.setTimeout(15 * 60 * 1000);
  expect(record, 'setup must have run').toBeTruthy();
  const modal = await openReassignModal(sessions, record.code);
  await modal.selectAssigneeType(TYPE.CI);
  const now = ((await modal.getCurrentAssigneeName()) || '').trim();
  await modal.closeButton.click().catch(() => {});
  expect(
    now,
    `D2: ${record.code}'s CI changed when CROSS_CI was demapped from Solar — "${ci.name}" -> "${now}". ` +
    `A demap that blanks in-flight records orphans live work.`
  ).toBe(ci.name);
  note(`D2: PASS — ${record.code} still names "${now}"`);
});

// --- D3 ------------------------------------------------------------------------
test('D3: a rejection still reaches CROSS_CI, who can open and resubmit despite holding no Solar mapping', async () => {
  test.setTimeout(30 * 60 * 1000);
  expect(record, 'setup must have run').toBeTruthy();

  const withCi = await rfiQueueHas(sessions, ci, record.code);
  if (!withCi.present) {
    const page = await openAs(sessions, ee, record.code, 'D3 / EE rejects');
    await new RFIReviewPage(page).rejectFromFirstPage('Demap-cross-project — rejected while the CI holds no Solar mapping');
    note(`D3: EE ${ee.name} rejected ${record.code}`);
    const reached = await rfiQueueHas(sessions, ci, record.code);
    expect(
      reached.present,
      `D3: STRANDED — ${record.code} was rejected back to ${ci.name}, who holds no Solar mapping, and ` +
      `it is not in their queue (${reached.rows} rows).`
    ).toBeTruthy();
  }
  note(`D3: ${record.code} reached ${ci.name}, who holds no Solar mapping at all`);

  const page = await openAs(sessions, ci, record.code, 'D3 / unmapped-on-Solar CI resubmits');
  if (!page.url().includes('/re-submit')) {
    const button = page.getByRole('button', { name: /resubmit|edit/i }).first();
    await button.waitFor({ state: 'visible', timeout: 20000 });
    await button.click();
    await page.waitForLoadState('networkidle').catch(() => {});
  }
  expect(page.url(), `D3: expected the resubmit form, got ${page.url()}`).toContain('/re-submit');

  const create = new RFICreatePage(page);
  const values = await create.readFirstPageValues();
  for (const field of ['workLocation', 'workArea', 'package', 'activity']) {
    expect(
      values[field] && !/^select\b/i.test(values[field]),
      `D3: with Solar demapped, the resubmit form's "${field}" reads ${JSON.stringify(values[field])} — ` +
      `nobody could resubmit ${record.code}.`
    ).toBeTruthy();
  }
  note(`D3: PASS — ${ci.name}, mapped nowhere on Solar, can see ${record.code}'s resubmit form fully populated`);
});

// --- D4 ------------------------------------------------------------------------
// Checked directly via isMapped(), not by creating a new Wind record — that is
// exactly the ground this file's header explains is unavailable right now.
test('D4: CROSS_CI\'s WIND mapping was not touched by demapping Solar', async () => {
  test.setTimeout(10 * 60 * 1000);
  const stillWind = await isMapped(ua, { ...ci, role: TYPE.CI }, windPlace());
  expect(
    stillWind,
    `D4: ${ci.name}'s Wind mapping should be untouched by demapping Solar only, but isMapped() now reads false.`
  ).toBe(true);
  note(`D4: PASS — ${ci.name}'s Wind mapping is intact after losing their Solar mapping`);
});

// --- D5 ------------------------------------------------------------------------
test('D5: the Solar record is still reassignable while CROSS_CI holds no Solar mapping', async () => {
  test.setTimeout(15 * 60 * 1000);
  expect(record, 'setup must have run').toBeTruthy();
  const modal = await openReassignModal(sessions, record.code);
  await modal.selectAssigneeType(TYPE.CI);
  const offered = await modal.getEligibleAssigneeNames();
  await modal.closeButton.click().catch(() => {});
  expect(
    offered.length,
    `D5: with CROSS_CI demapped from Solar, ${record.code}'s "Assign to" list is EMPTY — no way out.`
  ).toBeGreaterThan(0);
  note(`D5: PASS — ${offered.length} CI candidates still offered`);
});
