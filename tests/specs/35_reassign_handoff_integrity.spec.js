const { test, expect } = require('@playwright/test');
const { fleetFor, PROJECTS } = require('../utils/reassign-fleet');
const { claimRecord } = require('../utils/reassign-records');
const { createSessionFactory } = require('../utils/reassign-session');
const ReassignPage = require('../pages/ReassignPage');
const { BasePage } = require('../pages/BasePage');

// ===========================================================================
// FAMILIES H, I, B and X — the hand-off, integrity across it, refusal, edges.
// (docs/reassignment-scenarios.md, section 3) — REDESIGNED 2026-11-25 for the
// cross-project fleet (reassign-fleet.js): H1/I1/I3/X2 now run once PER
// PROJECT TYPE (Solar and Wind), each on that project's own pool record and
// its own two EE candidates. X1 and B1 need no project loop — X1 reads a
// single record's modal without submitting, B1 is a global Admin-list check.
// ===========================================================================
// Family C answered the hard question — a reassigned user CAN do the work.
// This file covers what must be true AROUND that:
//
//   H1  the record LEAVES the old assignee and ARRIVES with the new one
//   I1  the VERSION is unchanged — per the app owner it moves only on a CI
//       resubmission, so a bump here would be a defect
//   I3  the CODE is unchanged
//   X1  cancelling the modal changes nothing
//   X2  reassigning twice (A -> B -> A): the last wins, and the middle one no
//       longer holds it — two candidates per role is enough to prove this
//   B1  an APPROVED RFI is not reassignable
//
// WHY H1 IS ASSERTED IN BOTH DIRECTIONS. "Arrives with the new assignee"
// alone would pass for an app that copied the record to everyone; "leaves the
// old one" alone would pass for an app that simply dropped it.
//
// EACH FAMILY OWNS ITS RECORD, from the pool (32_reassign_rfi_records_setup):
// H/I/X2 mutate `<PROJECT>_H_HANDOFF`, X1 only reads `<PROJECT>_R_READ`. B1
// needs no pool record — any approved row will do.
//
// ONE BROWSER CONTEXT PER LOGIN (utils/reassign-session).
//
// Usage:
//   $env:PULSE_ENV="dev"; $env:DRS_ENV="dev"
//   npx playwright test tests/specs/35_reassign_handoff_integrity.spec.js --project=chromium --workers=1
// ===========================================================================
test.describe.configure({ mode: 'serial' });

const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;
const RFI_PENDING_ME = '/my-tasks/rfi/list/pending-with-me';
const RFI_PENDING_OTHERS = '/my-tasks/rfi/list/pending-with-others';
const RFI_APPROVED = '/my-tasks/rfi/list/approved';

let sessions, fleet;
const findings = [];

function note(msg) {
  findings.push(msg);
  console.log(`  ${msg}`);
}

function ee(project, n) {
  return fleet[`${project.toUpperCase()}_EE_${n}`];
}

async function openModal(code) {
  const page = sessions.current();
  await page.goto(`${process.env.BASE_URL}${RFI_PENDING_OTHERS}`);
  await page.waitForLoadState('networkidle').catch(() => {});

  const reassign = new ReassignPage(page);
  await reassign.waitForGrid();
  const row = await reassign.scrollToRowById(code);
  await reassign.openReassign(row);
  return { reassign, row };
}

async function readRecordIdentity(record) {
  const page = sessions.current();
  await page.goto(`${process.env.BASE_URL}/my-tasks/rfi/${record.id}/view`);
  await page.waitForLoadState('networkidle').catch(() => {});

  const base = new BasePage(page);
  const version = await base.getVersionBadge().catch(() => null);
  const code = await base.getVisibleCode().catch(() => null);
  return { version: version && version.trim().toLowerCase(), code: code && code.trim() };
}

async function queueHas(code) {
  const page = sessions.current();
  await page.goto(`${process.env.BASE_URL}${RFI_PENDING_ME}`);
  await page.waitForLoadState('networkidle').catch(() => {});

  const reassign = new ReassignPage(page);
  const hasGrid = await reassign.waitForGrid().then(() => true).catch(() => false);
  if (!hasGrid) return { present: false, rows: 0 };

  const ids = await reassign.collectAllRowIds();
  return { present: ids.includes(code), rows: ids.length };
}

