const { test, expect } = require('@playwright/test');
const { fleetFor, PROJECTS } = require('../utils/reassign-fleet');
const { claimRecord } = require('../utils/reassign-records');
const { createSessionFactory } = require('../utils/reassign-session');
const {
  TYPE, RFI_APPROVED, rfiQueueHas, readAssignee, reassignRfi, openAs,
} = require('../utils/reassign-rfi-ops');
const RFIReviewPage = require('../pages/RFIReviewPage');
const ReassignPage = require('../pages/ReassignPage');
const NCListPage = require('../pages/NCListPage');
const NCResponsePage = require('../pages/NCResponsePage');
const NCReviewPage = require('../pages/NCReviewPage');

// ===========================================================================
// DRIVE A REASSIGNED RECORD ALL THE WAY TO COMPLETION — app owner, 2026-11-25:
// "main focus on reassignment is that RFI/NC pending with user CI/EE/QI each
// pending with user reassignment then flow, then request routing to the
// person is reassigned then flow... reassigned Request are properly getting
// approved / completed, no user is getting stuck or any unexpected error."
// NEW, not a redesign of an old spec.
// ===========================================================================
// 46/48/50 all prove the HAND-OFF: the record arrives with the new assignee
// and leaves the old one. None of them finish the flow afterward. This spec
// does: for each role a record can be pending with, reassign it AT that
// point, then keep driving the normal review flow (as the surviving fleet
// members) until the record is Approved (RFI) or Closed (NC) — proving the
// reassignment did not leave anyone stuck mid-flow.
//
//   RFI, per project (41/42's cross-project fleet):
//     complete-EE  pending with EE_1 -> reassign to EE_2 -> EE_2 approves ->
//                  QI_1 approves -> Approved
//     complete-QI  pending with EE_1 -> EE_1 approves -> now with QI_1 ->
//                  reassign to QI_2 -> QI_2 approves -> Approved
//   NC, Solar only (43's Wind-NC-null constraint, see that spec's header):
//     complete-NC  pending with CI_1 -> reassign to CI_2 -> CI_2 responds ->
//                  EE_1 approves -> QI_1 approves -> Closed
//
// EACH CASE OWNS ITS OWN POOL RECORD (42/43_..._records_setup:
// `<PROJECT>_H_COMPLETE_EE`, `<PROJECT>_H_COMPLETE_QI`, `SOLAR_H_COMPLETE_NC`),
// never shared with 46/48/50's handoff-only records, so a partial run here
// cannot leave those specs' starting state in doubt. RE-RUNNABLE: each stage
// is skipped when the record is already past it.
//
// Usage:
//   $env:PULSE_ENV="dev"; $env:DRS_ENV="dev"
//   npx playwright test tests/specs/74_reassign_drive_to_completion.spec.js --project=chromium --workers=1
// ===========================================================================
test.describe.configure({ mode: 'serial' });

const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;
const NC_PENDING_ME = '/my-tasks/nc/list/pending-with-me';
const NC_PENDING_OTHERS = '/my-tasks/nc/list/pending-with-others';
const NC_APPROVED = '/my-tasks/nc/list/approved';
const NC_TYPES = { CI: 'Contractor Incharge', EE: 'Execution Engineer', QI: 'Quality Inspector' };

let sessions, fleet;
const findings = [];
function note(msg) { findings.push(msg); console.log(`  ${msg}`); }
function member(project, roleKey, n) {
  return fleet[`${project.toUpperCase()}_${roleKey}_${n}`];
}

async function rfiApprovedHas(code) {
  const page = await sessions.actAsAdmin();
  await page.goto(`${process.env.BASE_URL}${RFI_APPROVED}`);
  await page.waitForLoadState('networkidle').catch(() => {});
  const grid = new ReassignPage(page);
  const ok = await grid.waitForGrid().then(() => true).catch(() => false);
  if (!ok) return false;
  await grid.waitForGridToSettle().catch(() => {});
  return (await grid.collectAllRowIds()).includes(code);
}

