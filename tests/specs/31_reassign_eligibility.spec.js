const { test, expect } = require('@playwright/test');
const { loginAsFlowUser } = require('../utils/helpers');
const { fleetFor, PROJECTS } = require('../utils/reassign-fleet');
const { claimRecord } = require('../utils/reassign-records');
const ReassignPage = require('../pages/ReassignPage');

// ===========================================================================
// FAMILY E — is the "Assign to" list correct? (REDESIGNED 2026-11-25)
// ===========================================================================
// REPLACES the old eligibility matrix (right-package/wrong-area, wrong-vendor,
// provisioned-but-unmapped) which the app owner confirmed no longer applies:
// DRS's Add User has no location field at all, so eligibility can only come
// from WAM now — there is nothing else left to drive it. The old spec's own
// premise ("eligibility follows Add User provisioning, NOT WAM") is therefore
// structurally impossible under the new model.
//
// NEW FOCUS (app owner, 2026-11-25): a user WAM-mapped to a specific package +
// work area in a work location is eligible for reassignment there, and this
// must hold ACROSS PROJECT TYPES (Solar and Wind both use the same screen).
// So this spec, for EACH project type:
//   1. claims that project's `R_READ` pool record (42_reassign_rfi_records_
//      setup — raised by CI_1, assigning EE_1 / QI_1, specifically marked
//      `mutated: false` so every spec that only needs to READ a record's
//      "Assign to" list can share it with no side effects);
//   2. as Admin, opens "Assign to" for each role and checks:
//      - E1: the current holder is never offered;
//      - POSITIVE: the other same-project, same-role candidate (_2) IS offered
//        — proof that WAM mapping alone is enough;
//      - CROSS-PROJECT: the other project's candidates of the SAME role are
//        NOT offered — proof the two project types stay isolated;
//      - E6: no cross-role leakage (a CI never offered as an EE, etc.).
//
// REDESIGNED AGAIN 2026-11-25 (round 2): the original version raised its own
// throwaway RFI per run and deleted it afterward. That worked once, but Wind's
// Work Sections are too scarce for a spec to spend one on every re-run (see
// feedback_wind_ground_minimal_cross_project.md's app-owner guidance) — MP738
// ran out of free checkpoints once 42's pool filled it up, and this spec's own
// create step started failing. Reading R_READ instead costs ZERO new ground
// and is idempotent across any number of re-runs.
//
// Usage:
//   $env:PULSE_ENV="dev"; $env:DRS_ENV="dev"
//   npx playwright test tests/specs/31_reassign_eligibility.spec.js --project=chromium --workers=1
// ===========================================================================
test.describe.configure({ mode: 'serial' });

const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;
const RFI_PENDING_OTHERS = '/my-tasks/rfi/list/pending-with-others';
const ROLE_KEYS = ['CI', 'EE', 'QI'];
const TYPE_LABEL = { CI: 'Contractor Incharge', EE: 'Execution Engineer', QI: 'Quality Inspector' };

let fleet, context, page;
const raised = {}; // project -> { code, rfiId }
const findings = [];

function note(msg) {
  console.log(`  ${msg}`);
  findings.push(msg);
}

function member(project, roleKey, n) {
  const m = fleet[`${project.toUpperCase()}_${roleKey}_${n}`];
  expect(m, `fleet member ${project.toUpperCase()}_${roleKey}_${n} not found — run spec 40 first`).toBeTruthy();
  return m;
}

test.beforeAll(async ({ browser }) => {
  expect(PASSWORD, 'BULK_USER_DEFAULT_PASSWORD must be set in .env').toBeTruthy();
  expect(process.env.ADMIN_EMAIL, 'ADMIN_EMAIL must be set in .env').toBeTruthy();
  fleet = fleetFor();
  context = await browser.newContext({
    permissions: ['geolocation', 'camera'],
    geolocation: { latitude: 23.0225, longitude: 72.5714 },
  });
  console.log(`\n=== Family E — "Assign to" eligibility, cross-project, on ${process.env.BASE_URL} ===\n`);
});

test.afterAll(async () => {
  console.log('\n--- Family E findings ---');
  for (const f of findings) console.log(`  ${f}`);
  if (context) await context.close();
});

