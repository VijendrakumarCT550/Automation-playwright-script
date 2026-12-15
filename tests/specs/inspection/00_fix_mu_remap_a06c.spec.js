const { test, expect } = require('@playwright/test');
const { drsEnv, drsSuperAdmin } = require('../../config/drs-environments');
const UserAssignmentsPage = require('../../drs/pages/UserAssignmentsPage');

// FIX: Management User (MURPT) was wrongly mapped at S05b>BL01 (stale, pre-A-06c-ground design)
// AND had 3 extra unintended shallow entries from the addPlace()/fillPlaceChain() bug. Removes
// ALL FOUR existing entries, then maps the ONE correct place — app owner, 2026-12-02: "for MU
// keep it at Site level not below" — Gujarat > Khavda, no Work Location/Work Area. Management
// User's own cascade "can stop at any level, down to Work Area" (round 32 recon) — Site is a
// directly supported stop, not a forced minimum depth, same shape Site Admin already uses.
const ENV = drsEnv();
const OLD_PLACES = [
  { cluster: 'Gujarat' },
  { cluster: 'Gujarat', site: 'Khavda' },
  { cluster: 'Gujarat', site: 'Khavda', workLocation: 'S05b' },
  { cluster: 'Gujarat', site: 'Khavda', workLocation: 'S05b', workArea: 'BL01' },
];
const NEW_PLACE = { cluster: 'Gujarat', site: 'Khavda' };

test('FIX: remap Management User (MURPT) from S05b>BL01 (+3 stray entries) to Site level (Gujarat>Khavda)', async ({ browser }) => {
  test.setTimeout(6 * 60 * 1000);
  const context = await browser.newContext();
  const page = await context.newPage();
  const ua = new UserAssignmentsPage(page, ENV.userManagementUrl);
  await ua.login(drsSuperAdmin());

  const email = process.env.REPORT_USER_ROLE_MU_EMAIL;

  for (const place of OLD_PLACES) {
    await ua.openUser(email);
    const held = await ua.readRolesHeld();
    const stillThere = (held['Management User'] || []).some((p) => UserAssignmentsPage.placeMatches(p, place));
    if (!stillThere) {
      console.log(`  Already gone: ${JSON.stringify(place)}`);
      await ua.closeModal();
      continue;
    }
    await ua.openHeldPlace('Management User', place);
    await ua.removeFromPlace();
    // removeFromPlace() only STAGES the removal — save() is what actually commits it
    // (established pattern, e.g. drs-wam.js's ensureNotMapped). Missing this is why the
    // earlier attempt reported "Removed" per place but nothing ever actually changed.
    const res = await ua.save();
    console.log(`  Removed: ${JSON.stringify(place)} -> save ${res.status}`);
    expect(res.status, `save removal of ${JSON.stringify(place)}: ${res.body}`).toBeLessThan(400);
    await ua.closeModal();
  }

  await ua.openUser(email);
  const heldAfterCleanup = await ua.readRolesHeld();
  console.log('\nAfter cleanup, Roles Held:', JSON.stringify(heldAfterCleanup));
  expect(heldAfterCleanup['Management User'] || [], 'Management User should hold NO places after cleanup').toHaveLength(0);
  await ua.closeModal();

  await ua.openUser(email);
  await ua.pickRole('Management User');
  await ua.addPlace(NEW_PLACE);
  const res = await ua.save();
  console.log(`\nMapped to Gujarat>Khavda (Site level): ${res.url} ${res.status}${res.status >= 400 ? ` - ${res.body}` : ''}`);
  expect(res.status, `save for Management User @ Gujarat>Khavda: ${res.body}`).toBeLessThan(400);
  await ua.closeModal();

  await ua.openUser(email);
  const finalHeld = await ua.readRolesHeld();
  console.log('\nFinal Roles Held:', JSON.stringify(finalHeld));
  expect((finalHeld['Management User'] || []).some((p) => UserAssignmentsPage.placeMatches(p, NEW_PLACE)),
    'Management User should hold exactly Gujarat>Khavda').toBe(true);
  expect(finalHeld['Management User'], 'Management User should hold exactly ONE place').toHaveLength(1);
  await ua.closeModal();

  await context.close();
});
