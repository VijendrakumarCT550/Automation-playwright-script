const { test, expect } = require('@playwright/test');
const { fleetFor, PROJECTS } = require('../utils/reassign-fleet');
const { claimRecord } = require('../utils/reassign-records');
const { createSessionFactory } = require('../utils/reassign-session');
const ReassignPage = require('../pages/ReassignPage');
const { BasePage } = require('../pages/BasePage');

// ===========================================================================
// REASSIGNMENT ON THE NC SIDE — Families R and H5/I, against NC records.
// (docs/reassignment-scenarios.md, section 3) — REDESIGNED 2026-11-25, cross-
// project, for the same reasons as 35_reassign_handoff_integrity. DROPPED:
// the old "C-NC" test (an unmapped CI_A can still respond to a handed-off NC)
// — that state cannot occur any more (reassign-fleet.js's header).
//
// A SEPARATE FILE WITH ITS OWN ROUTES AND ITS OWN POOL RECORDS, per the
// standing rule that NC files never share code with RFI ones.
//
// WHY THE NC SIDE IS NOT "THE SAME TEST WITH A DIFFERENT URL":
//   * An NC is RAISED BY THE QI, not the CI — so a fresh NC's first holder is
//     its CONTRACTOR INCHARGE, who must respond to it.
//   * NC's list lives at its own route; the "NC ID" column header is the only
//     reliable proof the NC grid rendered at all (RFI rows have misread as NC
//     rows before — see linked-nc-flow.js and the landmine register).
//   * An NC's CODE IS STABLE ACROSS A RESUBMIT, unlike an RFI's.
//
// Uses the NC pool from 33_reassign_nc_records_setup; one browser context per
// login (utils/reassign-session).
//
// Usage:
//   $env:PULSE_ENV="dev"; $env:DRS_ENV="dev"
//   npx playwright test tests/specs/37_reassign_nc.spec.js --project=chromium --workers=1
// ===========================================================================
test.describe.configure({ mode: 'serial' });

const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;
const NC_PENDING_ME = '/my-tasks/nc/list/pending-with-me';
const NC_PENDING_OTHERS = '/my-tasks/nc/list/pending-with-others';
const CI_ROLE = 'Contractor Incharge';

let sessions, fleet;
const findings = [];

function note(msg) {
  findings.push(msg);
  console.log(`  ${msg}`);
}

function ci(project, n) {
  return fleet[`${project.toUpperCase()}_CI_${n}`];
}

async function gotoNcList(url) {
  const page = sessions.current();
  await page.goto(`${process.env.BASE_URL}${url}`);
  await page.waitForLoadState('networkidle').catch(() => {});

  const onNcGrid = await page.getByRole('columnheader', { name: /NC ID/i }).first()
    .waitFor({ state: 'visible', timeout: 15000 })
    .then(() => true).catch(() => false);

  expect(
    onNcGrid,
    `The NC grid never rendered at ${url} — no "NC ID" column header.`
  ).toBeTruthy();
  return page;
}

async function ncQueueHas(code) {
  await gotoNcList(NC_PENDING_ME);
  const reassign = new ReassignPage(sessions.current());
  const hasGrid = await reassign.waitForGrid().then(() => true).catch(() => false);
  if (!hasGrid) return { present: false, rows: 0 };

  const ids = await reassign.collectAllRowIds();
  return { present: ids.includes(code), rows: ids.length };
}

async function openNcModal(code) {
  await gotoNcList(NC_PENDING_OTHERS);
  const reassign = new ReassignPage(sessions.current());
  await reassign.waitForGrid();
  const row = await reassign.scrollToRowById(code);
  await reassign.openReassign(row);
  return reassign;
}

async function readNcIdentity(record) {
  const page = sessions.current();
  await page.goto(`${process.env.BASE_URL}/my-tasks/nc/${record.id}`);
  await page.waitForLoadState('networkidle').catch(() => {});

  const base = new BasePage(page);
  const version = await base.getVersionBadge().catch(() => null);
  const code = await base.getVisibleCode().catch(() => null);
  return { version: version && version.trim().toLowerCase(), code: code && code.trim() };
}

test.beforeAll(async ({ browser }) => {
  expect(PASSWORD, 'BULK_USER_DEFAULT_PASSWORD must be set in .env').toBeTruthy();
  fleet = fleetFor();
  sessions = createSessionFactory(browser);
  console.log(`\n=== Reassignment on the NC side, cross-project, on ${process.env.BASE_URL} ===\n`);
});

test.afterAll(async () => {
  console.log('\n--- NC reassignment findings ---');
  for (const f of findings) console.log(`  ${f}`);
  if (sessions) await sessions.close();
});

