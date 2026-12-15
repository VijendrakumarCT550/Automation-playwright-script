const { test, expect } = require('@playwright/test');
const { loginAsFlowUser } = require('../utils/helpers');
const { fleetFor, PROJECTS } = require('../utils/reassign-fleet');
const { claimRecord } = require('../utils/reassign-records');
const ReassignPage = require('../pages/ReassignPage');

// ===========================================================================
// FAMILY R — WHO MAY REASSIGN WHOM (docs/reassignment-scenarios.md section 3,
// Family R). REDESIGNED 2026-11-25 for the cross-project fleet (see
// reassign-fleet.js's header) — RE-ADDED the non-Admin reassigner tiers
// (CM/EL/QL/PM) the app owner asked to keep testing, now ONE of each per
// project type rather than one shared pair. The rules, as confirmed by the
// app owner:
//
//   Contractor Manager -> Contractor In-Charge
//   Execution Lead     -> Execution Engineer
//   Quality Lead       -> Quality Inspector
//   Project Manager    -> Execution Engineer, Quality Inspector
//   Admin              -> all three
//
// THIS IS THE FAMILY WHERE A BUG COSTS THE MOST. Eligibility (Family E,
// spec 41) is about which NAMES a permitted reassigner sees; this is about
// whether the reassigner should be able to re-route that work AT ALL. A leak
// here lets one discipline's manager move another discipline's inspection
// work.
//
// READ-ONLY. Every case opens the modal, reads it and closes without
// submitting, so this spec needs no ground of its own, cannot strand a
// record, and can be re-run any number of times.
//
// THE ASSERTION IS ROLE-SHAPED, NOT POSITIONAL. The modal ADAPTS: a role
// permitted exactly one type gets a single dropdown holding PEOPLE and no
// type choice at all, while Admin gets two. So each case below asks what a
// dropdown CONTAINS (role names => the type picker) rather than reading
// `.first()` — the mistake that made the 2026-09-16 recon report a leak that
// did not exist.
//
// Acts on each project's own pool R_READ record (32_reassign_rfi_records_setup).
//
// Usage:
//   $env:PULSE_ENV="dev"; $env:DRS_ENV="dev"
//   npx playwright test tests/specs/34_reassign_permissions.spec.js --project=chromium --workers=1
// ===========================================================================
test.describe.configure({ mode: 'serial' });

const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;
const RFI_PENDING_OTHERS = '/my-tasks/rfi/list/pending-with-others';

// A combobox is the TYPE picker only if its options are role names.
const ROLE_WORDS = /contractor in-?charge|execution engineer|quality inspector/i;

const SINGLE_TYPE_ROLES = [
  { roleKey: 'CM', role: 'Contractor Manager', mayReassign: 'Contractor Incharge', ownRole: 'CI', foreignRoles: ['EE', 'QI'] },
  { roleKey: 'EL', role: 'Execution Lead', mayReassign: 'Execution Engineer', ownRole: 'EE', foreignRoles: ['CI', 'QI'] },
  { roleKey: 'QL', role: 'Quality Lead', mayReassign: 'Quality Inspector', ownRole: 'QI', foreignRoles: ['CI', 'EE'] },
];

let context, page, fleet;
const findings = [];

function note(msg) {
  findings.push(msg);
  console.log(`  ${msg}`);
}

// WIND_R_READ (42's first-run batch) was found unreachable in Admin's
// "pending with others" grid when this was run live (2026-11-25) — unexplained,
// not worth more time on right now. I_CONTENT (a later 42 run) is confirmed
// reachable; this spec only needs ANY record a reassigner can open, so it uses
// that instead for Wind.
const READ_KEY = { solar: 'R_READ', wind: 'I_CONTENT' };

function reassignerKey(project, roleKey) {
  return `${project.toUpperCase()}_${roleKey}`;
}
function candidateKey(project, roleKey, n) {
  return `${project.toUpperCase()}_${roleKey}_${n}`;
}

