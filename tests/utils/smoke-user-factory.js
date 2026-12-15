const { expect } = require('@playwright/test');
const { generateUserIdentity, recordLastCreatedUser } = require('./user-counter-utils');

// CREATING ONE SMOKE USER — the single implementation, shared by two callers
// (SM01's per-role test, and ensureSmokeUsers' self-heal).
//
// REWORKED 2026-11-25 (CR set 2026-10-27, see docs/cr-drs-user-management-and-
// assignment-model.md): PULSE'S OWN Add User screen is gone — confirmed live,
// Admin -> Users on Pulse is now a read-only list with no "Add User" icon at
// all. Every Pulse user is created in DRS / User Management
// (auth-mgmt-<env>'s "Users" tab) instead, which Pulse then syncs.
//
// WHAT THIS MEANS FOR SCOPING. The old Pulse dialog did identity + role +
// project-type + work-location cascade all in one step, and this function used
// to assert each stage of that cascade landed correctly. DRS's Add User dialog
// has NO role field and NO location cascade at all (User Type, Vendor if
// applicable, Name, Email, Phone, Status only) — a user is placeless and
// roleless until separately granted a role+place in DRS's own
// "Pulse -> User Assignments" screen. So creation and scoping are now two
// genuinely separate steps; this function only does the first. The WAM
// self-heal in smoke-users.js / smoke-prereqs.js does the second, via
// tests/utils/drs-wam.js's ensureMapped (the same helper the WAM specs use).
//
// `um` is a UserManagementUsersPage already logged in to DRS (see
// drs-wam.js's openUserManagement). Naming convention (prefix + 3 random
// letters + "User" + batch) is UNCHANGED — this is purely about WHERE the user
// is created, not what it is named, so existing records/prefixes stay valid.
async function createSmokeUser(um, profile, roleKey, batchNumber) {
  const prefix = profile.users.prefixes[roleKey];
  if (!prefix) {
    throw new Error(`Profile "${profile.key}" declares no ${roleKey} role`);
  }
  const { role, userType } = profile.users.roles[prefix];

  const identity = generateUserIdentity(prefix, batchNumber);
  const res = await um.createUser({
    userType: userType === 'VENDOR' ? 'VENDOR' : 'AGEL',
    vendor: userType === 'VENDOR' ? profile.vendor.name : null,
    name: identity.name,
    email: identity.email,
    phone: identity.phone,
  });
  expect(res.status, `create ${role} "${identity.name}" in DRS User Management`).toBeLessThan(400);

  const found = await um.findUser(identity.email, { status: 'All' });
  expect(
    found,
    `Newly created user "${identity.name}" should be findable in DRS Users afterward`
  ).not.toBeNull();

  // Keyed by the project-scoped prefix (CIWTG/CISL/...) inside the record's
  // per-environment bucket, so the later stages (WAM, RFI flow) can resolve
  // "the current solar CI on this deployment" without hardcoding a generated
  // name. See user-counter-utils.js.
  const entry = {
    ...identity, role, userType,
    // usersKey: a per-catalog-version onboarding profile records its users under
    // the project profile's key (smoke-users.js reads them back the same way).
    profileKey: (profile.usersKeys && profile.usersKeys[roleKey]) || profile.usersKey || profile.key,
    // WHICH DEPLOYMENT this user actually exists on. Without it a later stage
    // cannot tell a usable user from one created against a different
    // environment — and it is what decides the bucket it is filed under.
    baseUrl: process.env.BASE_URL,
    projectType: profile.projectType,
    workLocations: profile.workLocations,
    vendor: userType === 'VENDOR' ? profile.vendor.name : null,
    createdIn: 'drs user management (smoke, post-2026-10-27 CR)',
    roleGranted: false,
  };
  recordLastCreatedUser(prefix, entry);

  return { identity, entry, role, userType, prefix };
}

module.exports = { createSmokeUser };