// --- R (NC): Admin's type list on an NC (once is enough) -------------------
test('R-NC: Admin can reassign all three roles on an NC', async () => {
  test.setTimeout(20 * 60 * 1000);
  const readOnlyNc = claimRecord('nc', 'SOLAR_R_READ_NC');

  await sessions.actAsAdmin();
  const reassign = await openNcModal(readOnlyNc.code);
  const dump = await reassign.dumpDialogComboboxes();

  const ROLE_WORDS = /contractor in-?charge|execution engineer|quality inspector/i;
  const typeBox = dump.boxes.find((b) => b.options.some((o) => ROLE_WORDS.test(o)));
  expect(
    typeBox,
    `R-NC: Admin's NC reassign modal offered no type dropdown. Dropdowns seen: ` +
    `${JSON.stringify(dump.boxes.map((b) => b.label))}`
  ).toBeTruthy();

  for (const role of ['Contractor Incharge', 'Execution Engineer', 'Quality Inspector']) {
    expect(
      typeBox.options.some((o) => o.includes(role)),
      `R-NC: Admin must be able to reassign "${role}" on an NC. Offered: ${JSON.stringify(typeBox.options)}`
    ).toBeTruthy();
  }
  note(`R-NC: Admin's NC type list offers ${JSON.stringify(typeBox.options)}`);
  await reassign.closeButton.click().catch(() => {});
});

// --- H5 + I: the NC hand-off — SOLAR ONLY --------------------------------
// WIND_E2E.nc is deliberately null in tests/config/projects.js: the Wind NC
// create form has never been opened/confirmed for that project type (it was
// parked, see docs/app-owner-decisions-and-conventions.md section 4.1's wind
// NC note). So the NC pool (33_reassign_nc_records_setup) is Solar-only, and
// so is every NC-side reassignment spec — RFI stays cross-project (41/42/46/
// 47/49/50/51), NC does not, until Wind's NC form is explored.
for (const project of ['solar']) {
  test(`H5/I (${project}): an NC moves to the other CI, version and code do not move`, async () => {
    test.setTimeout(30 * 60 * 1000);
    const handoffNc = claimRecord('nc', `${project.toUpperCase()}_H_HANDOFF_NC`);
    const ciA = ci(project, 1);
    const ciB = ci(project, 2);
    expect(ciA && ciB, `${project} CI_1 and CI_2 must both be in the fleet`).toBeTruthy();

    await sessions.actAsAdmin();
    const before = await readNcIdentity(handoffNc);
    note(`H5 (${project}): ${handoffNc.code} before — version=${before.version}, code=${before.code}`);
    expect(before.version, 'the NC must show a version before the swap').toBeTruthy();

    const modal = await openNcModal(handoffNc.code);
    await modal.selectAssigneeType(CI_ROLE);
    const currentCi = (await modal.getCurrentAssigneeName() || '').trim();
    await modal.closeButton.click().catch(() => {});
    note(`H5 (${project}): ${handoffNc.code} is currently with CI "${currentCi}"`);

    const target = currentCi === ciB.name ? ciA : ciB;
    const leaving = currentCi === ciB.name ? ciB : ciA;

    const swap = await openNcModal(handoffNc.code);
    await swap.selectAssigneeType(CI_ROLE);
    await swap.selectNewAssignee(target.name);
    await swap.submitAssignUser();
    note(`H5 (${project}): handed ${handoffNc.code} "${currentCi}" -> "${target.name}"`);

    await sessions.actAs(target.email, PASSWORD);
    const arrived = await ncQueueHas(handoffNc.code);
    expect(
      arrived.present,
      `H5 (${project}): ${handoffNc.code} was handed to ${target.name} but is not in their NC ` +
      `"Pending with me" (${arrived.rows} rows).`
    ).toBeTruthy();
    note(`H5 (${project}): arrived with ${target.name}`);

    if (leaving.email !== target.email) {
      await sessions.actAs(leaving.email, PASSWORD);
      const stillThere = await ncQueueHas(handoffNc.code);
      expect(
        stillThere.present,
        `H5 (${project}): ${handoffNc.code} was handed to ${target.name} but is STILL in ` +
        `${leaving.name}'s NC queue (${stillThere.rows} rows).`
      ).toBeFalsy();
      note(`H5 (${project}): left ${leaving.name}'s queue`);
    }

    await sessions.actAsAdmin();
    const after = await readNcIdentity(handoffNc);

    expect(
      after.version,
      `I1-NC (${project}): the VERSION moved across a reassignment — ${before.version} -> ${after.version}.`
    ).toBe(before.version);
    expect(
      after.code,
      `I3-NC (${project}): the CODE changed across a reassignment — ${before.code} -> ${after.code}. ` +
      `An NC's code is stable even across a resubmit, so this has no benign explanation.`
    ).toBe(before.code);

    note(`I-NC (${project}): version stayed ${after.version}, code stayed ${after.code}`);
  });
}