// Opens `record`'s Reassign modal as whoever is currently logged in. Returns
// the dialog's dropdowns, or null when the row is not reachable at all.
async function openModalOnPoolRecord(record, label) {
  await page.goto(`${process.env.BASE_URL}${RFI_PENDING_OTHERS}`);
  await page.waitForLoadState('networkidle').catch(() => {});

  const reassign = new ReassignPage(page);
  await reassign.waitForGrid();

  const row = await reassign.scrollToRowById(record.code).catch((err) => {
    note(`${label}: ${record.code} is not in this reassigner's list — ${String(err.message).split('\n')[0]}`);
    return null;
  });
  if (!row) return null;

  await reassign.openReassign(row);
  const dump = await reassign.dumpDialogComboboxes();
  return { reassign, dump };
}

test.beforeAll(async ({ browser }) => {
  expect(PASSWORD, 'BULK_USER_DEFAULT_PASSWORD must be set in .env').toBeTruthy();
  fleet = fleetFor();
  context = await browser.newContext();
  page = await context.newPage();
  console.log(`\n=== Family R — who may reassign whom, cross-project, on ${process.env.BASE_URL} ===\n`);
});

test.afterAll(async () => {
  console.log('\n--- Family R findings ---');
  for (const f of findings) console.log(`  ${f}`);
  if (context) await context.close();
});

// --- R1..R3: the single-type roles, one check per project -----------------
for (const project of Object.keys(PROJECTS)) {
  for (const { roleKey, role, mayReassign, ownRole, foreignRoles } of SINGLE_TYPE_ROLES) {
    test(`R (${project}): ${role} may reassign ${mayReassign}, and nothing else`, async () => {
      test.setTimeout(15 * 60 * 1000);
      const record = claimRecord('rfi', `${project.toUpperCase()}_${READ_KEY[project]}`);
      const user = fleet[reassignerKey(project, roleKey)];
      expect(user && user.email, `${reassignerKey(project, roleKey)} must be in the fleet — run spec 40 first`).toBeTruthy();

      await loginAsFlowUser(page, user.email, PASSWORD);
      const opened = await openModalOnPoolRecord(record, role);
      expect(
        opened,
        `${role} could not open the Reassign modal on ${record.code}. A reassigner only sees ` +
        `records in the work location it is MAPPED to, so check its WAM before reading this ` +
        `as a permission failure.`
      ).toBeTruthy();

      const { reassign, dump } = opened;
      const typeBox = dump.boxes.find((b) => b.options.some((o) => ROLE_WORDS.test(o)));
      const peopleBox = dump.boxes.find((b) => b !== typeBox);

      // (a) No type choice at all — the permission is enforced by ABSENCE.
      expect(
        typeBox,
        `${role} is permitted exactly one assignee type (${mayReassign}), so the modal must offer ` +
        `no type choice. It offered: ${JSON.stringify(typeBox && typeBox.options)}`
      ).toBeFalsy();

      expect(peopleBox, `${role}'s modal should still offer a list of people to assign to`).toBeTruthy();
      const offered = peopleBox.options;
      note(`${project} ${role}: 1 dropdown "${peopleBox.label}", ${offered.length} people, no type choice`);

      // (b) The people offered include the right ROLE — the fleet's own
      //     candidates of `ownRole`, same project.
      const ownNames = [1, 2].map((n) => fleet[candidateKey(project, ownRole, n)]).filter(Boolean).map((m) => m.name);
      const ownPresent = ownNames.filter((n) => offered.includes(n));
      expect(
        ownPresent.length,
        `${project} ${role}'s list should contain at least one fleet ${mayReassign} (looked for ${JSON.stringify(ownNames)}). ` +
        `Offered: ${JSON.stringify(offered.slice(0, 12))}`
      ).toBeGreaterThan(0);

      // (c) ...and NOBODY of another role — the leak test.
      for (const foreignRole of foreignRoles) {
        for (const n of [1, 2]) {
          const foreign = fleet[candidateKey(project, foreignRole, n)];
          if (!foreign) continue;
          expect(
            offered,
            `LEAK: ${role} may reassign only ${mayReassign}, but its list offers ` +
            `${candidateKey(project, foreignRole, n)} (${foreign.name}), a ${foreign.role}.`
          ).not.toContain(foreign.name);
        }
      }
      note(`${project} ${role}: offers ${ownPresent.length} fleet ${mayReassign}(s), no cross-role names`);

      await reassign.closeButton.click().catch(() => {});
    });
  }
}