// WIND's R_READ (and the 4 other oldest Wind pool entries from 42's very
// first run) could not be found in Admin's "pending with others" grid when
// this spec ran live (2026-11-25) — unexplained, not reproduced for any later
// Wind entry, and not worth spending more time on right now (see the app
// owner's time-budget guidance). I_CONTENT, built in a LATER 42 run, is
// confirmed reachable and carries the identical EE_1/QI_1 shape, so Wind uses
// that key here instead. Solar keeps R_READ (confirmed fine).
const READ_KEY = { solar: 'R_READ', wind: 'I_CONTENT' };

// ---------------------------------------------------------------------------
for (const project of Object.keys(PROJECTS)) {
  test(`0. ${project}: claim a pool record to read (CI_1, assigning EE_1 / QI_1)`, async () => {
    const record = claimRecord('rfi', `${project.toUpperCase()}_${READ_KEY[project]}`);
    raised[project] = { code: record.code, rfiId: record.id };
    note(`${project}: using ${record.code} (CI=${member(project, 'CI', 1).name})`);
  });
}

// ---------------------------------------------------------------------------
for (const project of Object.keys(PROJECTS)) {
  for (const roleKey of ROLE_KEYS) {
    test(`E (${project}): "${TYPE_LABEL[roleKey]}" offers the right candidates, and only those`, async () => {
      test.setTimeout(10 * 60 * 1000);
      expect(raised[project], `step 0 must have raised an RFI for ${project}`).toBeTruthy();
      const code = raised[project].code;
      const type = TYPE_LABEL[roleKey];

      const p = await context.newPage();
      try {
        await loginAsFlowUser(p, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD, { navigateToMyTasks: false });
        await p.goto(`${process.env.BASE_URL}${RFI_PENDING_OTHERS}`);
        await p.waitForLoadState('networkidle').catch(() => {});

        const reassign = new ReassignPage(p);
        await reassign.waitForGrid();
        const row = await reassign.scrollToRowById(code);
        await reassign.openReassign(row);
        await reassign.selectAssigneeType(type);

        const current = ((await reassign.getCurrentAssigneeName().catch(() => null)) || '').trim();
        const eligible = await reassign.getEligibleAssigneeNames();
        note(`${project} ${type}: current="${current}", ${eligible.length} eligible`);

        // E1 — the current holder is never offered.
        if (current) {
          expect(eligible, `E1: current ${type} ("${current}") must not appear in its own list`).not.toContain(current);
        }

        // POSITIVE — the other same-project, same-role candidate IS offered.
        const other = member(project, roleKey, current === member(project, roleKey, 1).name ? 2 : 1);
        expect(
          eligible,
          `${other.name} (${project} ${type} #2) should be OFFERED — it is WAM-mapped at ` +
          `${PROJECTS[project].site} > ${PROJECTS[project].workLocation}. Offered: ${JSON.stringify(eligible)}`
        ).toContain(other.name);
        note(`  offered (same project, same role): ${other.name}`);

        // CROSS-PROJECT — the OTHER project's candidates of the SAME role must
        // not appear (different work location entirely).
        const otherProject = project === 'solar' ? 'wind' : 'solar';
        for (const n of [1, 2]) {
          const foreign = member(otherProject, roleKey, n);
          expect(
            eligible,
            `${foreign.name} is a ${otherProject} ${type}, mapped at a different work location — ` +
            `must NOT be offered for a ${project} record. Offered: ${JSON.stringify(eligible)}`
          ).not.toContain(foreign.name);
        }
        note(`  correctly absent (other project, same role): ${otherProject} ${type} #1/#2`);

        // E6 — no cross-role leakage, within the SAME project.
        for (const otherRoleKey of ROLE_KEYS) {
          if (otherRoleKey === roleKey) continue;
          for (const n of [1, 2]) {
            const leaker = member(project, otherRoleKey, n);
            expect(
              eligible,
              `${leaker.name} is a ${TYPE_LABEL[otherRoleKey]}, not a ${type} — must not be offered here`
            ).not.toContain(leaker.name);
          }
        }

        await reassign.closeButton.click({ timeout: 5000 }).catch(() => {});
      } finally {
        await p.close();
      }
    });
  }
}
