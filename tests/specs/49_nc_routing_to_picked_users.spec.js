const { test, expect } = require('@playwright/test');
const { createSessionFactory } = require('../utils/reassign-session');
const { waitForPendingWith } = require('../utils/pending-with-me');
const { openFromPendingWithMe } = require('../utils/nc-nav');
const { createData, resolveUser, createNcWithAssignees, readRecordCode } = require('../utils/create-data');
const NCResponsePage = require('../pages/NCResponsePage');
const NCReviewPage = require('../pages/NCReviewPage');

// ===========================================================================
// 61 — AN NC GOES ONLY TO THE USERS ITS CREATOR PICKED (CR5 / CR6).
// docs/cr-drs-user-management-and-assignment-model.md §7. NC's twin of spec 60.
//
// The NC view shows only the creator, not the picked users (2026-11-02), so
// this is proven in the users' "Pending with me":
//   1. the QI raises a DECOY NC picking CI-B / EE-B (same roles, mapped on the
//      same Work location), then the REAL NC picking CI-A / EE-A;
//   2. CI-B's list shows the decoy and NOT the real NC; CI-B responds to the
//      decoy. CI-A has the real NC (not the decoy) and responds;
//   3. the same for EE-B / EE-A, who approve;
//   4. the creating QI closes both.
// The decoy makes each "NOT" a real check: it proves the list being read shows
// records. Both NCs end closed.
//
// Users / who is "not picked": tests/fixtures/pulse-create-data.json (nc.form,
// ncRouting); all mapped on A-06c by specs 56/57. Positive path only. An NC
// does not consume its Work Section.
//
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/49_nc_routing_to_picked_users.spec.js --workers=1
// ===========================================================================

const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;
const data = createData() || {};
const routing = data.ncRouting;

test.describe.configure({ mode: 'serial' });

test.describe('NC routing to the picked CI and EE', () => {
  test.skip(!data.nc || !routing, 'no nc / ncRouting block for this PULSE_ENV in tests/fixtures/pulse-create-data.json');

  let sessions, creator;
  const codes = {};
  const picked = {};
  const notPicked = {};

  test.beforeAll(async ({ browser }) => {
    sessions = createSessionFactory(browser, { log: (m) => console.log(`  ${m}`) });
    creator = resolveUser(routing.creator);
    for (const role of ['CI', 'EE']) {
      picked[role] = resolveUser(routing.picked[role]);
      notPicked[role] = resolveUser(routing.notPicked[role]);
      expect(picked[role].email && notPicked[role].email, `${role}: picked and not-picked users need an email`).toBeTruthy();
      expect(notPicked[role].name, `${role}: the "not picked" user must differ from the picked one`).not.toBe(picked[role].name);
    }
  });

  test.afterAll(async () => {
    if (sessions) await sessions.close();
  });

  // CI responds; EE / QI approve.
  async function actOn(role, member, code) {
    const page = sessions.current();
    await openFromPendingWithMe(page, code);
    if (role === 'CI') {
      const response = new NCResponsePage(page);
      await response.fillResponse({
        rootCause: `Automated root cause - routing check (${member.name})`,
        correctiveActions: `Automated corrective actions - routing check (${member.name})`,
      });
      await response.submitResponse();
      console.log(`  ${member.name} responded to ${code}`);
    } else {
      await new NCReviewPage(page).approve();
      console.log(`  ${member.name} approved ${code}`);
    }
  }

  test('QI raises the decoy NC (CI-B / EE-B) and the real one (CI-A / EE-A)', async () => {
    test.setTimeout(30 * 60 * 1000);
    const page = await sessions.actAs(creator.email, PASSWORD);
    for (const [which, assignees] of [['decoy', routing.notPicked], ['real', routing.picked]]) {
      const res = await createNcWithAssignees(page, data.nc, { creator: routing.creator, assignees }, creator);
      codes[which] = await readRecordCode(page, 'nc', res.id, res.code);
      console.log(`  ${which} NC ${codes[which]}: CI ${res.picked.CI}, EE ${res.picked.EE}`);
    }
  });

  for (const role of ['CI', 'EE']) {
    test(`${role}: the real NC reaches only the picked ${role}`, async () => {
      test.setTimeout(30 * 60 * 1000);
      test.skip(!codes.real || !codes.decoy, 'no NCs from the create step');

      await sessions.actAs(notPicked[role].email, PASSWORD);
      const theirs = await waitForPendingWith(sessions.current(), 'nc', codes.decoy);
      console.log(`  not-picked ${role} ${notPicked[role].name}: ${theirs.length} rows, decoy listed, real ${theirs.includes(codes.real) ? 'LISTED' : 'not listed'}`);
      expect(theirs, `${codes.real} must NOT be in the not-picked ${role} ${notPicked[role].name}'s Pending with me`).not.toContain(codes.real);
      await actOn(role, notPicked[role], codes.decoy);

      await sessions.actAs(picked[role].email, PASSWORD);
      const mine = await waitForPendingWith(sessions.current(), 'nc', codes.real);
      expect(mine, `${codes.decoy} (the decoy) must NOT be in the picked ${role}'s list either`).not.toContain(codes.decoy);
      console.log(`  picked ${role} ${picked[role].name}: ${mine.length} rows, real listed, decoy not listed`);
      await actOn(role, picked[role], codes.real);
    });
  }

  test('the creating QI closes both NCs', async () => {
    test.setTimeout(20 * 60 * 1000);
    test.skip(!codes.real || !codes.decoy, 'no NCs from the create step');
    await sessions.actAs(creator.email, PASSWORD);
    for (const code of [codes.decoy, codes.real]) {
      await waitForPendingWith(sessions.current(), 'nc', code);
      await actOn('QI', creator, code);
    }
  });
});
