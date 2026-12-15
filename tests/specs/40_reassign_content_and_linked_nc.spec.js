const { test, expect } = require('@playwright/test');
const { fleetFor, PROJECTS } = require('../utils/reassign-fleet');
const { claimRecord } = require('../utils/reassign-records');
const { createSessionFactory } = require('../utils/reassign-session');
const {
  TYPE, rfiQueueHas, readAssignee, reassignRfi, openAs, expectHandOff,
} = require('../utils/reassign-rfi-ops');
const { createLinkedNcFlow, linkedNcData } = require('../utils/linked-nc-flow');
const RFIReviewPage = require('../pages/RFIReviewPage');

// ===========================================================================
// FAMILY I, rows I2 and I4 — what must travel WITH a reassigned record.
// (docs/reassignment-scenarios.md, Family I) — REDESIGNED 2026-11-25,
// cross-project, using the simplified fleet's _1/_2 candidates.
// ===========================================================================
// 46 proved the version (I1) and code (I3) do not move across a swap. These
// two cover the record's CONTENT and its DOWNSTREAM routing:
//
//   I2  the observations and the attached photo are UNCHANGED for the new
//       assignee — a swap that dropped them would hand a reviewer an RFI with
//       nothing to review, looking perfectly healthy.
//   I4  after the CI is reassigned, an NC the QI raises from that RFI (the
//       "Raise NC" linked NC) goes to the NEW CI — not to the contractor who
//       was taken off the job.
//
// I2 compares against what the record was CREATED with (42 stores the marker
// text for I_CONTENT). I4's linked NC carries a description derived from the
// RFI's code, so a re-run finds the same NC rather than needing a fresh one.
//
// Usage:
//   $env:PULSE_ENV="dev"; $env:DRS_ENV="dev"
//   npx playwright test tests/specs/40_reassign_content_and_linked_nc.spec.js --project=chromium --workers=1
// ===========================================================================
test.describe.configure({ mode: 'serial' });

const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;

let sessions, fleet;
const findings = [];
function note(msg) { findings.push(msg); console.log(`  ${msg}`); }
function member(project, roleKey, n) {
  return fleet[`${project.toUpperCase()}_${roleKey}_${n}`];
}

async function countRecordImages(page) {
  const scope = page.locator('form, [role="main"], main').first();
  const target = (await scope.count().catch(() => 0)) ? scope : page.locator('body');
  let n = 0;
  for (let i = 0; i < 10; i += 1) {
    n = await target.locator('img:not([alt*="logo" i])').count().catch(() => 0);
    if (n > 0) break;
    await page.waitForTimeout(500);
  }
  return n;
}

async function readContent(page) {
  const review = new RFIReviewPage(page);
  await review.goToChecklistPage().catch(() => {});
  await review.expandAllChecklist().catch(() => {});
  await page.waitForTimeout(1500);
  const observations = (await review.getAllObservationValues()).filter(Boolean);
  const images = await countRecordImages(page);
  return { observations, images };
}

test.beforeAll(async ({ browser }) => {
  expect(PASSWORD, 'BULK_USER_DEFAULT_PASSWORD must be set in .env').toBeTruthy();
  fleet = fleetFor();
  sessions = createSessionFactory(browser, { log: () => {} });
  console.log(`\n=== Family I2 / I4 — content and downstream routing, cross-project, on ${process.env.BASE_URL} ===\n`);
});

test.afterAll(async () => {
  console.log('\n--- I2 / I4 findings ---');
  for (const f of findings) console.log(`  ${f}`);
  if (sessions) await sessions.close();
});

// --- I2: content unchanged, per project --------------------------------------
for (const project of Object.keys(PROJECTS)) {
  test(`I2 (${project}): the observations and attached photo are unchanged for the new EE`, async () => {
    test.setTimeout(35 * 60 * 1000);

    const record = claimRecord('rfi', `${project.toUpperCase()}_I_CONTENT`);
    expect(
      record.observation && record.photos,
      `I2 (${project}) needs the I_CONTENT record's creation facts (observation marker + photo count).`
    ).toBeTruthy();
    const oldEe = member(project, 'EE', 1);
    const newEe = member(project, 'EE', 2);
    note(`I2 (${project}): ${record.code} created with observations "${record.observation} N" and ${record.photos} photo(s)`);

    const currentEe = await readAssignee(sessions, record.code, TYPE.EE);
    let before = null;
    if (currentEe === oldEe.name) {
      const page = await openAs(sessions, oldEe, record.code, 'I2 / old EE reads');
      before = await readContent(page);
      note(`I2 (${project}): before the swap ${oldEe.name} sees ${before.observations.length} observations, ${before.images} image(s)`);
    }

    await reassignRfi(sessions, record.code, TYPE.EE, newEe.name, note);
    await expectHandOff(sessions, record.code, { to: newEe, from: oldEe }, `I2 (${project})`);

    const page = await openAs(sessions, newEe, record.code, 'I2 / new EE reads');
    const after = await readContent(page);
    note(`I2 (${project}): after the swap ${newEe.name} sees ${after.observations.length} observations, ${after.images} image(s)`);

    const marker = new RegExp(`^${record.observation.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\d+$`);
    expect(after.observations.length, `I2 (${project}): the new EE sees NO observations.`).toBeGreaterThan(0);
    expect(
      after.observations.every((o) => marker.test(o)),
      `I2 (${project}): the observations changed across the swap — got ${JSON.stringify(after.observations)}.`
    ).toBeTruthy();
    expect(
      after.images,
      `I2 (${project}): the attached photo is gone for the new EE — ${after.images}, created with ${record.photos}.`
    ).toBeGreaterThanOrEqual(record.photos);

    if (before) {
      expect(after.observations, `I2 (${project}): observations differ between old and new EE`).toEqual(before.observations);
      expect(after.images, `I2 (${project}): image count differs between old and new EE`).toBe(before.images);
    }
    note(`I2 (${project}): PASS — ${newEe.name} sees the same ${after.observations.length} observations and ${after.images} image(s)`);
  });
}

