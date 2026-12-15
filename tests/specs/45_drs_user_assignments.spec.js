const { test, expect } = require('@playwright/test');
const { drsEnv, drsSuperAdmin } = require('../config/drs-environments');
const { environmentKey } = require('../config/environments');
const { loadLastCreatedUsers, recordLastCreatedUser } = require('../utils/user-counter-utils');
const UserAssignmentsPage = require('../drs/pages/UserAssignmentsPage');
const PLAN = require('../fixtures/drs/pulse-user-assignments.json');
const SPEC44_PREFIXES = require('../fixtures/drs/spec44-role-configs').map((r) => r.prefix);

// ===========================================================================
// 45 — MAP SPEC 44's USERS TO THEIR PULSE ROLE AT A PLACE (CR2-CR4).
// docs/cr-drs-user-management-and-assignment-model.md §7.
//
// REWORKED 2026-11-23 (round 34 inspection): User Assignments moved from the
// old Role | Place | Users columns to a per-USER list + modal (search a user
// by email, click their row, "Assign a role" picks a role then a place).
//
// BATCHED 2026-11-26 (app owner): the Work Location field takes MULTIPLE
// selections, staging one place card per value, and one Save commits all of
// them. So for every user this groups its not-yet-held places by (Cluster,
// Site) - the shape of every current plan entry, e.g. S05b + A-06c under the
// same Gujarat > Khavda - and does ONE open -> pick role -> select ALL their
// Work Locations -> Save -> close round trip per group, instead of one round
// trip per place. A place going to Work Area depth, or with no Cluster/Site
// at all (Admin/Super Admin's full access), still gets its own singleton
// round trip via addPlace() - see UserAssignmentsPage.addPlacesBatch's own
// comment for why batching several COMPLETE places under one role is safe,
// unlike the still-avoided case of staging a second incomplete ROLE.
//
// 2026-11-23: the app owner confirmed the WAM data behind this screen was
// reset by the redeploy that changed it - every previously mapped batch user
// (251/252/253/262) now shows "No Pulse role yet", so this run re-maps
// everyone in the plan from zero, same as a first run.
//
// 2026-11-25: Admin / Super Admin grants are FIXED - the Role dropdown always
// offered them (round 34), and the Save-never-enables symptom was a bug in
// OUR OWN UserAssignmentsPage.addPlace(): for a full-access role ("no place
// to pick") it returned before ever looking for the "Add to this place"
// button, which the app only auto-skips on a role's very first-ever grant -
// any later re-add (e.g. after removal) needs that button clicked. Fixed
// there (+ a shared placeMatches() helper, since "Roles held" shows the
// user's own name for a full-access entry, not a place path). All 30 users
// in this plan, including AGELuserADM / AGELuserSUPADM, now map and verify
// clean on pulse-dev.
//
// WHO GOES WHERE IS DATA, not code: tests/fixtures/drs/pulse-user-assignments.json
// (per DRS_ENV, per user prefix). Edit that file to map users somewhere new.
//
// Positive path only (DRS setup; test time belongs to Pulse). A user already
// holding the role at that exact place is left alone, so a re-run only adds
// what is missing.
//
// Run: npx cross-env DRS_ENV=dev PULSE_ENV=qa playwright test tests/specs/45_drs_user_assignments.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
// DEFAULT SCOPE (app owner, 2026-11-26): with no MAP_ONLY, map ONLY spec 44's
// own prefixes - the users it JUST (re)created this run - not the whole plan.
// The vendor-type prefixes (AGELuser*/SCuser*/TPIAuser*/TAuser*, spec 61) are
// a separate, much slower-changing batch; sweeping them in on every plain
// spec 45 run would re-verify 19 users nobody asked to touch, and "45 maps
// 44's last created batch" is the whole point of the pairing.
// MAP_ONLY=<regex> overrides this to map only the prefixes it matches (e.g.
// "^(AGEL|SC|TPIA|TA)user" for spec 61's users, or any other subset).
const MAP_ONLY = process.env.MAP_ONLY
  ? new RegExp(process.env.MAP_ONLY)
  : new RegExp(`^(${SPEC44_PREFIXES.join('|')})$`);
const plan = Object.fromEntries(Object.entries((PLAN[ENV.key] || {}).users || {})
  .filter(([prefix]) => MAP_ONLY.test(prefix)));
const where = (p) => [p.cluster, p.site, p.workLocation].filter(Boolean).join(' > ') || '(full access)';

