const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { drsEnv, drsSuperAdmin } = require('../config/drs-environments');
const { environmentKey } = require('../config/environments');
const { nextBatchNumber, generateTypedUserIdentity, recordLastCreatedUser } = require('../utils/user-counter-utils');
const UserManagementUsersPage = require('../drs/pages/UserManagementUsersPage');
const UserAssignmentsPage = require('../drs/pages/UserAssignmentsPage');
const { adminFreshLogin } = require('../utils/helpers');
const {
  ROLE, Sessions, listedRoles, switchRole, planRecords, seedRecords, readList, dashboardTotals, filteredDashboard,
} = require('../utils/multi-role-flow');
const PLAN = require('../fixtures/drs/multi-role-users.json');

// ===========================================================================
// 74 — ONE PERSON, SEVERAL PULSE ROLES (app owner, 2026-11-04).
// docs/cr-drs-user-management-and-assignment-model.md §7.
//
// On the new model one user may hold several roles: an AGEL user Admin, CAD,
// SAD, PAD, PM, EL, QL, EE, QI; an SC user CI + CM; a TPIA user EE, EL, QI,
// QL (tests/fixtures/drs/multi-role-users.json). Once a user holds 2+ roles,
// Pulse shows a role dropdown beside the profile icon to switch between them.
//
// Every run creates the users FRESH (DRS User Management, positive path) and
// grants each role at its place in User Assignments, proven by reopening the
// place. Then, in Pulse (tests/utils/multi-role-flow.js):
//   * "Switch role" lists exactly the roles each person was given;
//   * RFIs (A-06c / BL07) and NCs (A-06c / BL02) are seeded to the stages in
//     the fixture's `seed` - 1 approved, 2 pending with CI, 2 with EE (v1, v2),
//     3 with QI (v1, v2, v3) - for each EE / QI pair, RFI and NC: 32 records;
//   * as CI / EE / QI each person's "Pending with me" holds exactly the
//     records they are in at that stage (fresh users: nothing else), and
//     "Approved" holds the approved ones;
//   * every hierarchy role (Admin, CAD, SAD, PAD, PM, EL, QL) sees every
//     seeded record on its dashboard (filtered to the seed's Work Areas),
//     and its unfiltered totals equal the .env Admin's dashboard filtered to
//     that role's scope.
// Leaves the records open (RFI ground: a Work Section each on BL07; NC ground:
// BL02, NC-only). About 2-3 hours.
// Run: npx cross-env DRS_ENV=dev PULSE_ENV=qa playwright test tests/specs/62_drs_pulse_multi_role_user.spec.js --project=chromium --workers=1
// ===========================================================================

const ENV = drsEnv();
const USERS = ((PLAN[ENV.key] || {}).users) || {};
const where = (p) => [p.cluster, p.site, p.workLocation].filter(Boolean).join(' > ') || '(full access)';

test.describe.configure({ mode: 'serial' });