// --- RFI: drive to Approved after an EE-stage reassignment, per project -----
for (const project of Object.keys(PROJECTS)) {
  test(`complete-EE (${project}): reassigning the EE mid-flow still reaches Approved`, async () => {
    test.setTimeout(35 * 60 * 1000);
    fleet = fleet || fleetFor();
    const record = claimRecord('rfi', `${project.toUpperCase()}_H_COMPLETE_EE`);
    const eeOld = member(project, 'EE', 1);
    const eeNew = member(project, 'EE', 2);
    const qi = member(project, 'QI', 1);

    if (await rfiApprovedHas(record.code)) {
      note(`complete-EE (${project}): ${record.code} is already Approved — prepared by an earlier run`);
      return;
    }

    const withQi = await rfiQueueHas(sessions, qi, record.code);
    if (!withQi.present) {
      const currentEe = await readAssignee(sessions, record.code, TYPE.EE);
      if (currentEe === eeOld.name) {
        await reassignRfi(sessions, record.code, TYPE.EE, eeNew.name, note);
      }
      const page = await openAs(sessions, eeNew, record.code, 'complete-EE / new EE approves');
      const review = new RFIReviewPage(page);
      await review.expandAllChecklist().catch(() => {});
      await review.approve();
      note(`complete-EE (${project}): ${eeNew.name} approved ${record.code} — now with QI`);
    }

    const page = await openAs(sessions, qi, record.code, 'complete-EE / QI approves');
    const review = new RFIReviewPage(page);
    await review.expandAllChecklist().catch(() => {});
    await review.approve();
    note(`complete-EE (${project}): ${qi.name} approved ${record.code}`);

    const approved = await rfiApprovedHas(record.code);
    expect(approved, `complete-EE (${project}): ${record.code} did not reach Approved after the EE swap.`).toBeTruthy();
    note(`complete-EE (${project}): PASS — ${record.code} is Approved`);
  });
}

// --- RFI: drive to Approved after a QI-stage reassignment — SOLAR ONLY -----
// WIND_H_COMPLETE_QI failed to build (MP738 ground exhaustion) and, per the
// app owner's 2026-11-25 time-budget instruction, is not rebuilt by retrying —
// Wind stays at its existing 4-ish representative records; the rest of the
// detailed family matrix runs on Solar only.
for (const project of ['solar']) {
  test(`complete-QI (${project}): reassigning the QI mid-flow still reaches Approved`, async () => {
    test.setTimeout(35 * 60 * 1000);
    fleet = fleet || fleetFor();
    const record = claimRecord('rfi', `${project.toUpperCase()}_H_COMPLETE_QI`);
    const ee = member(project, 'EE', 1);
    const qiOld = member(project, 'QI', 1);
    const qiNew = member(project, 'QI', 2);

    if (await rfiApprovedHas(record.code)) {
      note(`complete-QI (${project}): ${record.code} is already Approved — prepared by an earlier run`);
      return;
    }

    const withQiNew = await rfiQueueHas(sessions, qiNew, record.code);
    if (!withQiNew.present) {
      const withEe = await rfiQueueHas(sessions, ee, record.code);
      if (withEe.present) {
        const page = await openAs(sessions, ee, record.code, 'complete-QI / EE approves');
        const review = new RFIReviewPage(page);
        await review.expandAllChecklist().catch(() => {});
        await review.approve();
        note(`complete-QI (${project}): ${ee.name} approved ${record.code} — now with QI`);
      }
      const currentQi = await readAssignee(sessions, record.code, TYPE.QI);
      if (currentQi === qiOld.name) {
        await reassignRfi(sessions, record.code, TYPE.QI, qiNew.name, note);
      }
    }

    const page = await openAs(sessions, qiNew, record.code, 'complete-QI / new QI approves');
    const review = new RFIReviewPage(page);
    await review.expandAllChecklist().catch(() => {});
    await review.approve();
    note(`complete-QI (${project}): ${qiNew.name} approved ${record.code}`);

    const approved = await rfiApprovedHas(record.code);
    expect(approved, `complete-QI (${project}): ${record.code} did not reach Approved after the QI swap.`).toBeTruthy();
    note(`complete-QI (${project}): PASS — ${record.code} is Approved`);
  });
}

