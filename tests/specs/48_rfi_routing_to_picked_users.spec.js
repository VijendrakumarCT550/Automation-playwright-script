const { test, expect } = require('@playwright/test');
const { createSessionFactory } = require('../utils/reassign-session');
const { waitForPendingWith } = require('../utils/pending-with-me');
const { openFromPendingWithMe } = require('../utils/rfi-nav');
const { createData, resolveUser, createRfiWithAssignees, readRecordCode } = require('../utils/create-data');
const RFIReviewPage = require('../pages/RFIReviewPage');

// ===========================================================================
// 60 — AN RFI GOES ONLY TO THE USERS ITS CREATOR PICKED (CR5 / CR6).
// docs/cr-drs-user-management-and-assignment-model.md §7.
//
// The record view does not show the picked EE / QI (2026-11-02), so this is
// proven where it matters, in the users' "Pending with me":
//   1. the CI raises a DECOY RFI picking EE-B / QI-B (same roles, mapped on the
//      same Work location), then the REAL RFI picking EE-A / QI-A;
//   2. EE-B's list shows the decoy (so it demonstrably lists records) and NOT
//      the real RFI; EE-B approves the decoy. EE-A has the real RFI and
//      approves it;
//   3. the same for QI-B / QI-A.
// Under the old model every EE / QI mapped to the area got every RFI, so the
// "NOT" in step 2/3 is the new rule. The decoy is what makes it a real check:
// without it the not-picked users' lists were empty (first run, 0 rows), which
// cannot tell "withheld" from "showed nothing". Both RFIs end approved.
//
// Users / who is "not picked": tests/fixtures/pulse-create-data.json (rfi,
// rfiRouting); all mapped on A-06c by specs 56/57. Positive path only;
// consumes two Work Sections.
//
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/48_rfi_routing_to_picked_users.spec.js --workers=1
// ===========================================================================

const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;
const data = createData() || {};

test.describe.configure({ mode: 'serial' });

test.describe('RFI routing to the picked EE and QI', () => {
  test.skip(!data.rfi || !data.rfiRouting, 'no rfi / rfiRouting block for this PULSE_ENV in tests/fixtures/pulse-create-data.json');

  let sessions;
  const codes = {};
  const picked = {};
  const notPicked = {};

  test.beforeAll(async ({ browser }) => {
    sessions = createSessionFactory(browser, { log: (m) => console.log(`  ${m}`) });
    for (const role of ['EE', 'QI']) {
      picked[role] = resolveUser(data.rfi.assignees[role]);
      notPicked[role] = resolveUser(data.rfiRouting.notPicked[role]);
      expect(picked[role].email && notPicked[role].email, `${role}: picked and not-picked users need an email`).toBeTruthy();
      expect(notPicked[role].name, `${role}: the "not picked" user must differ from the picked one`).not.toBe(picked[role].name);
    }
  });

  test.afterAll(async () => {
    if (sessions) await sessions.close();
  });

  async function approveAs(member, code) {
    const page = sessions.current();
    await openFromPendingWithMe(page, code);
    const review = new RFIReviewPage(page);
    await review.expandAllChecklist();
    await review.approve();
    console.log(`  ${member.name} approved ${code}`);
  }

  test('CI raises the decoy RFI (EE-B / QI-B) and the real one (EE-A / QI-A)', async () => {
    test.setTimeout(30 * 60 * 1000);
    const creator = resolveUser(data.rfi.creator);
    const page = await sessions.actAs(creator.email, PASSWORD);
    for (const [which, assignees] of [['decoy', data.rfiRouting.notPicked], ['real', data.rfi.assignees]]) {
      const res = await createRfiWithAssignees(page, { ...data.rfi, assignees }, creator);
      codes[which] = await readRecordCode(page, 'rfi', res.id, res.code);
      console.log(`  ${which} RFI ${codes[which]}: EE ${res.picked.EE}, QI ${res.picked.QI}`);
    }
  });

  for (const role of ['EE', 'QI']) {
    test(`${role}: the real RFI reaches only the picked ${role}`, async () => {
      test.setTimeout(30 * 60 * 1000);
      test.skip(!codes.real || !codes.decoy, 'no RFIs from the create step');

      await sessions.actAs(notPicked[role].email, PASSWORD);
      const theirs = await waitForPendingWith(sessions.current(), 'rfi', codes.decoy);
      console.log(`  not-picked ${role} ${notPicked[role].name}: ${theirs.length} rows, decoy listed, real ${theirs.includes(codes.real) ? 'LISTED' : 'not listed'}`);
      expect(theirs, `${codes.real} must NOT be in the not-picked ${role} ${notPicked[role].name}'s Pending with me`).not.toContain(codes.real);
      await approveAs(notPicked[role], codes.decoy);

      await sessions.actAs(picked[role].email, PASSWORD);
      const mine = await waitForPendingWith(sessions.current(), 'rfi', codes.real);
      expect(mine, `${codes.decoy} (the decoy) must NOT be in the picked ${role}'s list either`).not.toContain(codes.decoy);
      console.log(`  picked ${role} ${picked[role].name}: ${mine.length} rows, real listed, decoy not listed`);
      await approveAs(picked[role], codes.real);
    });
  }
});
