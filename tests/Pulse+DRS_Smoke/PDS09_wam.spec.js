const { test, expect } = require('@playwright/test');
const { drsEnv } = require('../drs/utils/drs-ui');
const { openUserManagement } = require('../utils/drs-wam');
const UserAssignmentsPage = require('../drs/pages/UserAssignmentsPage');
const state = require('../drs/utils/drs-state');
const MVG = require('./pds-mvg-data');
const { stateKey, currentProject } = require('./pds-mvg-state');

// ===========================================================================
// Pulse+DRS_Smoke — 09. WAM (role + place for all 41 users).
//
// Ported from tests/specs/cr-multi-vendor-wa/09_wam.spec.js. Grants each
// roster entry's role at the suite's one Work Location, narrowed to ITS OWN
// package(s)/Work Area(s) via addPlace()'s `only`: e.g. P4CIC1's scope
// {Civil: ['PDSWA4']} keeps every OTHER Work Area (and the whole Electrical
// package) excluded on that user's card. This is the per-package-per-
// Work-Area narrowing the multi-CI-per-Work-Area model depends on - CI/EE/QI
// only ever cascade to Work Location, so without `only` every user here
// would see all 5 Work Areas and both packages.
//
// One place per user (the shared Work Location, different exclusions).
// Resumable: a user already holding their role at that place is left alone.
//
// Needs PDS08_users (CI/EE/QI roster all created). Run:
//   npx cross-env DRS_ENV=dev playwright test --project=pulse-drs-smoke tests/Pulse+DRS_Smoke/PDS09_wam.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const STATE_KEY = stateKey(ENV);
const ROLE_LABEL = {
  CI: 'Contractor Incharge', EE: 'Execution Engineer', QI: 'Quality Inspector',
  PM: 'Project Manager', EL: 'Execution Lead', QL: 'Quality Lead',
};
const where = (p) => [p.cluster, p.site, p.workLocation].filter(Boolean).join(' > ');

const roster = Object.values(MVG.userRoster).flat();

test('PDS09. grant every roster user its role + scoped place', async ({ browser }) => {
  test.setTimeout(60 * 60 * 1000);
  const project = currentProject(ENV);
  expect(project, `no project recorded for ${STATE_KEY} - run PDS01_project_setup first`).toBeTruthy();
  expect(project.workLocation, `no Work Location recorded - run PDS03_work_areas first`).toBeTruthy();

  const place = { cluster: project.cluster, site: project.site, workLocation: project.workLocation };
  const recordedUsers = state.envRecord(STATE_KEY).users || {};
  for (const u of roster) {
    expect(recordedUsers[u.key], `no recorded user "${u.key}" - run PDS08_users first`).toBeTruthy();
  }

  const { context, ua } = await openUserManagement(browser);
  try {
    let mapped = 0;
    let skipped = 0;
    const failures = [];

    for (const u of roster) {
      const rec = recordedUsers[u.key];
      const role = ROLE_LABEL[u.role];
      const label = `${u.key} (${role}, ${rec.email})`;
      try {
        await ua.openUser(rec.email);
        const held = await ua.readRolesHeld();
        const already = (held[role] || []).some((p) => UserAssignmentsPage.placeMatches(p, place));
        if (already) {
          console.log(`  ${label}: already mapped @ ${where(place)}`);
          await ua.closeModal();
          skipped += 1;
          continue;
        }

        await ua.pickRole(role);
        const cardLabel = await ua.addPlace({ ...place, only: u.scope });
        const res = await ua.save();
        expect(res.status, `save ${label} @ ${where(place)}: ${res.body}`).toBeLessThan(400);
        console.log(`  ${label}: mapped @ ${cardLabel} (only: ${JSON.stringify(u.scope)}) -> HTTP ${res.status}`);
        await ua.closeModal();

        await ua.openUser(rec.email);
        const heldAfter = await ua.readRolesHeld();
        expect((heldAfter[role] || []).some((p) => UserAssignmentsPage.placeMatches(p, place)),
          `${label} should hold ${role} @ ${where(place)} after Save`).toBe(true);
        await ua.closeModal();
        mapped += 1;
      } catch (e) {
        failures.push(`${label}: ${e.message}`);
        console.log(`  ${label}: FAILED - ${e.message}`);
        await ua.closeModal().catch(() => {});
      }
    }

    console.log(`\n  mapped ${mapped} / skipped ${skipped} (already held) / failed ${failures.length} of ${roster.length}`);
    if (failures.length) console.log(`  failures:\n    ${failures.join('\n    ')}`);
    expect(failures, `${failures.length} user(s) failed to map:\n${failures.join('\n')}`).toEqual([]);
  } finally {
    await context.close();
  }
});