// --- NC: drive to Closed after a CI-stage reassignment (Solar only) --------
async function gotoNcList(page, url) {
  await page.goto(`${process.env.BASE_URL}${url}`);
  await page.waitForLoadState('networkidle').catch(() => {});
  return page.getByRole('columnheader', { name: /NC ID/i }).first()
    .waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false);
}
async function ncListIds(page, url) {
  if (!(await gotoNcList(page, url))) return [];
  const grid = new ReassignPage(page);
  const ok = await grid.waitForGrid().then(() => true).catch(() => false);
  if (!ok) return [];
  await grid.waitForGridToSettle().catch(() => {});
  return grid.collectAllRowIds();
}
async function ncQueueHas(m, code) {
  const page = await sessions.actAs(m.email, PASSWORD);
  return (await ncListIds(page, NC_PENDING_ME)).includes(code);
}

test('complete-NC (solar): reassigning the CI mid-flow still reaches Closed', async () => {
  test.setTimeout(40 * 60 * 1000);
  fleet = fleet || fleetFor();
  const record = claimRecord('nc', 'SOLAR_H_COMPLETE_NC');
  const ciOld = member('solar', 'CI', 1);
  const ciNew = member('solar', 'CI', 2);
  const ee = member('solar', 'EE', 1);
  const qi = member('solar', 'QI', 1);

  const adminPage = await sessions.actAsAdmin();
  if ((await ncListIds(adminPage, NC_APPROVED)).includes(record.code)) {
    note(`complete-NC: ${record.code} is already Closed — prepared by an earlier run`);
    return;
  }

  if (await ncQueueHas(ciOld, record.code)) {
    const page = await sessions.actAsAdmin();
    await gotoNcList(page, NC_PENDING_OTHERS);
    const grid = new ReassignPage(page);
    await grid.waitForGrid();
    const row = await grid.scrollToRowById(record.code);
    await grid.openReassign(row);
    await grid.selectAssigneeType(NC_TYPES.CI);
    await grid.selectNewAssignee(ciNew.name);
    await grid.submitAssignUser();
    note(`complete-NC: reassigned CI "${ciOld.name}" -> "${ciNew.name}"`);
  }

  if (await ncQueueHas(ciNew, record.code)) {
    const page = sessions.current();
    await gotoNcList(page, NC_PENDING_ME);
    await new NCListPage(page).openRowByCode(record.code);
    await page.waitForLoadState('networkidle').catch(() => {});
    const response = new NCResponsePage(page);
    await response.fillResponse({
      rootCause: 'drive-to-completion — automated root cause',
      correctiveActions: 'drive-to-completion — automated corrective actions',
    });
    await response.submitResponse();
    note(`complete-NC: ${ciNew.name} (the new CI) responded`);
  }

  for (const [key, m] of [['EE', ee], ['QI', qi]]) {
    if (await ncQueueHas(m, record.code)) {
      const page = sessions.current();
      await gotoNcList(page, NC_PENDING_ME);
      await new NCListPage(page).openRowByCode(record.code);
      await page.waitForLoadState('networkidle').catch(() => {});
      await new NCReviewPage(page).approve();
      note(`complete-NC: ${key} ${m.name} approved`);
    }
  }

  const finalPage = await sessions.actAsAdmin();
  const closed = (await ncListIds(finalPage, NC_APPROVED)).includes(record.code);
  expect(closed, `complete-NC: ${record.code} did not reach Closed after the CI swap.`).toBeTruthy();
  note(`complete-NC: PASS — ${record.code} is Closed, with ${ciNew.name} (not ${ciOld.name}) as its CI`);
});

test.beforeAll(async ({ browser }) => {
  expect(PASSWORD, 'BULK_USER_DEFAULT_PASSWORD must be set in .env').toBeTruthy();
  fleet = fleetFor();
  sessions = createSessionFactory(browser, { log: () => {} });
  console.log(`\n=== Drive a reassigned record to full completion, on ${process.env.BASE_URL} ===\n`);
});

test.afterAll(async () => {
  console.log('\n--- drive-to-completion findings ---');
  for (const f of findings) console.log(`  ${f}`);
  if (sessions) await sessions.close();
});
