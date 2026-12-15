const fs = require('fs');
const path = require('path');
const { expect } = require('@playwright/test');
const { drsEnv } = require('../config/drs-environments');
const { nextBatchNumber, generateUserIdentity } = require('./user-counter-utils');
const { openPulseSmokeUserManagement } = require('./pulse-smoke-drs-nav');
const { ROLE_CONFIGS, VENDOR_NAME } = require('../fixtures/pulse-smoke/roles');

// Pulse-Smoke's own FIXED roster, separate from tests/fixtures/last-created-
// users.json (spec 44's always-overwrite-fresh store - an incompatible
// lifecycle). This file is the single source of truth for "who Pulse-Smoke
// logs in as", read by every later stage via pulseSmokeUser()/
// pulseSmokeAssignees() below - never process.env / .env for these roles.
const USERS_PATH = path.join(__dirname, '..', 'fixtures', 'pulse-smoke', 'users.json');

function loadUsers() {
  try {
    return JSON.parse(fs.readFileSync(USERS_PATH, 'utf-8'));
  } catch (e) {
    if (e.code === 'ENOENT') return {};
    throw new Error(
      `Could not read ${USERS_PATH}: ${e.message}. Refusing to continue with an empty roster — ` +
      `it may already hold real, permanent users; fix or restore the file instead.`
    );
  }
}

// Atomic write: temp file + rename, same pattern as every other tracker file
// in this suite (a crash mid-write must never corrupt the roster).
function saveUsers(users) {
  const tmp = `${USERS_PATH}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(users, null, 2));
  fs.renameSync(tmp, USERS_PATH);
}

// Creates (ONLY if missing) one permanent DRS user per Pulse-Smoke role — the
// full 11-role set (Admin, Cluster/Site/Plot Admin, Project Manager, Execution
// Lead/Engineer, Quality Lead/Inspector, Contractor Incharge/Manager). Unlike
// spec 44 (always creates fresh), these are reused FOREVER once created (app
// owner, 2026-12-09): a role already recorded here is left alone, no re-check
// against DRS beyond that — PS02 (WAM) is where "does it still work" actually
// gets exercised, via isMapped()/ensureMapped()'s own live reads.
async function ensurePulseSmokeUsers(browser) {
  const users = loadUsers();
  const missing = Object.keys(ROLE_CONFIGS).filter((role) => !users[role]);
  if (!missing.length) {
    console.log('  all 11 Pulse-Smoke users already recorded — nothing to create.');
    return users;
  }
  console.log(`  creating ${missing.length} missing Pulse-Smoke user(s): ${missing.join(', ')}`);

  const env = drsEnv();
  // Reached via Pulse's own "Users" sidebar item (app owner, 2026-12-09), not
  // a direct DRS URL hit — see pulse-smoke-drs-nav.js's header.
  const { context, um } = await openPulseSmokeUserManagement(browser);
  try {
    let batchNumber = null;
    for (const role of missing) {
      const cfg = ROLE_CONFIGS[role];
      if (batchNumber == null) batchNumber = nextBatchNumber();
      const identity = generateUserIdentity(cfg.prefix, batchNumber);
      const vendor = cfg.userType === 'VENDOR' ? VENDOR_NAME : null;

      const res = await um.createUser({ userType: cfg.userType, vendor, ...identity });
      expect(res.status, `create ${role} user ${identity.email}`).toBeLessThan(400);
      const row = await um.findUser(identity.email);
      expect(row, `${identity.email} should be listed in Users after the create`).not.toBeNull();
      expect(row.status, `${identity.email} should be Active after the create`).toBe('Active');

      users[role] = {
        ...identity,
        role: cfg.role,
        userType: cfg.userType,
        vendor,
        password: process.env.BULK_USER_DEFAULT_PASSWORD,
        baseUrl: process.env.BASE_URL,
        createdIn: `drs-${env.key} user management (Pulse-Smoke PS01)`,
        mapped: false,
        createdAt: new Date().toISOString(),
      };
      // Saved after EVERY user, not just at the end — a later failure in this
      // same loop still keeps the users created before it.
      saveUsers(users);
      console.log(`  created ${role}: ${identity.name} <${identity.email}> (${cfg.role}, ${cfg.userType})`);
    }
  } finally {
    await context.close();
  }

  return users;
}

// The recorded user for `role` (CI/EE/QI/PM/EL/QL/PAD/SAD/CAD/ADM/CM). Throws
// a clear, actionable error rather than returning undefined — every caller
// downstream (login, assignee pickers) needs this to exist.
function pulseSmokeUser(role) {
  const users = loadUsers();
  const user = users[role];
  if (!user) {
    throw new Error(
      `No Pulse-Smoke user recorded for role "${role}" in ${USERS_PATH} — run ` +
      `PS01_user_creation.spec.js (and PS02_user_assignments.spec.js) first.`
    );
  }
  return user;
}

// Same role -> display-name resolution as create-data.js's envAssignees, but
// reading the name from this fixture instead of <ROLE>_NAME in .env — for the
// RFI/NC create form's assignee pickers.
function pulseSmokeAssignees(roles) {
  return Object.fromEntries(roles.map((role) => [role, pulseSmokeUser(role).name]));
}

// Same shape as create-data.js's envFlowUser({role, email, password, name}),
// but from this fixture — for specs that need the full credential set (e.g.
// to pass straight into loginAsFlowUser/loginFreshUserSession).
function pulseSmokeFlowUser(role) {
  const u = pulseSmokeUser(role);
  return { role: u.role, email: u.email, password: u.password, name: u.name };
}

module.exports = {
  USERS_PATH, loadUsers, saveUsers, ensurePulseSmokeUsers,
  pulseSmokeUser, pulseSmokeAssignees, pulseSmokeFlowUser,
};
