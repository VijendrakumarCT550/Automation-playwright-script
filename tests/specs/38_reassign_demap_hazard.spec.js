const { test, expect } = require('@playwright/test');
const { fleetFor, PROJECTS } = require('../utils/reassign-fleet');
const { claimRecord } = require('../utils/reassign-records');
const { createSessionFactory } = require('../utils/reassign-session');
const { openUserManagement, ensureMappedAnyCluster, ensureNotMapped, isMapped } = require('../utils/drs-wam');
const ReassignPage = require('../pages/ReassignPage');

// ===========================================================================
// S3 — DEMAPPING A CONTRACTOR ENTIRELY: does in-flight work survive?
// (docs/reassignment-scenarios.md, Family S, row S3) — REDESIGNED 2026-11-25
// for DRS WAM and CR3.
// ===========================================================================
// THE HAZARD, in the app owner's own framing: *"if demapping strands in-flight
// records, that is a live operational hazard"*. A contractor leaves the
// project and someone tidies up WAM. Every RFI that person was carrying is
// real work, mid-flight. Does it survive, and can it still be moved?
//
// WHAT CHANGED FROM THE OLD VERSION. The old spec cleared a WAM ROW entirely
// (single-assignee, so the row had exactly one occupant to clear). Under CR3,
// many users of a role can share a place — this fleet's CI_1 and CI_2 are
// BOTH mapped to the same ground at once — so "demap the area's CI" is no
// longer one action with one occupant; it is "demap THIS ONE candidate"
// (CI_1, who holds the in-flight record), which is both the more realistic
// scenario (one contractor leaves, another remains) and the only thing DRS's
// per-user model actually lets you do.
//
// S3d's old reasoning ("eligibility comes from Add User provisioning, not
// WAM") is gone too — spec 41 confirmed eligibility DOES come from WAM now.
// The check itself (the "Assign to" list is not left empty) is still exactly
// right; only the REASON it should hold changes: CI_2 is still independently
// WAM-mapped, so there is still at least one way out for an admin.
//
// POOL RECORD: uses I_INTEGRITY, not S_SNAPSHOT — S_SNAPSHOT is spec 47's own
// record and its S4 test explicitly reassigns its CI, so sharing it here was
// a real collision (caught live 2026-11-25: this spec expected CI_1 and found
// CI_2 because 47 had just run first). I_INTEGRITY's own named purpose
// (version/fields unchanged across a swap) ended up folded into 46's
// H_HANDOFF-based test instead, leaving it unclaimed by anything else.
//
// S3c CORRECTED 2026-11-25 (round 2), app owner, after this spec's first live
// run: *"a fully demapped user with no role — how [would] login work? At
// least one role mapping is required to get logged into the Pulse
// application."* Confirmed live, including after a deliberate 2-minute wait
// to rule out a DRS->Pulse sync delay (feedback_drs_pulse_wam_sync_delay.md):
// a user with ZERO WAM mappings anywhere is redirected to /unauthorized-users
// and CANNOT log in at all. That is correct, by-design behavior, not the
// hazard this spec originally assumed it would find — Pulse requires at least
// one role to grant basic access, full stop. S3c now asserts exactly that
// (and that it is still TRUE even once Pulse has had time to sync), and S3d
// is the spec's real finding: the record is not stranded, because an admin
// can still reassign it to someone who DOES have access.
//
// ASSERTED HERE, in the order a real incident would unfold:
//   S3a  CI_1 is demapped from the ground, and it sticks
//   S3b  the in-flight record STILL names CI_1 — the snapshot does not follow
//        the demap any more than it follows a remap (spec 47's S1)
//   S3c  CI_1, now mapped nowhere, correctly CANNOT log into Pulse at all —
//        by design, not a defect; a rejection routed to them is therefore
//        unreachable BY THEM, which is why S3d matters
//   S3d  THE REAL SAFETY NET: the record is still reassignable, because CI_2
//        is still offered — an admin has a way to get it to someone who can
//        actually act on it
//
// *** THIS SPEC LEAVES CI_1 DEMAPPED IF IT DIES MID-RUN. *** The original
// state is captured before anything changes and restored in afterAll however
// the run ends; a failed restore prints exactly what to fix by hand. A file
// of its own, for the same reason as before — never dragged in as a side
// effect of running something else.
//
// Usage:
//   $env:PULSE_ENV="dev"; $env:DRS_ENV="dev"
//   npx playwright test tests/specs/38_reassign_demap_hazard.spec.js --project=chromium --workers=1
// ===========================================================================
test.describe.configure({ mode: 'serial' });

