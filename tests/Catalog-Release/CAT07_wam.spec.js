const { test, expect } = require('@playwright/test');
const { drsEnv } = require('../drs/utils/drs-ui');
const { openUserManagement } = require('../utils/drs-wam');
const UserAssignmentsPage = require('../drs/pages/UserAssignmentsPage');
const CAT = require('./cat-data');
const catState = require('./cat-state');

// ===========================================================================
// Catalog-Release — 07. WAM (role + place for all 11 roster users).
//
// placeLevel decides each role's place (tests/fixtures/pulse-smoke/roles.js's
// own table, same semantics here):
//   'none'          ADM (Admin) - SKIPPED. DRS's User Assignments screen has
//                   no Admin/Super Admin option to grant (PS02's own finding).
//   'cluster'       CAD (Cluster Admin) - { cluster }.
//   'site'          SAD (Site Admin) - { cluster, site }.
//   'workLocation'  PAD/PM/EL/QL/EE/QI/CI/CM - { cluster, site, workLocation },
//                   NO `only` narrowing (app owner's ground wants one CI/EE/
//                   QI/etc able to act across every one of WA01-08, not a
//                   per-Work-Area narrow model like Pulse+DRS_Smoke's).
//
// Needs CAT04_work_areas (Work Location) and CAT06_users. Run:
//   npx cross-env DRS_ENV=dev playwright test --project=catalog-release tests/Catalog-Release/CAT07_wam.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const where = (p) => [p.cluster, p.site, p.workLocation].filter(Boolean).join(' > ');
const roster = Object.entries(CAT.userRoster);

function placeFor(placeLevel, run) {
  if (placeLevel === 'none') return null;
  if (placeLevel === 'cluster') return { cluster: CAT.cluster };
  if (placeLevel === 'site') return { cluster: CAT.cluster, site: run.site };
  return { cluster: CAT.cluster, site: run.site, workLocation: run.workLocation };
}

test('CAT07. grant every roster user its role + place', async ({ browser }) => {
  test.setTimeout(30 * 60 * 1000);

  const run = catState.currentRun(ENV);
  expect(run, 'no Catalog-Release run recorded - run CAT00_site_setup first').toBeTruthy();
  expect(run.workLocation, 'no Work Location recorded - run CAT04_work_areas first').toBeTruthy();
  for (const [key] of roster) {
    expect(run.users && run.users[key], `no recorded user "${key}" - run CAT06_users first`).toBeTruthy();
  }

  const { context, ua } = await openUserManagement(browser);
  try {
    let mapped = 0;
    let skipped = 0;
    const failures = [];

    for (const [key, u] of roster) {
      const place = placeFor(u.placeLevel, run);
      const rec = run.users[key];
      const label = `${key} (${u.role}, ${rec.email})`;

      if (!place) {
        console.log(`  ${label}: placeLevel 'none' - no place to grant, skipped`);
        skipped += 1;
        continue;
      }

      try {
        await ua.openUser(rec.email);
        const held = await ua.readRolesHeld();
        const already = (held[u.role] || []).some((p) => UserAssignmentsPage.placeMatches(p, place));
        if (already) {
          console.log(`  ${label}: already mapped @ ${where(place)}`);
          await ua.closeModal();
          skipped += 1;
          continue;
        }

        await ua.pickRole(u.role);
        const cardLabel = await ua.addPlace({ ...place });
        const res = await ua.save();
        expect(res.status, `save ${label} @ ${where(place)}: ${res.body}`).toBeLessThan(400);
        console.log(`  ${label}: mapped @ ${cardLabel} -> HTTP ${res.status}`);
        await ua.closeModal();

        await ua.openUser(rec.email);
        const heldAfter = await ua.readRolesHeld();
        expect((heldAfter[u.role] || []).some((p) => UserAssignmentsPage.placeMatches(p, place)),
          `${label} should hold ${u.role} @ ${where(place)} after Save`).toBe(true);
        await ua.closeModal();
        mapped += 1;
      } catch (e) {
        failures.push(`${label}: ${e.message}`);
        console.log(`  ${label}: FAILED - ${e.message}`);
        await ua.closeModal().catch(() => {});
      }
    }

    console.log(`\n  mapped ${mapped} / skipped ${skipped} (already held or no place) / failed ${failures.length} of ${roster.length}`);
    if (failures.length) console.log(`  failures:\n    ${failures.join('\n    ')}`);
    expect(failures, `${failures.length} user(s) failed to map:\n${failures.join('\n')}`).toEqual([]);
  } finally {
    await context.close();
  }
});
