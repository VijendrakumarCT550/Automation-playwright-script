const { ensureMapped, isMapped } = require('./drs-wam');
const { openPulseSmokeUserManagement } = require('./pulse-smoke-drs-nav');
const { ROLE_CONFIGS, placesFor } = require('../fixtures/pulse-smoke/roles');
const { loadUsers, saveUsers } = require('./pulse-smoke-users');

// Grants every Pulse-Smoke role (created by PS01) its Pulse role at the
// right place(s) in DRS User Assignments — IDEMPOTENT by design (app owner,
// 2026-12-09): isMapped() is checked first, ensureMapped() only runs when a
// place is NOT already held, so a repeat run of this is a no-op. These users
// are FIXED and permanent, unlike spec 45's always-remap-the-latest-CR-batch
// model.
//
// ADM (Admin) is skipped entirely — drs-wam.js's pickRole() has no Admin/
// Super Admin option (confirmed live, round 34: Admin/Super Admin are full
// access with no place to grant, so there is nothing to map here).
async function ensurePulseSmokeWam(browser) {
  const users = loadUsers();
  const roles = Object.keys(ROLE_CONFIGS).filter((r) => r !== 'ADM');
  const missingUsers = roles.filter((r) => !users[r]);
  if (missingUsers.length) {
    throw new Error(
      `Pulse-Smoke user(s) missing for role(s) ${missingUsers.join(', ')} — run PS01_user_creation first.`
    );
  }

  // Reached via Pulse's own "Users" sidebar item (app owner, 2026-12-09), not
  // a direct DRS URL hit — see pulse-smoke-drs-nav.js's header.
  const { context, ua } = await openPulseSmokeUserManagement(browser);
  const results = {};
  try {
    for (const role of roles) {
      const cfg = ROLE_CONFIGS[role];
      const user = { ...users[role], role: cfg.role };
      const places = placesFor(cfg.placeLevel);
      results[role] = [];
      for (const place of places) {
        const already = await isMapped(ua, user, place);
        if (already) {
          results[role].push({ place, changed: false });
          console.log(`  ${role}: already holds ${cfg.role} @ ${Object.values(place).join(' > ')}`);
          continue;
        }
        await ensureMapped(ua, user, place);
        results[role].push({ place, changed: true });
        console.log(`  ${role}: mapped ${cfg.role} @ ${Object.values(place).join(' > ')}`);
      }
    }
  } finally {
    await context.close();
  }

  // Purely informational — isMapped()/ensureMapped() are re-checked live on
  // every future call regardless of this flag.
  for (const role of roles) {
    if (users[role]) users[role].mapped = true;
  }
  saveUsers(users);

  return results;
}

module.exports = { ensurePulseSmokeWam };
