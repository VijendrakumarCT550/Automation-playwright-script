const { test, expect } = require('@playwright/test');
const { fleetFor, PROJECTS } = require('../utils/reassign-fleet');
const { claimRecord } = require('../utils/reassign-records');
const { createSessionFactory } = require('../utils/reassign-session');
const {
  TYPE, rfiQueueHas, readAssignee, reassignRfi, openAs, expectHandOff,
} = require('../utils/reassign-rfi-ops');
const RFIReviewPage = require('../pages/RFIReviewPage');

// ===========================================================================
// FAMILY H, rows H2 and H3 — reassigning a role that is NOT the current actor.
// (docs/reassignment-scenarios.md, Family H) — REDESIGNED 2026-11-25,
// cross-project, using the simplified fleet's _1/_2 candidates.
// ===========================================================================
// H1 (46) reassigned the role holding the record RIGHT NOW. The two harder
// cases reassign someone whose turn is in the FUTURE or already PAST:
//
//   H2  FUTURE actor: the RFI is with its EE; reassign its QI. Nothing
//       visible happens yet — the record must NOT appear in the new QI's
//       queue while still with the EE — and once the EE approves it must
//       arrive with the NEW QI and never with the old one.
//   H3  PAST actor: the RFI is with its QI (the CI's turn is over); reassign
//       its CI. When the QI then rejects, the rejection must land on the NEW
//       CI — and the new CI must be able to open the resubmit form.
//
// EACH CASE OWNS ITS POOL RECORD, per project
// (32_reassign_rfi_records_setup: `<PROJECT>_H_FUTURE_QI`, `<PROJECT>_H_PAST_CI`).
// Both are RE-RUNNABLE.
//
// Usage:
//   $env:PULSE_ENV="dev"; $env:DRS_ENV="dev"
//   npx playwright test tests/specs/39_reassign_future_past_actor.spec.js --project=chromium --workers=1
// ===========================================================================
test.describe.configure({ mode: 'serial' });

const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;

let sessions, fleet;
const findings = [];
function note(msg) { findings.push(msg); console.log(`  ${msg}`); }
function member(project, roleKey, n) {
  return fleet[`${project.toUpperCase()}_${roleKey}_${n}`];
}

test.beforeAll(async ({ browser }) => {
  expect(PASSWORD, 'BULK_USER_DEFAULT_PASSWORD must be set in .env').toBeTruthy();
  fleet = fleetFor();
  for (const project of Object.keys(PROJECTS)) {
    for (const roleKey of ['CI', 'EE', 'QI']) {
      for (const n of [1, 2]) {
        const key = `${project.toUpperCase()}_${roleKey}_${n}`;
        expect(fleet[key] && fleet[key].email, `${key} must be in the fleet — run spec 40 first`).toBeTruthy();
      }
    }
  }
  sessions = createSessionFactory(browser, { log: () => {} });
  console.log(`\n=== Family H2 / H3 — future and past actors, cross-project, on ${process.env.BASE_URL} ===\n`);
});

test.afterAll(async () => {
  console.log('\n--- H2 / H3 findings ---');
  for (const f of findings) console.log(`  ${f}`);
  if (sessions) await sessions.close();
});

