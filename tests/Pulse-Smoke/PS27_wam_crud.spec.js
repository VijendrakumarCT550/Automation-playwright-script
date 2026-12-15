// ===========================================================================
// Pulse-Smoke, Stage 27 — WAM CRUD. Queue item 11 (app owner, 2026-12-11:
// build order 13 -> 14 -> 15 -> 11; this is the last of the four).
//
// KEPT DELIBERATELY SIMPLE (app owner's own words): no new project setup, no
// multiple fresh user creation. Deep/full WAM CRUD coverage (demap, patch/
// update, all 10 roles) already lives in the DRS specs 50-55 — this stage
// does not re-duplicate that depth. It proves the fixed Pulse-Smoke roster's
// own existing mapping can be read, updated (package exclusion), deleted
// (demap) and re-created (remap) — ONE role, ONE place, reusing what PS01 +
// PS02 already created/mapped — and ends in exactly the state it started in,
// since every other Pulse-Smoke stage (PS24 dashboard, PS25 reports) relies
// on every fixed-roster role holding its place at both GROUND work locations.
//
// Role chosen: EE (Execution Engineer) at A-06c. Package-level exclusion
// cards only exist for package-scoped field roles (CI/EE/QI/CM) — confirmed
// live: Plot Admin/PM/EL/QL's held-place card is "All work areas" with no
// per-package breakdown at all, so the Update (exclusion) step needs one of
// the package-scoped roles, not a place-only one.
// ===========================================================================
const { test, expect } = require('@playwright/test');
const { openPulseSmokeUserManagement } = require('../utils/pulse-smoke-drs-nav');
const { ensureMapped, ensureNotMapped, isMapped, ensureExclusion } = require('../utils/drs-wam');
const { loadUsers } = require('../utils/pulse-smoke-users');
const { ROLE_CONFIGS, CLUSTER, SITE } = require('../fixtures/pulse-smoke/roles');

test.describe.configure({ mode: 'serial' });

test.describe('Pulse-Smoke Stage 27 - WAM CRUD (EE @ A-06c, simple)', () => {
  const place = { cluster: CLUSTER, site: SITE, workLocation: 'A-06c' };
  let user;

  test.beforeAll(() => {
    const users = loadUsers();
    if (!users.EE) {
      throw new Error('Pulse-Smoke EE user missing — run PS01_user_creation first.');
    }
    user = { ...users.EE, role: ROLE_CONFIGS.EE.role };
  });

  test('read: EE already holds Execution Engineer @ A-06c (set up by PS01/PS02)', async ({ browser }) => {
    test.setTimeout(5 * 60 * 1000);
    const { context, ua } = await openPulseSmokeUserManagement(browser);
    try {
      expect(await isMapped(ua, user, place), `${user.name} should already hold Execution Engineer @ A-06c`).toBe(true);
    } finally {
      await context.close();
    }
  });

  test('update: exclude then re-include the Civil package for EE @ A-06c', async ({ browser }) => {
    test.setTimeout(5 * 60 * 1000);
    const { context, ua } = await openPulseSmokeUserManagement(browser);
    try {
      await ensureExclusion(ua, user, place, 'Civil', 'ALL', true);
      console.log(`  EE (${user.name}): Civil excluded @ A-06c`);
      await ensureExclusion(ua, user, place, 'Civil', 'ALL', false);
      console.log(`  EE (${user.name}): Civil re-included @ A-06c (restored)`);
    } finally {
      await context.close();
    }
  });

  test('delete then create: demap EE from A-06c, then remap it back', async ({ browser }) => {
    test.setTimeout(5 * 60 * 1000);
    const { context, ua } = await openPulseSmokeUserManagement(browser);
    try {
      await ensureNotMapped(ua, user, place);
      expect(await isMapped(ua, user, place), `${user.name} should no longer hold Execution Engineer @ A-06c`).toBe(false);
      console.log(`  EE (${user.name}): demapped from A-06c`);

      await ensureMapped(ua, user, place);
      expect(await isMapped(ua, user, place), `${user.name} should hold Execution Engineer @ A-06c again`).toBe(true);
      console.log(`  EE (${user.name}): remapped @ A-06c (restored)`);
    } finally {
      await context.close();
    }
  });
});