// NOT serial: each user's mapping is independent, so one user's refused role
// (e.g. the Admin/Super Admin gap) must not skip the rest. Run with
// --workers=1 (one login, reused until a fail).
test.describe.configure({ mode: 'default' });

test.describe(`DRS User Assignments (${ENV.key}) - map users to Pulse roles`, () => {
  let context, page, ua, users;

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
  });

  for (const [prefix, entry] of Object.entries(plan)) {
    test(`map ${prefix}`, async () => {
      test.setTimeout(10 * 60 * 1000);
      const user = users[prefix];
      const email = entry.email || (user && user.email);
      const role = entry.role || (user && user.role);
      expect(email && role, `${prefix}: no user recorded - run spec 44 first, or set email + role in the plan`).toBeTruthy();
      const name = user && user.email === email ? user.name : null;

      // One read of what's already held, up front - cheaper than re-checking
      // per place, and what decides which places still need staging at all.
      await ua.openUser(email);
      const held = await ua.readRolesHeld();
      await ua.closeModal();

      const mapped = [];
      const todo = [];
      for (const place of entry.places) {
        if ((held[role] || []).some((p) => UserAssignmentsPage.placeMatches(p, place))) {
          console.log(`  ${role} ${name || email} @ ${where(place)}: already mapped`);
          mapped.push(place);
        } else {
          todo.push(place);
        }
      }

      // Group the rest by (Cluster, Site) so same-group places can be staged
      // together in one session (addPlacesBatch) - a place with a Work Area
      // (Management User) or no Cluster at all (Admin/Super Admin) cannot
      // batch with anything and gets its own singleton group.
      const groups = new Map();
      for (const place of todo) {
        const key = (place.workArea || !place.cluster) ? `solo:${JSON.stringify(place)}` : `${place.cluster}|${place.site || ''}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(place);
      }

      for (const group of groups.values()) {
        const label = `[${group.map(where).join(', ')}]`;
        // The User Assignments dialog is occasionally found GONE from the DOM
        // entirely mid-staging (round 36, live: ~1 in 9 mappings, no fixed
        // role or position, confirmed not caused by this page object's own
        // Escape handling) - a live-app hiccup, not something a selector fix
        // can prevent. One retry (fresh open -> pick role -> re-stage) covers
        // it without masking a REAL, repeatable failure, which still fails
        // on the second attempt.
        let staged;
        for (let attempt = 1; attempt <= 2; attempt += 1) {
          await ua.openUser(email);
          staged = await (async () => {
            await ua.pickRole(role);
            if (group.length > 1) return ua.addPlacesBatch(group);
            const cardLabel = await ua.addPlace({ ...group[0], exclude: group[0].exclude, only: group[0].only });
            return [{ place: group[0], label: cardLabel }];
          })().catch((e) => ({ error: e }));
          if (!staged.error) break;
          if (attempt === 1) console.log(`  ${role} ${name || email} @ ${label}: attempt 1 failed (${staged.error.message}) - retrying once`);
        }

        if (staged.error) {
          expect.soft(null, `${role} ${name || email} @ ${label}: ${staged.error.message}`).not.toBeNull();
          console.log(`  ${role} ${name || email} @ ${label}: NOT MAPPED - ${staged.error.message}`);
          await ua.closeModal().catch(() => {});
          continue;
        }

        const res = await ua.save().catch((e) => ({ error: e }));
        if (res.error) {
          expect.soft(null, `${role} ${name || email} @ ${label}: ${res.error.message}`).not.toBeNull();
          console.log(`  ${role} ${name || email} @ ${label}: NOT SAVED - ${res.error.message}`);
          await ua.closeModal().catch(() => {});
          continue;
        }
        console.log(`  ${role} ${name || email} @ ${label}: ${res.url} ${res.status}${res.status >= 400 ? ` - ${res.body}` : ''}`);
        expect(res.status, `save for ${name || email} @ ${label}: ${res.body}`).toBeLessThan(400);
        await ua.closeModal();

        // One reopen verifies every place in this group at once.
        await ua.openUser(email);
        const heldAfter = await ua.readRolesHeld();
        for (const place of group) {
          expect((heldAfter[role] || []).some((p) => UserAssignmentsPage.placeMatches(p, place)),
            `${name || email} should hold ${role} @ ${where(place)} after Save`).toBe(true);
          mapped.push(place);
        }
        await ua.closeModal();
      }

      if (user && user.email === email) {
        recordLastCreatedUser(prefix, { ...user, roleGranted: true, places: mapped });
      }
    });
  }
});