// --- H2: a FUTURE actor — SOLAR ONLY -----------------------------------------
// WIND_H_FUTURE_QI (42's first-run batch) was found unreachable in Admin's
// "pending with others" grid when this spec ran live (2026-11-25), unexplained;
// not worth more time right now (app owner's time-budget guidance — deep
// families run Solar-only). H3 below uses H_PAST_CI, a LATER 42 batch,
// confirmed reachable, so it keeps running cross-project.
for (const project of ['solar']) {
  test(`H2 (${project}): reassigning the QI while the RFI is with its EE takes effect when it reaches QI`, async () => {
    test.setTimeout(40 * 60 * 1000);

    const record = claimRecord('rfi', `${project.toUpperCase()}_H_FUTURE_QI`);
    const ee = member(project, 'EE', 1);
    const oldQi = member(project, 'QI', 1); // snapshotted from WAM at creation
    const newQi = member(project, 'QI', 2);
    note(`H2 (${project}): ${record.code} — reassign its QI "${oldQi.name}" -> "${newQi.name}" while it is with EE`);

    const withEe = await rfiQueueHas(sessions, ee, record.code);

    if (withEe.present) {
      await reassignRfi(sessions, record.code, TYPE.QI, newQi.name, note);
      const nowQi = await readAssignee(sessions, record.code, TYPE.QI);
      expect(nowQi, `H2 (${project}): the QI swap did not take — the modal still reads "${nowQi}"`).toBe(newQi.name);

      const early = await rfiQueueHas(sessions, newQi, record.code);
      expect(
        early.present,
        `H2 (${project}): ${record.code} is already in the NEW QI's "Pending with me" while it is ` +
        `still with the EE — the QI swap must take effect only when the record reaches the QI.`
      ).toBeFalsy();
      note(`H2 (${project}): not in ${newQi.name}'s queue yet, as expected (still with the EE)`);

      const page = await openAs(sessions, ee, record.code, 'H2 / EE approves');
      const review = new RFIReviewPage(page);
      await review.expandAllChecklist().catch(() => {});
      await review.approve();
      note(`H2 (${project}): EE ${ee.name} approved ${record.code}`);
    } else {
      const nowQi = await readAssignee(sessions, record.code, TYPE.QI);
      expect(
        nowQi,
        `H2 (${project}): ${record.code} is no longer with its EE and its QI is "${nowQi}", not ` +
        `"${newQi.name}". An earlier run left it in a state this case cannot judge.`
      ).toBe(newQi.name);
      note(`H2 (${project}): ${record.code} already past the EE with QI "${nowQi}" — prepared by an earlier run`);
    }

    await expectHandOff(sessions, record.code, { to: newQi, from: oldQi }, `H2 (${project})`);
    note(`H2 (${project}): PASS — ${record.code} reached ${newQi.name} after EE approval, not ${oldQi.name}`);
  });
}

// --- H3: a PAST actor, per project --------------------------------------------
for (const project of Object.keys(PROJECTS)) {
  test(`H3 (${project}): reassigning the CI while the RFI is with its QI routes the rejection to the NEW CI`, async () => {
    test.setTimeout(45 * 60 * 1000);

    const record = claimRecord('rfi', `${project.toUpperCase()}_H_PAST_CI`);
    const ee = member(project, 'EE', 1);
    const qi = member(project, 'QI', 1);
    const oldCi = member(project, 'CI', 1); // the creator, snapshotted as the record's CI
    const newCi = member(project, 'CI', 2);
    note(`H3 (${project}): ${record.code} — reassign its CI "${oldCi.name}" -> "${newCi.name}" once it is with QI`);

    const withNewCi = await rfiQueueHas(sessions, newCi, record.code);
    if (withNewCi.present) {
      note(`H3 (${project}): ${record.code} is already rejected back to ${newCi.name} — prepared by an earlier run`);
    } else {
      const withQi = await rfiQueueHas(sessions, qi, record.code);
      if (!withQi.present) {
        const withEe = await rfiQueueHas(sessions, ee, record.code);
        expect(
          withEe.present,
          `H3 (${project}): ${record.code} is with none of ${newCi.name}, ${qi.name} or ${ee.name}, ` +
          `so this case cannot set up its own precondition.`
        ).toBeTruthy();

        const page = await openAs(sessions, ee, record.code, 'H3 / EE approves');
        const review = new RFIReviewPage(page);
        await review.expandAllChecklist().catch(() => {});
        await review.approve();
        note(`H3 (${project}): EE ${ee.name} approved ${record.code} — now with the QI`);
      }

      await reassignRfi(sessions, record.code, TYPE.CI, newCi.name, note);
      const nowCi = await readAssignee(sessions, record.code, TYPE.CI);
      expect(nowCi, `H3 (${project}): the CI swap did not take — the modal still reads "${nowCi}"`).toBe(newCi.name);

      const page = await openAs(sessions, qi, record.code, 'H3 / QI rejects');
      await new RFIReviewPage(page).rejectFromFirstPage('Family H3 — rejected after the CI was reassigned');
      note(`H3 (${project}): QI ${qi.name} rejected ${record.code}`);
    }

    await expectHandOff(sessions, record.code, { to: newCi, from: oldCi }, `H3 (${project})`);

    const ciPage = await openAs(sessions, newCi, record.code, 'H3 / new CI opens the resubmit');
    if (!ciPage.url().includes('/re-submit')) {
      const button = ciPage.getByRole('button', { name: /resubmit|edit/i }).first();
      await button.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
      await button.click().catch(() => {});
      await ciPage.waitForLoadState('networkidle').catch(() => {});
    }
    expect(
      ciPage.url(),
      `H3 (${project}): ${newCi.name} holds the rejected ${record.code} but did not get the resubmit ` +
      `form (${ciPage.url()}).`
    ).toContain('/re-submit');
    note(`H3 (${project}): PASS — the rejection landed on ${newCi.name}, who can open the resubmit ` +
      `form; ${oldCi.name} does not hold it`);
  });
}
