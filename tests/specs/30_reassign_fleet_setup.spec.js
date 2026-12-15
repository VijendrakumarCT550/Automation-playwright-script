const { test, expect } = require('@playwright/test');
const { getProfile } = require('../config/projects');
const { environmentKey } = require('../config/environments');
const {
  groupFor, crossList, fleetFor, recordMember, mintIdentity,
} = require('../utils/reassign-fleet');
const { requireDrsPulsePairing } = require('../utils/smoke-users');
const { openUserManagement, ensureMappedAnyCluster } = require('../utils/drs-wam');

// ===========================================================================
// SETUP — builds the reassignment fleet (REDESIGNED 2026-11-25, see
// reassign-fleet.js's header for the full "why" behind the new, much smaller
// shape). NOT a behaviour test — it creates real DRS users and real WAM
// mappings, and its assertions are only about whether the SETUP succeeded.
//
// User creation and WAM both live in DRS now (CR set 2026-10-27) — Pulse's own
// Add User / WAM screens this file used to drive are gone (confirmed live
// 2026-11-25: both time out with no UI left to find). This mirrors the exact
// fix already applied to the smoke suite (see
// tests/utils/smoke-users.js/smoke-prereqs.js and
// docs/cr-drs-user-management-and-assignment-model.md): DRS's Add User has no
// location field at all, so a candidate is placeless until its own WAM grant
// — which is also why the old "provisioned but unmapped" members don't exist
// any more as a distinct state.
//
// IDEMPOTENT BY DESIGN. Every member already recorded in
// fixtures/reassign-fleet.json for this deployment is skipped, so re-running
// costs nothing. Delete a member's entry (or set REASSIGN_FLEET_REMAP) to have
// it rebuilt/re-mapped.
//
// Usage:
//   $env:PULSE_ENV="dev"; $env:DRS_ENV="dev"
//   npx playwright test tests/specs/30_reassign_fleet_setup.spec.js --project=chromium --workers=1
// ===========================================================================
test.describe.configure({ mode: 'serial' });

const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;
const REMAP = (process.env.REASSIGN_FLEET_REMAP || '')
  .split(',').map((s) => s.trim()).filter(Boolean);

let context, um, ua;
const built = [];
const skipped = [];
const failed = [];

function note(msg) {
  console.log(`  ${msg}`);
}

function firstLine(err) {
  return String((err && err.message) || err || '').split(/\r?\n/)[0];
}

async function createCandidate(member) {
  const identity = mintIdentity(member.key);
  const res = await um.createUser({
    userType: member.userType,
    vendor: member.userType === 'VENDOR' ? getProfile(member.ground.profileKey).vendor.name : null,
    name: identity.name,
    email: identity.email,
    phone: identity.phone,
  });
  expect(res.status, `create ${member.key} (${identity.email}) in DRS`).toBeLessThan(400);
  const row = await um.findUser(identity.email, { status: 'All' });
  expect(row, `${identity.email} should be listed in DRS Users afterward`).not.toBeNull();
  return identity;
}

// One place, one role, via drs-wam.js's proven ensureMapped — CI/EE/QI are
// package roles, so a work-location grant already covers `member.ground.workArea`
// under CR2 (include-by-default) with no per-area step needed.
async function applyWam(member, user) {
  const place = {
    cluster: member.ground.cluster,
    site: member.ground.site,
    workLocation: member.ground.workLocation,
  };
  const changed = await ensureMappedAnyCluster(ua, { ...user, role: member.role }, place);
  return { place, changed };
}

test.beforeAll(async ({ browser }) => {
  expect(PASSWORD, 'BULK_USER_DEFAULT_PASSWORD must be set in .env').toBeTruthy();
  requireDrsPulsePairing();
  ({ context, um, ua } = await openUserManagement(browser));

  console.log(
    `\n=== Reassignment fleet setup (cross-project candidates) on ${process.env.BASE_URL} ===\n` +
    `    store: tests/fixtures/reassign-fleet.json (environment "${environmentKey()}")\n`
  );
});

test.afterAll(async () => {
  console.log('');
  console.log('=== Fleet setup summary ===');
  for (const m of built) console.log(`  BUILT   ${m.key.padEnd(14)} ${m.role.padEnd(20)} ${m.email}`);
  for (const k of skipped) console.log(`  SKIP    ${k} (already in the store, mapped)`);
  for (const f of failed) console.log(`  FAILED  ${f.key.padEnd(14)} ${f.error}`);
  console.log(`\n  built ${built.length}, skipped ${skipped.length}, failed ${failed.length}`);
  if (context) await context.close();
});

