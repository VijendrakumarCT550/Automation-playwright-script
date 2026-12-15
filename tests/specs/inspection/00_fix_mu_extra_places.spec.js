const { test, expect } = require('@playwright/test');
const { drsEnv, drsSuperAdmin } = require('../../config/drs-environments');
const UserAssignmentsPage = require('../../drs/pages/UserAssignmentsPage');

// FIX, not recon: Management User (MURPT) was found holding FOUR separate place entries
// (Gujarat / Gujarat>Khavda / Gujarat>Khavda>S05b / Gujarat>Khavda>S05b>BL01) instead of just
// the one intended (S05b>BL01) — a real bug in addPlace()/fillPlaceChain() staging every
// intermediate level as its own card for a role whose cascade goes to Work Area depth (the only
// one of our Reports-ground roles that does). Removes the three shallow, unintended entries,
// keeping only Gujarat>Khavda>S05b>BL01.
const ENV = drsEnv();
const EXTRA_PLACES = [
  { cluster: 'Gujarat' },
  { cluster: 'Gujarat', site: 'Khavda' },
  { cluster: 'Gujarat', site: 'Khavda', workLocation: 'S05b' },
];

test('FIX: remove Management User (MURPT)\'s 3 extra, unintended place entries', async ({ browser }) => {
  test.setTimeout(5 * 60 * 1000);
  const context = await browser.newContext();
  const page = await context.newPage();
  const ua = new UserAssignmentsPage(page, ENV.userManagementUrl);
  await ua.login(drsSuperAdmin());

  const email = process.env.REPORT_USER_ROLE_MU_EMAIL;

  for (const place of EXTRA_PLACES) {
    await ua.openUser(email);
    const held = await ua.readRolesHeld();
    const list = held['Management User'] || [];
    const stillThere = list.some((p) => UserAssignmentsPage.placeMatches(p, place));
    if (!stillThere) {
      console.log(`  Already gone: ${JSON.stringify(place)}`);
      await ua.closeModal();
      continue;
    }
    await ua.openHeldPlace('Management User', place);
    await ua.removeFromPlace();
    console.log(`  Removed: ${JSON.stringify(place)}`);
    await ua.closeModal();
  }

  await ua.openUser(email);
  const finalHeld = await ua.readRolesHeld();
  console.log('\nFinal Roles Held:', JSON.stringify(finalHeld, null, 2));
  expect(finalHeld['Management User'] || [], 'Management User should hold exactly ONE place after cleanup')
    .toHaveLength(1);
  await ua.closeModal();

  await context.close();
});
