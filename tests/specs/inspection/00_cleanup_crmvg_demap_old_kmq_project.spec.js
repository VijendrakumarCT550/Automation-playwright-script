/**
 * ONE-OFF CLEANUP — NOT a feature spec. Demaps the OLD, now-abandoned
 * cr-multi-vendor-wa project's WAM (CR-MVG-WL-28112026-KMQ) from every one of
 * the 41 roster users, after 09_wam.spec.js mapped them fresh onto the NEW
 * project (CR-MVG-WL-30112026-VRB, 2026-11-30, PULSE_ENV=test).
 *
 * WHY: the app owner flagged, correctly, that leaving the old WAM in place
 * means each user holds access to TWO projects' work areas at once - messy
 * and risky (a Work Location picker could grab the wrong match, and it is
 * simply not a clean state). Each roster user should only ever hold WAM on
 * the one LIVE cr-mvg project.
 *
 * Usage (one-time): npx cross-env DRS_ENV=dev playwright test --project=chromium tests/specs/inspection/00_cleanup_crmvg_demap_old_kmq_project.spec.js --workers=1
 */
const { test, expect } = require('@playwright/test');
const { drsEnv } = require('../../drs/utils/drs-ui');
const { openUserManagement } = require('../../utils/drs-wam');
const UserAssignmentsPage = require('../../drs/pages/UserAssignmentsPage');
const state = require('../../drs/utils/drs-state');
const MVG = require('../cr-multi-vendor-wa/cr-mvg-data');
const { stateKey } = require('../cr-multi-vendor-wa/cr-mvg-state');

const ENV = drsEnv();
const STATE_KEY = stateKey(ENV);
const ROLE_LABEL = { CI: 'Contractor Incharge', EE: 'Execution Engineer', QI: 'Quality Inspector' };
const OLD_PLACE = { cluster: 'Rajasthan', site: 'Pulse-Site 06', workLocation: 'CR-MVG-WL-28112026-KMQ' };
const roster = Object.values(MVG.userRoster).flat();

test('cleanup: demap the old KMQ project WAM from every roster user', async ({ browser }) => {
  test.setTimeout(60 * 60 * 1000);
  const recordedUsers = state.envRecord(STATE_KEY).users || {};
  for (const u of roster) {
    expect(recordedUsers[u.key], `no recorded user "${u.key}"`).toBeTruthy();
  }

  const { context, ua } = await openUserManagement(browser);
  try {
    let removed = 0;
    let skipped = 0;
    const failures = [];

    for (const u of roster) {
      const rec = recordedUsers[u.key];
      const role = ROLE_LABEL[u.role];
      const label = `${u.key} (${role}, ${rec.email})`;
      try {
        await ua.openUser(rec.email);
        const held = await ua.readRolesHeld();
        const hasOld = (held[role] || []).some((p) => UserAssignmentsPage.placeMatches(p, OLD_PLACE));
        if (!hasOld) {
          console.log(`  ${label}: no old KMQ WAM held`);
          await ua.closeModal();
          skipped += 1;
          continue;
        }

        await ua.openHeldPlace(role, OLD_PLACE);
        await ua.removeFromPlace();
        const res = await ua.save();
        expect(res.status, `remove old WAM for ${label}: ${res.body}`).toBeLessThan(400);
        console.log(`  ${label}: removed old KMQ WAM -> HTTP ${res.status}`);
        await ua.closeModal();

        await ua.openUser(rec.email);
        const heldAfter = await ua.readRolesHeld();
        expect((heldAfter[role] || []).some((p) => UserAssignmentsPage.placeMatches(p, OLD_PLACE)),
          `${label} should NOT hold old KMQ WAM after Save`).toBe(false);
        await ua.closeModal();
        removed += 1;
      } catch (e) {
        failures.push(`${label}: ${e.message}`);
        console.log(`  ${label}: FAILED - ${e.message}`);
        await ua.closeModal().catch(() => {});
      }
    }

    console.log(`\n  removed ${removed} / skipped ${skipped} (no old WAM) / failed ${failures.length} of ${roster.length}`);
    if (failures.length) console.log(`  failures:\n    ${failures.join('\n    ')}`);
    expect(failures, `${failures.length} user(s) failed to demap:\n${failures.join('\n')}`).toEqual([]);
  } finally {
    await context.close();
  }
});