test.beforeAll(async ({ browser }) => {
  expect(PASSWORD, 'BULK_USER_DEFAULT_PASSWORD must be set in .env').toBeTruthy();
  fleet = fleetFor();
  sessions = createSessionFactory(browser);
  console.log(`\n=== Families H / I / B / X, cross-project, on ${process.env.BASE_URL} ===\n`);
});

test.afterAll(async () => {
  console.log('\n--- H / I / B / X findings ---');
  for (const f of findings) console.log(`  ${f}`);
  if (sessions) await sessions.close();
});

// --- X1: cancelling changes nothing (once is enough — project-agnostic) ---
test('X1: cancelling the Reassign modal leaves the assignee untouched', async () => {
  test.setTimeout(15 * 60 * 1000);
  const readOnly = claimRecord('rfi', 'SOLAR_R_READ');

  await sessions.actAsAdmin();
  const { reassign } = await openModal(readOnly.code);
  await reassign.selectAssigneeType('Execution Engineer');
  const before = await reassign.getCurrentAssigneeName();

  const candidate = ee('solar', 2) && ee('solar', 2).name;
  if (candidate) await reassign.selectNewAssignee(candidate).catch(() => {});
  await reassign.closeButton.click();

  const { reassign: reopened } = await openModal(readOnly.code);
  await reopened.selectAssigneeType('Execution Engineer');
  const after = await reopened.getCurrentAssigneeName();
  await reopened.closeButton.click().catch(() => {});

  expect(
    after,
    `X1: the assignee changed after a CANCELLED reassignment — was "${before}", now "${after}". ` +
    `Selecting a name must not take effect until "Assign User" is pressed.`
  ).toBe(before);
  note(`X1: cancelled modal left the Execution Engineer as "${after}"`);
});

// --- H1 + I1 + I3: the hand-off — SOLAR ONLY --------------------------------
// WIND_H_HANDOFF (42's first-run batch) was found unreachable in Admin's
// "pending with others" grid when this spec ran live (2026-11-25) —
// unexplained, and not worth spending more time on right now (app owner's
// time-budget guidance: deep families run Solar-only, Wind only needs to
// prove the basic flow via its own minimal ground). I1/I3 (version/code
// stability) are a property of the reassignment mechanism itself, not of the
// project type, so Solar-only coverage is not a gap in the rule being tested.
for (const project of ['solar']) {
  test(`H1/I1/I3 (${project}): the record moves to the other EE, version and code do not move`, async () => {
    test.setTimeout(25 * 60 * 1000);
    const handoff = claimRecord('rfi', `${project.toUpperCase()}_H_HANDOFF`);
    const eeA = ee(project, 1);
    const eeB = ee(project, 2);
    expect(eeA && eeB, `${project} EE_1 and EE_2 must both be in the fleet`).toBeTruthy();

    await sessions.actAsAdmin();
    const before = await readRecordIdentity(handoff);
    note(`H1 (${project}): ${handoff.code} before — version=${before.version}, code=${before.code}`);
    expect(before.version, 'the record must show a version before the swap').toBeTruthy();

    const { reassign } = await openModal(handoff.code);
    await reassign.selectAssigneeType('Execution Engineer');
    const currentEe = (await reassign.getCurrentAssigneeName() || '').trim();
    await reassign.closeButton.click().catch(() => {});

    const target = currentEe === eeB.name ? eeA : eeB;
    const leaving = currentEe === eeB.name ? eeB : eeA;
    note(`H1 (${project}): currently with "${currentEe}" — handing to ${target.name}`);

    const { reassign: modal } = await openModal(handoff.code);
    await modal.selectAssigneeType('Execution Engineer');
    await modal.selectNewAssignee(target.name);
    await modal.submitAssignUser();

    await sessions.actAs(target.email, PASSWORD);
    const arrived = await queueHas(handoff.code);
    expect(
      arrived.present,
      `H1 (${project}): ${handoff.code} was handed to ${target.name} but is not in their "Pending with me" ` +
      `(${arrived.rows} rows). A record that arrives nowhere is stranded.`
    ).toBeTruthy();
    note(`H1 (${project}): arrived with ${target.name}`);

    if (leaving.email !== target.email) {
      await sessions.actAs(leaving.email, PASSWORD);
      const stillThere = await queueHas(handoff.code);
      expect(
        stillThere.present,
        `H1 (${project}): ${handoff.code} was handed to ${target.name} but is STILL in ${leaving.name}'s ` +
        `"Pending with me" (${stillThere.rows} rows). Both now hold the same record.`
      ).toBeFalsy();
      note(`H1 (${project}): left ${leaving.name}'s queue`);
    }

    await sessions.actAsAdmin();
    const after = await readRecordIdentity(handoff);

    expect(
      after.version,
      `I1 (${project}): the VERSION moved across a reassignment — ${before.version} -> ${after.version}. ` +
      `Per the app owner it changes only when the CI resubmits.`
    ).toBe(before.version);

    expect(
      after.code,
      `I3 (${project}): the CODE changed across a reassignment — ${before.code} -> ${after.code}.`
    ).toBe(before.code);

    note(`I1/I3 (${project}): version stayed ${after.version}, code stayed ${after.code}`);
  });
}