test.describe(`One person, several Pulse roles (${ENV.key}) (74)`, () => {
  let context, um, ua, batch;
  const created = {}; // prefix -> user

  test.beforeAll(async ({ browser }) => {
    const pulseKey = environmentKey();
    if (!ENV.pairedPulse.includes(pulseKey)) {
      throw new Error(`PULSE_ENV "${pulseKey}" is not paired with DRS_ENV "${ENV.key}" (${ENV.pairedPulse.join(', ')})`);
    }
    context = await browser.newContext();
    const page = await context.newPage();
    um = new UserManagementUsersPage(page, ENV.userManagementUrl);
    ua = new UserAssignmentsPage(page, ENV.userManagementUrl);
    await um.login(drsSuperAdmin());
  });
  test.afterAll(async () => { if (context) await context.close(); });

  for (const [prefix, spec] of Object.entries(USERS)) {
    test(`create ${prefix} fresh (${spec.kind}${spec.vendor ? `, ${spec.vendor}` : ''})`, async () => {
      test.setTimeout(5 * 60 * 1000);
      if (batch == null) batch = nextBatchNumber();
      const identity = generateTypedUserIdentity(prefix, batch);
      const res = await um.createUser({ userType: spec.userType, vendor: spec.vendor || null, ...identity });
      console.log(`  ${prefix}: ${identity.name} <${identity.email}> -> ${res.status}`);
      expect(res.status, `create request for ${identity.email}`).toBeLessThan(400);
      const row = await um.findUser(identity.email);
      expect(row, `${identity.email} should be listed in Users after the create`).not.toBeNull();
      expect(row.status).toBe('Active');
      created[prefix] = {
        ...identity, kind: spec.kind, userType: spec.userType, vendor: spec.vendor || null,
        roles: Object.keys(spec.roles), role: Object.keys(spec.roles)[0],
        baseUrl: process.env.BASE_URL,
        createdIn: `drs-${ENV.key} user management (multi-role, spec 74)`,
        roleGranted: false,
        createdAt: new Date().toISOString(),
      };
      recordLastCreatedUser(prefix, created[prefix]);
    });
  }

  for (const [prefix, spec] of Object.entries(USERS)) {
    test(`grant ${prefix} every role: ${Object.keys(spec.roles).join(', ')}`, async () => {
      test.setTimeout(20 * 60 * 1000);
      const user = created[prefix];
      expect(user, `${prefix} was not created - see its create test`).toBeTruthy();
      // Admin and Super Admin are NOT offered in the Role dropdown for an AGEL
      // target (round 34, 2026-11-23) even under the User Management Admin
      // login - kept as a DOCUMENTED FAILING CASE (app owner: "keep it as bug
      // failing"), soft-failed here so it does not stop the other roles in
      // this user's set from being granted.
      for (const [role, place] of Object.entries(spec.roles)) {
        await ua.openUser(user.email);
        const res = await (async () => {
          await ua.pickRole(role);
          await ua.addPlace(place);
          return ua.save();
        })().catch((e) => {
          expect.soft(null, `${user.name}: ${role} @ ${where(place)}: ${e.message}`).not.toBeNull();
          console.log(`  ${user.name}: ${role} @ ${where(place)}: NOT GRANTED - ${e.message}`);
          return null;
        });
        await ua.closeModal().catch(() => {});
        if (!res) continue;
        console.log(`  ${user.name}: ${role} @ ${where(place)} -> ${res.status}`);
        expect(res.status, `save ${user.name} as ${role} @ ${where(place)}`).toBeLessThan(400);
        await ua.openUser(user.email);
        const held = await ua.readRolesHeld();
        expect((held[role] || []).some((p) => UserAssignmentsPage.placeMatches(p, place)),
        `${user.name} should hold ${role} @ ${where(place)} after Save`).toBe(true);
        await ua.closeModal();
      }
      recordLastCreatedUser(prefix, { ...user, roleGranted: true });
    });
  }

  // ---- Pulse ----------------------------------------------------------------
  const SEED = (PLAN[ENV.key] || {}).seed;
  const HIERARCHY = (PLAN[ENV.key] || {}).hierarchy || {};
  let sessions;
  let records = [];
  const byStage = (kind, ends, pair = null) => records
    .filter((r) => r.kind === kind && r.ends === ends && (!pair || r.pair === pair)).map((r) => r.code).sort();
  const sorted = (list) => [...new Set(list)].sort();

  test('Pulse: "Switch role" lists exactly the roles each person was given', async ({ browser }) => {
    test.setTimeout(30 * 60 * 1000);
    sessions = new Sessions(browser);
    for (const [prefix, spec] of Object.entries(USERS)) {
      const page = await sessions.page(created[prefix]);
      const listed = await listedRoles(page);
      console.log(`  ${created[prefix].name}: ${listed.join(', ')}`);
      expect(sorted(listed), `${created[prefix].name}'s Switch role menu`).toEqual(sorted(Object.keys(spec.roles)));
    }
  });

  test(`Pulse: seed RFIs (${SEED && SEED.rfiWorkArea}) and NCs (${SEED && SEED.ncWorkArea}) to every stage, both EE / QI pairs`, async () => {
    test.setTimeout(4 * 60 * 60 * 1000);
    records = planRecords(SEED, created);
    console.log(`  ${records.length} records: ${records.map((r) => r.key).join(', ')}`);
    await seedRecords(sessions, records, SEED);
    for (const r of records) expect(r.code, `${r.key} should have a code`).toBeTruthy();
    // Spec 75 (dashboard checks) reads these: which record sits where, and who is in it.
    const file = path.resolve(__dirname, '../fixtures/drs/multi-role-seeded-records.json');
    const all = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    all[environmentKey()] = {
      batch,
      seededAt: new Date().toISOString(),
      records: records.map((r) => ({
        key: r.key, kind: r.kind, stage: r.stage, pair: r.pair, ends: r.ends, code: r.code,
        ci: SEED.ci, ee: SEED.pairs[r.pair].EE, qi: SEED.pairs[r.pair].QI,
      })),
    };
    fs.writeFileSync(file, JSON.stringify(all, null, 2));
  });

  // What each person sees in each flow role: Pending with me = exactly the
  // records ending with them in that role; Approved includes the approved ones.
  const flowChecks = () => {
    const out = [{ user: created[SEED.ci], role: ROLE.CI, pending: (k) => byStage(k, 'CI'), approved: (k) => byStage(k, 'approved') }];
    for (const [pair, who] of Object.entries(SEED.pairs)) {
      out.push({ user: created[who.EE], role: ROLE.EE, pair, pending: (k) => byStage(k, 'EE', pair), approved: (k) => byStage(k, 'approved', pair) });
      out.push({ user: created[who.QI], role: ROLE.QI, pair, pending: (k) => byStage(k, 'QI', pair), approved: (k) => byStage(k, 'approved', pair) });
    }
    return out;
  };

  test('Pulse: as CI / EE / QI each person sees exactly the records they are in', async () => {
    test.setTimeout(60 * 60 * 1000);
    for (const c of flowChecks()) {
      const page = await sessions.page(c.user);
      await switchRole(page, c.role);
      for (const kind of ['rfi', 'nc']) {
        const pending = sorted(await readList(page, kind, 'pending'));
        console.log(`  ${c.user.name} as ${c.role}${c.pair ? ` (pair ${c.pair})` : ''}: ${kind.toUpperCase()} pending [${pending.join(', ')}]`);
        expect.soft(pending, `${c.user.name} as ${c.role}: ${kind.toUpperCase()} Pending with me`).toEqual(c.pending(kind));
        const approved = await readList(page, kind, 'approved');
        for (const code of c.approved(kind)) {
          expect.soft(approved, `${c.user.name} as ${c.role}: ${kind.toUpperCase()} Approved should list ${code}`).toContain(code);
        }
      }
    }
  });

  test('Pulse: every hierarchy role sees every seeded record; its totals = Admin filtered to its scope', async ({ browser }) => {
    test.setTimeout(90 * 60 * 1000);
    const admin = await adminFreshLogin(browser);
    try {
      const all = { rfi: records.filter((r) => r.kind === 'rfi').map((r) => r.code), nc: records.filter((r) => r.kind === 'nc').map((r) => r.code) };
      for (const [prefix, roles] of Object.entries(HIERARCHY)) {
        const page = await sessions.page(created[prefix]);
        for (const [role, scope] of Object.entries(roles)) {
          await switchRole(page, role);
          await new (require('../pages/DashboardPage'))(page).goToDashboard();
          const mine = await dashboardTotals(page);
          const adminView = Object.keys(scope).length ? (await filteredDashboard(admin.page, scope)).totals
            : (await admin.dashboard.goToDashboard(), await dashboardTotals(admin.page));
          console.log(`  ${created[prefix].name} as ${role}: RFI ${mine.rfi} / NC ${mine.nc}; Admin @ ${JSON.stringify(scope)}: RFI ${adminView.rfi} / NC ${adminView.nc}`);
          expect.soft(mine, `${role}'s dashboard totals should equal Admin's filtered to ${JSON.stringify(scope)}`).toEqual(adminView);
          for (const kind of ['rfi', 'nc']) {
            const area = kind === 'rfi' ? SEED.rfiWorkArea : SEED.ncWorkArea;
            const { codes } = await filteredDashboard(page, { workLocation: SEED.workLocation, workArea: area }, { kind });
            const missing = all[kind].filter((code) => !codes.includes(code));
            expect.soft(missing, `${created[prefix].name} as ${role}: seeded ${kind.toUpperCase()}s missing from the dashboard (${SEED.workLocation} / ${area})`).toEqual([]);
          }
        }
      }
    } finally {
      await admin.context.close().catch(() => {});
    }
  });

  test.afterAll(async () => { if (sessions) await sessions.closeAll(); });
});