const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;
const RFI_PENDING_OTHERS = '/my-tasks/rfi/list/pending-with-others';
const CI_ROLE = 'Contractor Incharge';

let sessions, fleet, ua, uaContext;
let demapped = false; // set once CI_1 has actually been demapped
const findings = [];

function note(msg) {
  findings.push(msg);
  console.log(`  ${msg}`);
}
function member(project, roleKey, n) {
  return fleet[`${project.toUpperCase()}_${roleKey}_${n}`];
}
function placeFor(project) {
  const g = PROJECTS[project];
  return { cluster: g.cluster, site: g.site, workLocation: g.workLocation };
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

// ONE project is enough: this is a hazard-mechanism test, not a per-project
// eligibility sweep (spec 41 already covers both projects for that).
const PROJECT = 'solar';

test.beforeAll(async ({ browser }) => {
  expect(PASSWORD, 'BULK_USER_DEFAULT_PASSWORD must be set in .env').toBeTruthy();
  fleet = fleetFor();
  sessions = createSessionFactory(browser);
  ({ context: uaContext, ua } = await openUserManagement(browser));

  console.log(
    `\n=== S3 — demapping a contractor entirely (${PROJECT}), on ${process.env.BASE_URL} ===\n` +
    `    *** while this runs, ${member(PROJECT, 'CI', 1).name} is demapped from ` +
    `${PROJECTS[PROJECT].workLocation} ***\n`
  );
});

test.afterAll(async () => {
  if (demapped) {
    try {
      const ci1 = member(PROJECT, 'CI', 1);
      await ensureMappedAnyCluster(ua, { ...ci1, role: CI_ROLE }, placeFor(PROJECT));
      const ok = await isMapped(ua, { ...ci1, role: CI_ROLE }, placeFor(PROJECT));
      expect(ok, 'the restore must actually have persisted').toBe(true);
      note(`RESTORED: ${ci1.name} is mapped back to ${PROJECTS[PROJECT].workLocation}`);
      // DRS->Pulse SYNC DELAY (app owner, 2026-11-25): a WAM change takes
      // 1-2 minutes to reach Pulse's own session/login check, even though
      // DRS's own isMapped() (checked above) reflects it immediately. Any
      // LATER spec that logs in as this CI right after this restore would
      // otherwise risk a false "no access" read of a mapping that is, in
      // DRS's own record, already back. Wait here so nothing downstream has to.
      await new Promise((r) => setTimeout(r, 120000));
      note(`${ci1.name}: waited 2 min for the restored mapping to sync to Pulse`);
    } catch (err) {
      const msg = String((err && err.message) || err).split(/\r?\n/)[0];
      console.log(
        `\n  *** RESTORE FAILED — ${member(PROJECT, 'CI', 1).name} is NOT mapped to ` +
        `${PROJECTS[PROJECT].workLocation}. Map them back BY HAND via DRS User Assignments. ` +
        `Reason: ${msg} ***\n`
      );
    }
  }
  if (uaContext) await uaContext.close();

  console.log('\n--- S3 findings ---');
  for (const f of findings) console.log(`  ${f}`);
  if (sessions) await sessions.close();
});

// --- S3a: demap CI_1, and prove it stuck ------------------------------------
test('S3a: a contractor can be demapped from the ground, and it persists', async () => {
  test.setTimeout(15 * 60 * 1000);
  const ci1 = member(PROJECT, 'CI', 1);

  const was = await isMapped(ua, { ...ci1, role: CI_ROLE }, placeFor(PROJECT));
  expect(was, `${ci1.name} must be mapped to begin with — run spec 40 first`).toBe(true);

  await ensureNotMapped(ua, { ...ci1, role: CI_ROLE }, placeFor(PROJECT));
  demapped = true; // from here on, afterAll MUST restore

  const now = await isMapped(ua, { ...ci1, role: CI_ROLE }, placeFor(PROJECT));
  expect(now, `${ci1.name} should no longer be mapped after demapping`).toBe(false);
  note(`S3a: ${ci1.name} demapped from ${PROJECTS[PROJECT].workLocation}`);
});

// --- S3b: the in-flight record keeps its own CI ----------------------------
test('S3b: the in-flight record still names its Contractor Incharge', async () => {
  test.setTimeout(10 * 60 * 1000);
  expect(demapped, 'S3a must have demapped CI_1 first').toBe(true);
  const record = claimRecord('rfi', `${PROJECT.toUpperCase()}_I_INTEGRITY`);
  const ci1 = member(PROJECT, 'CI', 1);

  await sessions.actAsAdmin();
  const after = await readRecordCi(record.code);
  expect(
    after,
    `S3b: the record's CI changed when its contractor was DEMAPPED — expected "${ci1.name}", got ` +
    `"${after}". A demap that blanks in-flight records would orphan live work.`
  ).toBe(ci1.name);
  note(`S3b: PASS — ${record.code} still names "${after}" with ${ci1.name} demapped`);
});

// --- S3c: a demapped-everywhere CI correctly cannot log in at all ----------
// CORRECTED 2026-11-25 (round 2) — see this file's header. The app owner
// confirmed Pulse requires at least one role mapped to grant login at all, so
// a user demapped from their only place being locked out is the CORRECT,
// by-design outcome, not a hazard. This test proves that outcome is real and
// SETTLED (not a transient DRS->Pulse sync artifact) by waiting out the sync
// window before checking, then asserting the lockout holds.
test('S3c: CI_1, now mapped nowhere, correctly cannot log into Pulse at all', async () => {
  test.setTimeout(10 * 60 * 1000);
  expect(demapped, 'S3a must have demapped CI_1 first').toBe(true);
  const ci1 = member(PROJECT, 'CI', 1);

  // DRS->Pulse SYNC DELAY (feedback_drs_pulse_wam_sync_delay.md): wait out the
  // window before concluding anything, so this isn't just catching a stale,
  // not-yet-synced read.
  await new Promise((r) => setTimeout(r, 120000));
  note('S3c: waited 2 min after the demap for Pulse to sync it');

  let threw = null;
  try {
    await sessions.actAs(ci1.email, PASSWORD);
  } catch (err) {
    threw = err;
  }
  expect(
    threw && /unauthorized-users|NO Pulse access/i.test(threw.message || ''),
    `S3c: expected ${ci1.name} (mapped nowhere) to be refused Pulse login entirely — instead got: ` +
    `${threw ? threw.message : 'login SUCCEEDED, which would mean Pulse let a roleless user in'}.`
  ).toBeTruthy();
  note(`S3c: PASS — ${ci1.name} is correctly refused Pulse login with no role mapped anywhere`);
});

// --- S3d: an admin still has a way out (CI_2 is still mapped) ---------------
test('S3d: the record is still reassignable — the other contractor is still offered', async () => {
  test.setTimeout(10 * 60 * 1000);
  expect(demapped, 'S3a must have demapped CI_1 first').toBe(true);
  const record = claimRecord('rfi', `${PROJECT.toUpperCase()}_I_INTEGRITY`);
  const ci2 = member(PROJECT, 'CI', 2);

  await sessions.actAsAdmin();
  const page = sessions.current();
  await page.goto(`${process.env.BASE_URL}${RFI_PENDING_OTHERS}`);
  await page.waitForLoadState('networkidle').catch(() => {});

  const reassign = new ReassignPage(page);
  await reassign.waitForGrid();
  const row = await reassign.scrollToRowById(record.code);
  await reassign.openReassign(row);
  await reassign.selectAssigneeType(CI_ROLE);

  const offered = await reassign.getEligibleAssigneeNames();
  await reassign.closeButton.click().catch(() => {});

  expect(
    offered.length,
    `S3d: with ${member(PROJECT, 'CI', 1).name} demapped, the "Assign to" list is EMPTY — so the ` +
    `record left behind cannot be reassigned to anybody, and there is no way out at all.`
  ).toBeGreaterThan(0);
  expect(
    offered,
    `S3d: ${ci2.name} is still WAM-mapped to this ground and should still be offered as a way out.`
  ).toContain(ci2.name);
  note(`S3d: PASS — ${offered.length} candidates offered (including ${ci2.name}) with CI_1 demapped`);
});