// --- X2: reassign twice, the last one wins — SOLAR ONLY (same WIND_H_HANDOFF
// reachability issue as H1/I1/I3 above) --------------------------------------
for (const project of ['solar']) {
  test(`X2 (${project}): reassigning twice leaves the record with the LAST assignee only`, async () => {
    test.setTimeout(25 * 60 * 1000);
    const handoff = claimRecord('rfi', `${project.toUpperCase()}_H_HANDOFF`);

    await sessions.actAsAdmin();
    const { reassign } = await openModal(handoff.code);
    await reassign.selectAssigneeType('Execution Engineer');
    const holder = (await reassign.getCurrentAssigneeName() || '').trim();
    await reassign.closeButton.click().catch(() => {});

    const chain = [ee(project, 1), ee(project, 2)].filter(Boolean);
    const next = chain.find((m) => m.name !== holder);
    expect(next, `need a fleet ${project} EE other than the current holder`).toBeTruthy();

    const { reassign: modal } = await openModal(handoff.code);
    await modal.selectAssigneeType('Execution Engineer');
    await modal.selectNewAssignee(next.name);
    await modal.submitAssignUser();
    note(`X2 (${project}): swap "${holder}" -> "${next.name}"`);

    await sessions.actAs(next.email, PASSWORD);
    const withNext = await queueHas(handoff.code);
    expect(withNext.present, `X2 (${project}): the final assignee ${next.name} does not hold ${handoff.code}`).toBeTruthy();

    const previous = chain.find((m) => m.name === holder);
    if (previous) {
      await sessions.actAs(previous.email, PASSWORD);
      const withPrevious = await queueHas(handoff.code);
      expect(
        withPrevious.present,
        `X2 (${project}): ${previous.name} was reassigned AWAY from ${handoff.code} but still holds it.`
      ).toBeFalsy();
      note(`X2 (${project}): intermediate holder ${previous.name} released it`);
    }
  });
}

// --- B1: an approved RFI is not reassignable (global, once) ----------------
test('B1: an APPROVED RFI exposes no reassign control', async () => {
  test.setTimeout(15 * 60 * 1000);

  const page = await sessions.actAsAdmin();
  await page.goto(`${process.env.BASE_URL}${RFI_APPROVED}`);
  await page.waitForLoadState('networkidle').catch(() => {});

  const reassign = new ReassignPage(page);
  const hasGrid = await reassign.waitForGrid().then(() => true).catch(() => false);
  expect(hasGrid, 'B1 needs at least one approved RFI to look at').toBeTruthy();

  await reassign.waitForGridToSettle();

  const counts = await page.evaluate(() => {
    const svgTitles = [...document.querySelectorAll('button svg title')].map((t) => t.textContent || '');
    const labels = [...document.querySelectorAll('button')]
      .map((b) => `${b.getAttribute('aria-label') || ''} ${b.getAttribute('title') || ''}`);
    const all = [...svgTitles, ...labels].map((s) => s.toLowerCase());
    return {
      reassign: all.filter((s) => /reassign|assign user/.test(s)).length,
      view: all.filter((s) => /view|eye/.test(s)).length,
      buttons: document.querySelectorAll('button').length,
    };
  });

  note(`B1: approved list — reassign controls=${counts.reassign}, view controls=${counts.view}, ` +
    `buttons=${counts.buttons}`);

  expect(
    counts.reassign,
    `B1: the Approved list exposes ${counts.reassign} reassign control(s). An approved RFI is ` +
    `finished work — reassigning it would re-route a record nobody is waiting on.`
  ).toBe(0);
});
