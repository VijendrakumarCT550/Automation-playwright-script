const { test, expect } = require('../config/test-base');
const { ensurePulseSmokeUsers } = require('../utils/pulse-smoke-users');
const { ROLE_CONFIGS } = require('../fixtures/pulse-smoke/roles');

// ===========================================================================
// Pulse-Smoke, stage 1 — USER CREATION, all 11 Pulse roles (app owner,
// 2026-12-09).
//
// Pulse-Smoke now owns a FIXED, permanent roster of its own DRS-created
// users — Admin, Cluster/Site/Plot Admin, Project Manager, Execution Lead/
// Engineer, Quality Lead/Inspector, Contractor Incharge/Manager — recorded in
// tests/fixtures/pulse-smoke/users.json. Unlike spec 44 (the main
// regression's CR batch, which ALWAYS creates fresh), this suite reuses the
// SAME users forever: a role already recorded here is left exactly as is,
// only a role with no recorded user creates one. Every later Pulse-Smoke
// stage logs in as these users instead of the .env CI/EE/QI/etc — see
// tests/utils/pulse-smoke-users.js's pulseSmokeUser()/pulseSmokeAssignees().
//
// PS02 (next) grants each one its Pulse role/place in DRS User Assignments.
// ===========================================================================
test.describe.configure({ mode: 'serial' });

test('PS01: every Pulse-Smoke role has a fixed, active DRS user', async ({ browser }) => {
  test.setTimeout(30 * 60 * 1000);

  const users = await ensurePulseSmokeUsers(browser);

  for (const role of Object.keys(ROLE_CONFIGS)) {
    expect(users[role], `role ${role} should be recorded after PS01`).toBeTruthy();
    expect(users[role].email, `role ${role} should have an email`).toBeTruthy();
    expect(users[role].password, `role ${role} should have a password`).toBeTruthy();
  }

  console.log('\n=== Pulse-Smoke fixed roster ===');
  for (const role of Object.keys(ROLE_CONFIGS)) {
    console.log(`  ${role}: ${users[role].name} <${users[role].email}>`);
  }
});