// --- R4: Admin, once (not project-scoped — Admin sees everything) ---------
test('R: Admin may reassign all three types', async () => {
  test.setTimeout(15 * 60 * 1000);
  const record = claimRecord('rfi', 'SOLAR_R_READ');

  await loginAsFlowUser(page, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD, {
    navigateToMyTasks: false,
  });
  const opened = await openModalOnPoolRecord(record, 'Admin');
  expect(opened, `Admin could not open the Reassign modal on ${record.code}`).toBeTruthy();

  const { reassign, dump } = opened;
  const typeBox = dump.boxes.find((b) => b.options.some((o) => ROLE_WORDS.test(o)));
  expect(typeBox, 'Admin must get a type dropdown — it is the one role that chooses between all three').toBeTruthy();

  for (const type of ['Contractor Incharge', 'Execution Engineer', 'Quality Inspector']) {
    expect(
      typeBox.options.some((o) => o.includes(type)),
      `Admin's type list must offer "${type}". It offered: ${JSON.stringify(typeBox.options)}`
    ).toBeTruthy();
  }
  note(`Admin: type dropdown offers ${JSON.stringify(typeBox.options)}`);

  await reassign.closeButton.click().catch(() => {});
});

// --- R5: Project Manager — THE KNOWN DEFECT, one project is enough --------
//
// MARKED test.fail() DELIBERATELY: this asserts the rule as the app owner's
// "Reassignment Rules by Role" screen states it, and the app does NOT
// currently meet it (measured on pulse-qa and pulse-test, pre-DRS-migration;
// not yet re-confirmed on dev — if this now PASSES, that is real news, not a
// broken test, per the comment below).
//
// WHY test.fail() RATHER THAN A SKIP OR AN INVERTED ASSERTION. A skip records
// nothing and rots quietly. Asserting the app's CURRENT behaviour would bake
// the defect in as the expectation. test.fail() encodes exactly what is true:
// the rule is known, the app does not meet it, and IF THIS TEST EVER PASSES
// the run goes red — the signal that the app changed and this file needs its
// verdict updated.
test('R (solar): Project Manager may reassign Execution Engineer and Quality Inspector', async () => {
  test.fail();
  test.setTimeout(15 * 60 * 1000);
  const record = claimRecord('rfi', 'SOLAR_R_READ');

  const user = fleet[reassignerKey('solar', 'PM')];
  expect(user && user.email, `${reassignerKey('solar', 'PM')} must be in the fleet`).toBeTruthy();

  await loginAsFlowUser(page, user.email, PASSWORD);
  const opened = await openModalOnPoolRecord(record, 'Project Manager');
  expect(opened, `Project Manager could not open the Reassign modal on ${record.code}`).toBeTruthy();

  const { reassign, dump } = opened;
  const typeBox = dump.boxes.find((b) => b.options.some((o) => ROLE_WORDS.test(o)));
  expect(typeBox, 'Project Manager gets a type dropdown — it may reassign more than one type').toBeTruthy();

  const offered = typeBox.options;
  note(`Project Manager: type dropdown offers ${JSON.stringify(offered)}`);

  expect(
    offered.some((o) => /quality inspector/i.test(o)),
    `Project Manager must be able to reassign a Quality Inspector. Offered: ${JSON.stringify(offered)}`
  ).toBeTruthy();
  expect(
    offered.some((o) => /contractor in-?charge/i.test(o)),
    `Project Manager must NOT be offered Contractor Incharge — that is contractor work. ` +
    `Offered: ${JSON.stringify(offered)}`
  ).toBeFalsy();

  await reassign.closeButton.click().catch(() => {});
});