test('build the cross-project reassignment candidate fleet', async () => {
  test.setTimeout(30 * 60 * 1000);

  const existing = fleetFor();
  const members = groupFor();

  for (const member of members) {
    try {
      let record = existing[member.key];
      const needsRemap = REMAP.includes(member.key) || (record && record.wamApplied === false);

      if (record && !needsRemap) {
        skipped.push(member.key);
        note(`${member.key}: already recorded and mapped (${record.email}) — skipping`);
        continue;
      }

      let identity;
      if (record) {
        note(`${member.key}: account exists (${record.email}) — (re)applying WAM only`);
        identity = record;
      } else {
        identity = await createCandidate(member);
        note(`  created ${identity.email}`);
        record = recordMember({
          key: member.key,
          project: member.project,
          role: member.role,
          roleKey: member.roleKey,
          userType: member.userType,
          email: identity.email,
          name: identity.name,
          phone: identity.phone,
          ground: member.ground,
          wamApplied: false,
          wamDetail: null,
          createdAt: new Date().toISOString(),
        });
      }

      const applied = await applyWam(member, identity);
      record = recordMember({ ...record, wamApplied: true, wamDetail: applied });
      note(`  WAM: ${applied.changed ? 'mapped' : 'already mapped'} @ ${member.ground.site} > ${member.ground.workLocation}`);
      built.push(record);
    } catch (err) {
      failed.push({ key: member.key, error: firstLine(err) });
      note(`  FAILED — ${firstLine(err)}`);
      // Keep going: one bad member must not cost the whole fleet.
    }
  }

  expect(
    built.length + skipped.length,
    `No fleet member was built or already present. Failures: ` +
    failed.map((f) => `${f.key}: ${f.error}`).join(' | ')
  ).toBeGreaterThan(0);
  expect(failed, `Some fleet members failed: ${failed.map((f) => `${f.key}: ${f.error}`).join(' | ')}`).toEqual([]);
});

// ===========================================================================
// CROSS-PROJECT CANDIDATES — one user per role, mapped to BOTH a Solar and a
// Wind ground (reassign-fleet.js's crossList() / CROSS_CI_WIND_GROUND).
// A SEPARATE TEST because a two-ground member needs two WAM calls, not the
// single applyWam() the generic fleet above uses.
// ===========================================================================
test('build the cross-project (Solar + Wind) candidates', async () => {
  test.setTimeout(20 * 60 * 1000);

  const existing = fleetFor();
  const members = crossList();
  const crossBuilt = [];
  const crossSkipped = [];
  const crossFailed = [];

  for (const member of members) {
    try {
      let record = existing[member.key];
      const needsRemap = REMAP.includes(member.key) ||
        (record && (record.wamApplied?.solar === false || record.wamApplied?.wind === false));

      if (record && !needsRemap) {
        crossSkipped.push(member.key);
        note(`${member.key}: already recorded and mapped on both grounds (${record.email}) — skipping`);
        continue;
      }

      let identity;
      if (record) {
        note(`${member.key}: account exists (${record.email}) — (re)applying WAM only`);
        identity = record;
      } else {
        identity = await createCandidate({ ...member, ground: member.grounds.solar });
        note(`  created ${identity.email}`);
        record = recordMember({
          key: member.key,
          role: member.role,
          roleKey: member.roleKey,
          userType: member.userType,
          email: identity.email,
          name: identity.name,
          phone: identity.phone,
          grounds: member.grounds,
          wamApplied: { solar: false, wind: false },
          wamDetail: {},
          createdAt: new Date().toISOString(),
        });
      }

      const wamApplied = { ...record.wamApplied };
      const wamDetail = { ...record.wamDetail };
      for (const proj of ['solar', 'wind']) {
        const applied = await applyWam({ role: member.role, ground: member.grounds[proj] }, identity);
        wamApplied[proj] = true;
        wamDetail[proj] = applied;
        note(`  WAM (${proj}): ${applied.changed ? 'mapped' : 'already mapped'} @ ` +
          `${member.grounds[proj].site} > ${member.grounds[proj].workLocation}`);
      }
      record = recordMember({ ...record, wamApplied, wamDetail });
      crossBuilt.push(record);
    } catch (err) {
      crossFailed.push({ key: member.key, error: firstLine(err) });
      note(`  FAILED — ${firstLine(err)}`);
    }
  }

  console.log('');
  console.log('=== Cross-project candidate summary ===');
  for (const m of crossBuilt) console.log(`  BUILT   ${m.key.padEnd(10)} ${m.role.padEnd(20)} ${m.email}`);
  for (const k of crossSkipped) console.log(`  SKIP    ${k}`);
  for (const f of crossFailed) console.log(`  FAILED  ${f.key.padEnd(10)} ${f.error}`);

  expect(
    crossBuilt.length + crossSkipped.length,
    `No cross-project candidate was built or already present. Failures: ` +
    crossFailed.map((f) => `${f.key}: ${f.error}`).join(' | ')
  ).toBeGreaterThan(0);
  expect(crossFailed, `Some cross-project candidates failed: ${crossFailed.map((f) => `${f.key}: ${f.error}`).join(' | ')}`).toEqual([]);
});
