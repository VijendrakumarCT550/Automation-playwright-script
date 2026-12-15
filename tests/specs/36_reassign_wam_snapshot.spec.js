const { test, expect } = require('@playwright/test');
const { getProfile } = require('../config/projects');
const { fleetFor, PROJECTS } = require('../utils/reassign-fleet');
const { claimRecord } = require('../utils/reassign-records');
const { createSessionFactory } = require('../utils/reassign-session');
const { fillPageOne } = require('../utils/rfi-dependency-flow');
const ReassignPage = require('../pages/ReassignPage');
const RFIChecklistPage = require('../pages/RFIChecklistPage');

// ===========================================================================
// FAMILY S — WAM CHANGES vs THE FROZEN SNAPSHOT (CR6)
// (docs/reassignment-scenarios.md, Family S; docs/cr-drs-user-management-and-
// assignment-model.md CR6 — "the selected assignees are stored on the
// record... not recalculated from the current mappings")
// ===========================================================================
// REDESIGNED 2026-11-25. The old version REMAPPED the work area's CI mid-test
// (Admin's old Pulse WAM dialog, single-assignee rows that EVICTED whoever
// held them) and had to carefully RESTORE it afterward or break every later
// spec. CR3 (2026-11-25-era CR set) removes the eviction entirely — "many
// users of the same role can share a Work Area" — so there is nothing to
// remap or restore any more: CI_1 and CI_2 are BOTH already WAM-mapped to the
// SAME ground from spec 40, simultaneously, permanently. That is a cleaner
// setup for exactly this rule, not a workaround for it:
//
//   S1  a record CI_1 created keeps showing CI_1, even though CI_2 is ALSO
//       mapped there the whole time — the record's assignee does not
//       recompute from "who is WAM-eligible now", it is what CR6 stored
//   S2  CI_2 raising their OWN record trivially carries CI_2 (not "the
//       mapping took" - that was spec 40's own job to prove - but "a
//       candidate CAN create", the control that makes S1 meaningful: if CI_2
//       could not create at all, S1 would be vacuously true)
//   S4  an explicit reassignment DOES move the old record — reassignment is
//       the only path that migrates one, WAM membership alone is not
//
// S3 (demap entirely) is still deliberately NOT here — see spec 55, which
// covers the demap direction on its own ground, so a mid-run failure here
// never leaves this spec's ground CI-less.
//
// Usage:
//   $env:PULSE_ENV="dev"; $env:DRS_ENV="dev"
//   npx playwright test tests/specs/36_reassign_wam_snapshot.spec.js --project=chromium --workers=1
// ===========================================================================
test.describe.configure({ mode: 'serial' });

const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;
const RFI_PENDING_OTHERS = '/my-tasks/rfi/list/pending-with-others';
const CI_ROLE = 'Contractor Incharge';

let sessions, fleet;
const findings = [];

function note(msg) {
  findings.push(msg);
  console.log(`  ${msg}`);
}

function member(project, roleKey, n) {
  return fleet[`${project.toUpperCase()}_${roleKey}_${n}`];
}

function baseDataFor(project, index = 0) {
  const profile = getProfile(PROJECTS[project].profileKey);
  const ground = PROJECTS[project];
  const cp = profile.rfi.checkpointChain[index];
  const data = {
    workLocation: ground.workLocation,
    workArea: ground.workArea,
    package: ground.package,
    subPackage: cp.subPackage || profile.rfi.subPackage,
    activity: cp.activity || profile.rfi.activity,
    subActivity: cp.subActivity,
    rfiQuantity: profile.rfi.rfiQuantity,
    unit: profile.rfi.unit,
    subContractor: profile.rfi.subContractor,
    assignees: { EE: member(project, 'EE', 1).name, QI: member(project, 'QI', 1).name },
  };
  const workSection = profile.workSectionGranularity === 'one-per-work-area' ? ground.workArea : null;
  return { data, checkpoint: { name: cp.checkpoint, checklist: cp.checklist }, workSection };
}

async function readRecordCi(code) {
  const page = sessions.current();
  await page.goto(`${process.env.BASE_URL}${RFI_PENDING_OTHERS}`);
  await page.waitForLoadState('networkidle').catch(() => {});

  const reassign = new ReassignPage(page);
  await reassign.waitForGrid();
  const row = await reassign.scrollToRowById(code);

  const col = await reassign.resolveColumnIndexByHeader([CI_ROLE, 'Contractor In-Charge']);
  const cell = await reassign.scrollUntilColumnVisible(row, col);
  return (await cell.innerText()).replace(/\s+/g, ' ').trim();
}

test.beforeAll(async ({ browser }) => {
  expect(PASSWORD, 'BULK_USER_DEFAULT_PASSWORD must be set in .env').toBeTruthy();
  fleet = fleetFor();
  sessions = createSessionFactory(browser);
  console.log(`\n=== Family S — the frozen snapshot (CR6), cross-project, on ${process.env.BASE_URL} ===\n`);
});

test.afterAll(async () => {
  console.log('\n--- Family S findings ---');
  for (const f of findings) console.log(`  ${f}`);
  if (sessions) await sessions.close();
});

