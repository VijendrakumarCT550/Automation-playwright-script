const { test, expect } = require('@playwright/test');
const { wamPlan, skipUnlessConfirmed, where, openUserManagement, ensureWamUser, ensureNotMapped } = require('../utils/drs-wam');

// ===========================================================================
// 71 — WAM (new model): AN INACTIVE USER IS NOT OFFERED FOR MAPPING. (W8)
// docs/cr-drs-user-management-and-assignment-model.md §7 ("Status rule", app
// owner 2026-10-31: an Inactive user is not visible for mapping).
//
// An AGEL EE is created with Status Inactive (`inactiveUser` -> `create`,
// named AGELuserEE<abc><batch>, recorded as AGELuserEE_INACTIVE). On the
// per-user User Assignments screen (reworked 2026-11-23) there is no separate
// global "Pick a user" search any more - a role is assigned from the target's
// OWN row, so this now checks that the Inactive user's own row either isn't
// listed, or can't actually be granted a role. If it can, the spec fails AND
// removes the mapping it would otherwise leave behind.
// Run: npx cross-env DRS_ENV=dev PULSE_ENV=qa playwright test tests/specs/59_drs_wam_inactive_user_not_offered.spec.js --project=chromium --workers=1
// ===========================================================================

const plan = wamPlan();

test.describe('WAM new model - an Inactive user is not offered for mapping (71)', () => {
  skipUnlessConfirmed(test, plan);

  test('an Inactive user cannot be granted a role from their own row', async ({ browser }) => {
    test.setTimeout(15 * 60 * 1000);
    const um = await openUserManagement(browser);
    try {
      const user = await ensureWamUser(um.um, plan.inactiveUser, plan);
      const row = await um.um.findUser(user.email, { status: 'Inactive' });
      expect(row, `${user.email} should be listed under the Users filter "Inactive"`).not.toBeNull();
      expect(row.status, `${user.email} should be Inactive`).toBe('Inactive');

      // Start from a clean, unmapped state every run - a leftover mapping
      // from a PRIOR run (e.g. one where the app allowed the grant and this
      // spec's own undo step then failed) would make the "add place" step
      // below fail for the wrong reason (already held, not freshly staged),
      // producing a false pass that looks identical to a correct refusal.
      await ensureNotMapped(um.ua, user, plan.place).catch((e) => console.log(`  pre-clean: ${e.message}`));

      const outcome = await (async () => {
        const assignmentsRow = await um.ua.findRow(user.email);
        if (!assignmentsRow) return 'not listed in User Assignments';
        await um.ua.openUser(user.email);
        await um.ua.pickRole(user.role);
        await um.ua.addPlace(plan.place);
        await um.ua.save();
        return 'mapped';
      })().catch((e) => (e.notOffered ? `role not offered: ${e.message}` : `error: ${e.message}`));

      if (outcome === 'mapped') {
        await undoMapping(um, user);
      } else {
        await um.ua.closeModal().catch(() => {});
      }
      console.log(`  ${user.name} (Inactive) @ ${where(plan.place)}: ${outcome}`);
      expect(outcome, `the Inactive ${user.name} must not be mappable at ${where(plan.place)} (got: "${outcome}")`).not.toBe('mapped');
    } finally {
      await um.ua.closeModal().catch(() => {});
      await um.context.close();
    }
  });
});

// Undoes a mapping the app should have refused, so no Inactive user is left placed.
async function undoMapping(um, user) {
  await um.ua.closeModal().catch(() => {});
  await um.ua.openUser(user.email);
  await um.ua.openHeldPlace(user.role, plan.place);
  await um.ua.removeFromPlace();
  await um.ua.save().catch((e) => console.log(`  could not undo the mapping of ${user.name}: ${e.message}`));
  await um.ua.closeModal().catch(() => {});
}
