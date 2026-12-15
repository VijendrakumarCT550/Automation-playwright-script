const { test, expect } = require('@playwright/test');
const { fleetFor, PROJECTS } = require('../utils/reassign-fleet');
const { claimRecord } = require('../utils/reassign-records');
const { createSessionFactory } = require('../utils/reassign-session');
const { TYPE, readRecordColumn, reassignRfi } = require('../utils/reassign-rfi-ops');

// ===========================================================================
// FAMILY S, the EE / QI legs — the frozen snapshot (CR6), for the reviewers.
// (docs/reassignment-scenarios.md, Family S) — REDESIGNED 2026-11-25, same
// simplification as 47 (the CI leg): CR3 removed WAM eviction, so EE_1/EE_2
// and QI_1/QI_2 are BOTH already, simultaneously, permanently WAM-mapped from
// spec 40. There is nothing to remap or restore any more.
// ===========================================================================
// 47 proved S1/S2/S4 for the CONTRACTOR INCHARGE. The rule is the same for the
// reviewers, and a regression could break one leg without the other:
//
//   S1  an in-flight record keeps its creator's EE and QI even though EE_2 /
//       QI_2 are ALSO WAM-mapped there the whole time
//   S4  explicit reassignment DOES move the old record's EE and QI
//
// S2 (a fresh record carries the OTHER candidate) is not repeated here — 47's
// S2 and 41's eligibility pass already establish that WAM membership itself
// works for every role, so this file only needs the snapshot comparison.
//
// Usage:
//   $env:PULSE_ENV="dev"; $env:DRS_ENV="dev"
//   npx playwright test tests/specs/42_reassign_snapshot_ee_qi.spec.js --project=chromium --workers=1
// ===========================================================================
test.describe.configure({ mode: 'serial' });

let sessions, fleet;
const findings = [];
function note(msg) { findings.push(msg); console.log(`  ${msg}`); }
function member(project, roleKey, n) {
  return fleet[`${project.toUpperCase()}_${roleKey}_${n}`];
}

test.beforeAll(async ({ browser }) => {
  expect(process.env.BULK_USER_DEFAULT_PASSWORD, 'BULK_USER_DEFAULT_PASSWORD must be set in .env').toBeTruthy();
  fleet = fleetFor();
  sessions = createSessionFactory(browser, { log: () => {} });
  console.log(`\n=== Family S — EE / QI snapshot, cross-project, on ${process.env.BASE_URL} ===\n`);
});

test.afterAll(async () => {
  console.log('\n--- S (EE/QI) findings ---');
  for (const f of findings) console.log(`  ${f}`);
  if (sessions) await sessions.close();
});

for (const project of Object.keys(PROJECTS)) {
  test(`S1 (EE/QI, ${project}): a record keeps its creator's EE and QI even though the other candidates are ALSO WAM-mapped there`, async () => {
    test.setTimeout(15 * 60 * 1000);
    const record = claimRecord('rfi', `${project.toUpperCase()}_S_SNAPSHOT_EE_QI`);
    const ee1 = member(project, 'EE', 1);
    const qi1 = member(project, 'QI', 1);
    expect(ee1 && qi1, `${project} EE_1 and QI_1 must both be in the fleet`).toBeTruthy();

    await sessions.actAsAdmin();
    const ee = await readRecordColumn(sessions, record.code, TYPE.EE);
    const qi = await readRecordColumn(sessions, record.code, TYPE.QI);
    note(`S1 (${project}): ${record.code} carries EE "${ee}", QI "${qi}"`);

    expect(
      ee,
      `S1 (${project}): the record's EE does not match its creation-time assignee — assignees are ` +
      `snapshotted at creation (CR6), not recomputed from current WAM membership.`
    ).toBe(ee1.name);
    expect(
      qi,
      `S1 (${project}): the record's QI does not match its creation-time assignee.`
    ).toBe(qi1.name);
    note(`S1 (${project}): PASS — stays EE "${ee}", QI "${qi}" regardless of the other candidates also being eligible there`);
  });

  test(`S4 (EE/QI, ${project}): reassigning explicitly moves the old record's EE and QI`, async () => {
    test.setTimeout(15 * 60 * 1000);
    const record = claimRecord('rfi', `${project.toUpperCase()}_S_SNAPSHOT_EE_QI`);
    const ee2 = member(project, 'EE', 2);
    const qi2 = member(project, 'QI', 2);

    await sessions.actAsAdmin();
    for (const [type, target] of [[TYPE.EE, ee2], [TYPE.QI, qi2]]) {
      const before = await readRecordColumn(sessions, record.code, type);
      if (before === target.name) {
        note(`S4 (${project}): ${type} is already "${target.name}" — no reassignment needed`);
        continue;
      }
      await reassignRfi(sessions, record.code, type, target.name, note);
      const after = await readRecordColumn(sessions, record.code, type);
      expect(
        after,
        `S4 (${project}): the explicit ${type} reassignment did not take — ${record.code} shows "${after}", ` +
        `not "${target.name}".`
      ).toBe(target.name);
      note(`S4 (${project}): PASS — ${record.code} ${type} "${before}" -> "${after}"`);
    }
  });
}
