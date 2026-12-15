const { test, expect } = require('@playwright/test');
const {
  wamPlan, skipUnlessConfirmed, where, openUserManagement, ensureWamUsers, ensureMapped, ensureNotMapped,
  pulseAccess, offeredToCreators,
} = require('../utils/drs-wam');
const { loginFreshRoleSession } = require('../utils/helpers');
const { createData, envFlowUser, createNcWithAssignees, readRecordCode } = require('../utils/create-data');
const { readRoutedUsers } = require('../utils/pending-with-me');

// ===========================================================================
// 64 — WAM (new model): "REMOVE FROM THIS PLACE" (demap). (W3)
// docs/cr-drs-user-management-and-assignment-model.md §7, CR2 + CR6.
//
// Every vendor-type user (AGEL / SC / TPIA / TA, spec 73) holding a package
// role is removed from `place`: the x ("Remove from this place") on their
// card, then Save. Reopening the place proves the card is gone. `place` is
// each user's ONLY place, so in Pulse:
//   * every one of them (any role / kind) is refused at login: "You do not
//     have access to this application. Please contact the administrator ...
//     for access." (app owner, 2026-11-04: expected for a user holding no
//     place at all);
//   * a creator's picker for their role no longer offers `pulseUsers` (at
//     `probeArea`).
// CR6, a record already assigned stays assigned: BEFORE the removal the .env
// QI raises an NC on `recordCheck.workArea` with AGELuserEE as its EE (and the
// .env CI as CI). After the removal the NC's row, read by the .env CI (it is
// pending with them), must still name that EE.
//
// Whether a removed user can still ACT on that record is not asserted (open
// question 2 in the CR doc). The NC is left open, pending with the .env CI,
// on NC-only ground. afterAll maps the users back, so the other WAM specs
// start from "mapped". Positive path only. Data: wam-scenarios.json.
// Run: npx cross-env DRS_ENV=dev PULSE_ENV=qa playwright test tests/specs/52_drs_wam_remove_from_place.spec.js --project=chromium --workers=1
// ===========================================================================

test.describe.configure({ mode: 'serial' });
const plan = wamPlan();

test.describe('WAM new model - remove a user from a place (64)', () => {
  skipUnlessConfirmed(test, plan);
  let um;
  let pulseUsers;
  let allUsers;
  let record;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(20 * 60 * 1000);
    um = await openUserManagement(browser);
    pulseUsers = Object.values(await ensureWamUsers(um.um, plan.pulseUsers));
    allUsers = [...pulseUsers, ...Object.values(await ensureWamUsers(um.um, plan.drsOnlyUsers))];
    for (const user of allUsers) await ensureMapped(um.ua, user, plan.place);
  });
  test.afterAll(async () => {
    test.setTimeout(30 * 60 * 1000); // maps all 11 back
    if (!um) return;
    for (const user of allUsers || []) {
      await ensureMapped(um.ua, user, plan.place).catch((e) => console.log(`  afterAll: could not map ${user.name} back: ${e.message}`));
    }
    await um.context.close();
  });

  test(`before: every Pulse-side user is offered to a creator at ${plan && plan.probeArea}`, async ({ browser }) => {
    test.setTimeout(30 * 60 * 1000);
    const offered = await offeredToCreators(browser, pulseUsers, [{ pkg: plan.areaPackage, workArea: plan.probeArea }], plan);
    for (const user of pulseUsers) {
      expect(Object.values(offered)[0][user.name], `${user.name} should be offered to a creator before the removal`).toBeTruthy();
    }
  });

  test('before: an NC is raised with AGELuserEE as its EE', async ({ browser }) => {
    test.setTimeout(15 * 60 * 1000);
    const ee = pulseUsers.find((u) => u.role === 'Execution Engineer');
    const nc = createData().nc;
    const ci = envFlowUser('CI');
    const { context, page } = await loginFreshRoleSession(browser, 'QI');
    try {
      const made = await createNcWithAssignees(page, { ...nc, form: { ...nc.form, workArea: plan.recordCheck.workArea } },
        { creator: 'QI', assignees: { CI: ci.name, EE: ee.name } }, envFlowUser('QI'));
      record = { ...made, code: await readRecordCode(page, 'nc', made.id, made.code), ee };
      console.log(`  raised ${record.code} (EE ${ee.name}, CI ${ci.name})`);
    } finally {
      await context.close();
    }
    const { context: ciCtx, page: ciPage } = await loginFreshRoleSession(browser, 'CI');
    try {
      const routed = await readRoutedUsers(ciPage, 'nc', record.code);
      expect(routed.EE, `${record.code} should name ${ee.name} as its EE`).toContain(ee.name);
    } finally {
      await ciCtx.close();
    }
  });

  test(`remove every user from ${plan && where(plan.place)} and Save`, async () => {
    test.setTimeout(30 * 60 * 1000);
    for (const user of allUsers) {
      expect(await ensureNotMapped(um.ua, user, plan.place), `${user.name} was mapped, so a removal should have been made`).toBe(true);
    }
  });

  test('after: each user (no place left) is refused by Pulse, and gone from the creators\' pickers', async ({ browser }) => {
    test.setTimeout(60 * 60 * 1000);
    for (const user of allUsers) {
      expect(await pulseAccess(browser, user),
        `${user.name} (${user.role}) holds no place now, so Pulse should refuse them ("You do not have access to this application")`).toBe(false);
    }
    const offered = await offeredToCreators(browser, pulseUsers, [{ pkg: plan.areaPackage, workArea: plan.probeArea }], plan);
    for (const user of pulseUsers) {
      expect(Object.values(offered)[0][user.name], `${user.name} must not be offered to a creator once removed`).toBe(false);
    }
  });

  test('after: the NC raised before the removal still names its EE (CR6)', async ({ browser }) => {
    test.setTimeout(10 * 60 * 1000);
    expect(record, 'no NC was raised - see the "before" test').toBeTruthy();
    const { context, page } = await loginFreshRoleSession(browser, 'CI');
    try {
      const routed = await readRoutedUsers(page, 'nc', record.code);
      expect(routed.EE, `${record.code} should still name ${record.ee.name} as its EE after the removal`).toContain(record.ee.name);
      console.log(`  ${record.code} still routed to ${JSON.stringify(routed)} - left open, pending with the CI`);
    } finally {
      await context.close();
    }
  });
});