// --- I4: a linked NC follows the NEW CI, per project --------------------------
for (const project of Object.keys(PROJECTS)) {
  test(`I4 (${project}): a linked NC raised after the CI was reassigned goes to the NEW CI`, async () => {
    test.setTimeout(50 * 60 * 1000);

    const record = claimRecord('rfi', `${project.toUpperCase()}_I_LINKED_NC`);
    const ee = member(project, 'EE', 1);
    const qi = member(project, 'QI', 1);
    const oldCi = member(project, 'CI', 1);
    const newCi = member(project, 'CI', 2);
    const nc = { ...linkedNcData(`I4-${project}`), description: `Linked NC (I4 ${project}) for ${record.code}` };
    note(`I4 (${project}): ${record.code} — reassign CI "${oldCi.name}" -> "${newCi.name}", then QI raises a linked NC`);

    const rejectedToNew = await rfiQueueHas(sessions, newCi, record.code);
    if (rejectedToNew.present) {
      note(`I4 (${project}): ${record.code} is already rejected back to ${newCi.name} — prepared by an earlier run`);
    } else {
      const withQi = await rfiQueueHas(sessions, qi, record.code);
      if (!withQi.present) {
        const withEe = await rfiQueueHas(sessions, ee, record.code);
        expect(
          withEe.present,
          `I4 (${project}): ${record.code} is with none of ${newCi.name}, ${qi.name} or ${ee.name}.`
        ).toBeTruthy();
        const page = await openAs(sessions, ee, record.code, 'I4 / EE approves');
        const review = new RFIReviewPage(page);
        await review.expandAllChecklist().catch(() => {});
        await review.approve();
        note(`I4 (${project}): EE ${ee.name} approved ${record.code} — now with the QI`);
      }

      await reassignRfi(sessions, record.code, TYPE.CI, newCi.name, note);
      const nowCi = await readAssignee(sessions, record.code, TYPE.CI);
      expect(nowCi, `I4 (${project}): the CI swap did not take — the modal still reads "${nowCi}"`).toBe(newCi.name);

      const qiPage = await sessions.actAs(qi.email, PASSWORD);
      const flow = createLinkedNcFlow({ page: qiPage, note });
      await flow.openRfiRow(record.code);
      await flow.rejectWithLinkedNcs(record.code, [{
        index: 0, remark: `Not Ok - Family I4 (${project}, CI reassigned first)`, nc,
      }]);
      note(`I4 (${project}): QI ${qi.name} rejected ${record.code} with linked NC "${nc.description}"`);
    }

    await expectHandOff(sessions, record.code, { to: newCi, from: oldCi }, `I4 (${project}) (RFI)`);

    const newPage = await sessions.actAs(newCi.email, PASSWORD);
    const newFlow = createLinkedNcFlow({ page: newPage, note });
    const newCodes = await newFlow.ncCodesInPendingWithMe();
    const found = await newFlow.findLinkedNc(newCodes, [], nc.description);
    note(`I4 (${project}): ${newCi.name}'s NC lookup: ${found.tried.join(' | ') || '(no NCs)'}`);
    expect(
      found.code,
      `I4 (${project}): the linked NC ("${nc.description}") is NOT in the new CI ${newCi.name}'s NC queue.`
    ).toBeTruthy();

    const oldPage = await sessions.actAs(oldCi.email, PASSWORD);
    const oldFlow = createLinkedNcFlow({ page: oldPage, note });
    const oldCodes = await oldFlow.ncCodesInPendingWithMe();
    const leaked = await oldFlow.findLinkedNc(oldCodes, [], nc.description);
    expect(
      leaked.code,
      `I4 (${project}): the linked NC ${leaked.code} went to the OLD CI ${oldCi.name}.`
    ).toBeFalsy();
    note(`I4 (${project}): PASS — linked NC ${found.code} went to ${newCi.name}, not ${oldCi.name}`);
  });
}
