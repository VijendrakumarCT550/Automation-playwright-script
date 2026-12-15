const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { drsEnv, drsSuperAdmin } = require('../config/drs-environments');
const { environmentKey } = require('../config/environments');
const { loadLastCreatedUsers, recordLastCreatedUser } = require('../utils/user-counter-utils');
const UserAssignmentsPage = require('../drs/pages/UserAssignmentsPage');
const { REPORTS_ROLE_CONFIGS, ENV_KEY_BY_PREFIX, placesFor } = require('../fixtures/drs/reports-role-configs');

// ===========================================================================
// 84 — MAP SPEC 83's USERS TO THEIR PULSE ROLE AT EVERY REPORTS-GROUND PLACE.
// docs/reports-module-automation.md.
//
// Mirrors 45_drs_user_assignments.spec.js's mechanics (its own header comment
// explains the per-user modal, place cascade and Save behaviour this reuses).
// Each role maps to EVERY place reports-role-configs.js's placesFor() lists for
// its scope — Work-Location-scoped roles get BOTH S05b (spec 82's ground-check)
// and A-06c (86's always-wiped count-validation ground) in ONE Save, via
// addPlacesBatch (they share Cluster/Site, the one case that's safe to batch —
// see UserAssignmentsPage.addPlacesBatch's own comment); Cluster Admin/Site
// Admin/Management User get their one place via addPlace() as before.
//
// 2026-12-02 (app owner, merging a reactively-added spec 87 into this one):
// "I think spec 87 should be merged to spec 84, no need to separate it" — right
// call. 87 only existed because A-06c's WAM gap was discovered AFTER 84 was
// already built and working; there was never a real difference in WHAT the two
// specs did, just WHEN each place was found to be needed. One spec, one list of
// places per role, is the honest shape of the job.
//
// After every role is confirmed mapped, writes/updates .env with
// REPORT_USER_ROLE_<role>_EMAIL for each (app owner's own naming), so the
// Reports specs can read them directly — same mechanism other fixed
// credentials in this repo use (ADMIN_EMAIL, CI_EMAIL, ...), just automated
// here instead of hand-edited since the emails are freshly generated per run.
//
// Run: npx cross-env DRS_ENV=dev PULSE_ENV=test playwright test tests/specs/84_reports_user_assignments.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const where = (p) => [p.cluster, p.site, p.workLocation, p.workArea].filter(Boolean).join(' > ') || '(full access)';
const ENV_PATH = path.join(__dirname, '..', '..', '.env');

function upsertEnvLine(envText, key, value) {
  const line = `${key}=${value}`;
  const re = new RegExp(`^${key}=.*$`, 'm');
  if (re.test(envText)) return envText.replace(re, line);
  return `${envText.replace(/\n+$/, '')}\n${line}\n`;
}

test.describe.configure({ mode: 'default' });

test.describe(`DRS User Assignments (${ENV.key}) - map Reports ground users`, () => {
  let context, page, ua, users;
  const mappedEmails = {};

  test.beforeAll(async ({ browser }) => {
    const pulseKey = environmentKey();
    if (!ENV.pairedPulse.includes(pulseKey)) {
      throw new Error(`PULSE_ENV "${pulseKey}" is not paired with DRS_ENV "${ENV.key}" (${ENV.pairedPulse.join(', ')})`);
    }
    users = loadLastCreatedUsers({ env: pulseKey });
    context = await browser.newContext();
    page = await context.newPage();
    ua = new UserAssignmentsPage(page, ENV.userManagementUrl);
    await ua.login(drsSuperAdmin());
  });

  test.afterAll(async () => {
    if (context) await context.close();

    // Write every successfully-mapped role's email into .env, under the app
    // owner's own REPORT_USER_ROLE_<role>_EMAIL naming. Only roles this run
    // actually confirmed mapped are written — a failed one is left alone
    // rather than recording a bad email.
    if (Object.keys(mappedEmails).length) {
      let envText = fs.readFileSync(ENV_PATH, 'utf-8');
      for (const [key, email] of Object.entries(mappedEmails)) {
        envText = upsertEnvLine(envText, key, email);
      }
      fs.writeFileSync(ENV_PATH, envText);
      console.log(`\n.env updated with ${Object.keys(mappedEmails).length} REPORT_USER_ROLE_* entries.`);
    }
  });

  for (const { prefix, role, scope } of REPORTS_ROLE_CONFIGS) {
    test(`map ${prefix} (${role})`, async () => {
      test.setTimeout(5 * 60 * 1000);
      const user = users[prefix];
      expect(user, `${prefix}: no user recorded - run spec 83 first`).toBeTruthy();
      const { email, name } = user;
      const places = placesFor(scope);

      await ua.openUser(email);
      const held = await ua.readRolesHeld();
      const todo = places.filter((p) => !(held[role] || []).some((hp) => UserAssignmentsPage.placeMatches(hp, p)));
      for (const p of places) {
        if (!todo.includes(p)) console.log(`  ${role} ${name}: already mapped @ ${where(p)}`);
      }
      await ua.closeModal();

      if (todo.length) {
        await ua.openUser(email);
        await ua.pickRole(role);
        // addPlacesBatch requires every place to share Cluster/Site AND have no Work Area
        // (its own guard) — true for every Reports-ground role except Management User, whose
        // one place goes a level deeper (S05b > BL01). That one goes through addPlace()
        // instead, same routing spec45 already uses ("solo" vs batched groups).
        if (todo.some((p) => p.workArea)) {
          for (const p of todo) await ua.addPlace(p);
        } else {
          await ua.addPlacesBatch(todo);
        }
        const res = await ua.save();
        const label = todo.map(where).join(', ');
        console.log(`  ${role} ${name} @ [${label}]: ${res.url} ${res.status}${res.status >= 400 ? ` - ${res.body}` : ''}`);
        expect(res.status, `save for ${name} @ [${label}]: ${res.body}`).toBeLessThan(400);
        await ua.closeModal();

        await ua.openUser(email);
        const heldAfter = await ua.readRolesHeld();
        for (const p of todo) {
          expect((heldAfter[role] || []).some((hp) => UserAssignmentsPage.placeMatches(hp, p)),
            `${name} should hold ${role} @ ${where(p)} after Save`).toBe(true);
        }
        await ua.closeModal();
      }

      recordLastCreatedUser(prefix, { ...user, roleGranted: true, places });
      mappedEmails[ENV_KEY_BY_PREFIX[prefix]] = email;
    });
  }
});