// SOLAR ONLY — WIND_S_SNAPSHOT (42's first-run batch) was found unreachable in
// Admin's "pending with others" grid when this spec ran live (2026-11-25),
// unexplained; not worth more time right now per the app owner's time-budget
// guidance (deep families run Solar-only).
for (const project of ['solar']) {
  // --- S1: the in-flight record keeps its ORIGINAL CI -----------------------
  test(`S1 (${project}): a record keeps its creator's CI even though another CI is ALSO WAM-mapped there`, async () => {
    test.setTimeout(10 * 60 * 1000);
    const record = claimRecord('rfi', `${project.toUpperCase()}_S_SNAPSHOT`);
    const ci1 = member(project, 'CI', 1);
    const ci2 = member(project, 'CI', 2);
    expect(ci1 && ci2, `${project} CI_1 and CI_2 must both be in the fleet`).toBeTruthy();

    await sessions.actAsAdmin();
    const current = await readRecordCi(record.code);
    note(`S1 (${project}): ${record.code} carries CI "${current}" (CI_1=${ci1.name}, CI_2=${ci2.name} both WAM-mapped there)`);
    expect(
      current,
      `S1 (${project}): the record's CI does not match its creator. Assignees are stored on the ` +
      `record at creation (CR6) and never recomputed from current WAM membership — if the app ` +
      `instead re-derived "the CI of this area" live, it would show ambiguously or follow whichever ` +
      `candidate it picked last, not stay fixed.`
    ).toBe(ci1.name);
    note(`S1 (${project}): PASS — stays "${current}" regardless of CI_2 also being eligible there`);
  });

  // --- S2: the OTHER candidate can independently create its own record ------
  test(`S2 (${project}): the other WAM-mapped CI can independently raise its own record`, async () => {
    test.setTimeout(10 * 60 * 1000);
    const ci2 = member(project, 'CI', 2);
    const profile = getProfile(PROJECTS[project].profileKey);
    const chainLen = profile.rfi.checkpointChain.length;

    const page = await sessions.actAs(ci2.email, PASSWORD);
    let rfiId = null;
    let lastErr = null;
    for (let index = 0; index < chainLen && !rfiId; index += 1) {
      const { data, checkpoint, workSection } = baseDataFor(project, index);
      try {
        const { rfiCreate } = await fillPageOne(page, data, checkpoint, workSection);
        const outcome = await rfiCreate.clickProceedAndCheckOutcome();
        if (!outcome.proceeded) throw new Error(`blocked at Proceed: ${outcome.toastText}`);
        const checklist = new RFIChecklistPage(page);
        await checklist.fillAllObservations('OK - as per standard', true);
        await checklist.attachRequiredDocument();
        await checklist.submitRFI();
        const match = page.url().match(/\/rfi\/([a-f0-9-]+)\/view/i);
        if (!match) throw new Error(`could not read an RFI id: ${page.url()}`);
        rfiId = match[1];
      } catch (err) {
        lastErr = err;
        if (!(err && err.workSectionNotFound)) throw err;
      }
    }
    expect(rfiId, `S2 (${project}): CI_2 (${ci2.name}) could not raise an RFI — ${lastErr && lastErr.message}. ` +
      `If this CI is not actually WAM-mapped here, S1's result is meaningless: it would show CI_1 ` +
      `whether or not WAM membership drives the record's assignee.`).toBeTruthy();
    note(`S2 (${project}): PASS — ${ci2.name} independently raised an RFI (${rfiId}) on the same ground`);
  });

  // --- S4: an explicit reassignment DOES move it -----------------------------
  test(`S4 (${project}): reassigning explicitly moves the record — the only path that does`, async () => {
    test.setTimeout(10 * 60 * 1000);
    const record = claimRecord('rfi', `${project.toUpperCase()}_S_SNAPSHOT`);
    const ci1 = member(project, 'CI', 1);
    const ci2 = member(project, 'CI', 2);

    await sessions.actAsAdmin();
    const page = sessions.current();
    await page.goto(`${process.env.BASE_URL}${RFI_PENDING_OTHERS}`);
    await page.waitForLoadState('networkidle').catch(() => {});

    const reassign = new ReassignPage(page);
    await reassign.waitForGrid();
    const row = await reassign.scrollToRowById(record.code);
    await reassign.openReassign(row);
    await reassign.selectAssigneeType(CI_ROLE);
    const before = (await reassign.getCurrentAssigneeName() || '').trim();
    const target = before === ci2.name ? ci1 : ci2;
    await reassign.selectNewAssignee(target.name);
    await reassign.submitAssignUser();

    const after = await readRecordCi(record.code);
    expect(
      after,
      `S4 (${project}): the explicit reassignment did not take — ${record.code} still shows "${after}" ` +
      `rather than "${target.name}". If WAM membership alone does not migrate a record (S1) and ` +
      `reassignment does not either, nothing does, and the record is stuck with its original ` +
      `assignee forever.`
    ).toBe(target.name);
    note(`S4 (${project}): PASS — ${record.code} moved "${before}" -> "${after}" by explicit reassignment`);
  });
}
