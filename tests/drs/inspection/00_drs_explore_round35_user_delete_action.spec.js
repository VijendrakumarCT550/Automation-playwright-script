const { test } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { drsEnv } = require('../utils/drs-ui');
const { drsSuperAdmin } = require('../../config/drs-environments');
const { loadLastCreatedUsers } = require('../../utils/user-counter-utils');
const { environmentKey } = require('../../config/environments');
const UserManagementUsersPage = require('../pages/UserManagementUsersPage');

// ===========================================================================
// DRS EXPLORATION - ROUND 35. READ-ONLY, ENFORCED (every non-GET API call to
// auth-mgmt-<env> aborted). The app owner wants spec 44 to DELETE a prefix's
// previous DRS user when it creates a fresh one, instead of leaving it
// orphaned. Before wiring that up: what does the Users grid's "Action" column
// actually offer (an icon button? inline or a confirm dialog? a DELETE
// request, or something else)? Opens the row for one of today's own CR
// prefixes (safe to inspect/click - created and discarded by this suite) and
// dumps the Action cell + whatever opens from it. Nothing is confirmed/saved.
//
// Run: npx cross-env DRS_ENV=dev PULSE_ENV=qa playwright test --project=drs tests/drs/inspection/00_drs_explore_round35_user_delete_action.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const OUT = path.resolve(__dirname, '../../../drs-explore/round35');
const blocked = [];
let context;

test.afterAll(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'blocked-writes.txt'), blocked.join('\n') || '(none)');
  if (context) await context.close();
});

test('Users grid Action column - what does it offer', async ({ browser }) => {
  test.setTimeout(5 * 60 * 1000);
  const pulseKey = environmentKey();
  const users = loadLastCreatedUsers({ env: pulseKey });
  const target = users.EECR || Object.values(users)[0];
  if (!target) { console.log('no recorded user to inspect - run spec 44 first'); return; }

  context = await browser.newContext();
  const page = await context.newPage();
  await context.route('**/*', async (route) => {
    const req = route.request();
    const u = req.url();
    const isApi = ['fetch', 'xhr'].includes(req.resourceType());
    const allowed = req.method() === 'GET' || /\/auth\//i.test(u) || /\/login/i.test(u) || /\/api\/v1\/query\//i.test(u);
    if (isApi && u.includes('auth-mgmt') && !allowed) {
      blocked.push(`${req.method()} ${u}`);
      return route.abort();
    }
    return route.continue();
  });

  const um = new UserManagementUsersPage(page, ENV.userManagementUrl);
  await um.login(drsSuperAdmin());
  await um.gotoUsers();
  await um.usersSearchBox.fill(target.email);
  const row = page.getByRole('row').filter({ hasText: target.email }).first();
  await row.waitFor({ state: 'visible', timeout: 20000 });

  fs.mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: path.join(OUT, '01-row.png') });
  const rowAria = await row.ariaSnapshot({ timeout: 10000 }).catch((e) => `failed: ${e.message}`);
  fs.writeFileSync(path.join(OUT, '01-row.aria.txt'), `target: ${target.email}\n\n${rowAria}`);

  // Whatever is in the last gridcell ("Action") - buttons, icons, menu trigger.
  const cells = row.getByRole('gridcell');
  const actionCell = cells.last();
  const actionAria = await actionCell.ariaSnapshot({ timeout: 10000 }).catch((e) => `failed: ${e.message}`);
  fs.writeFileSync(path.join(OUT, '02-action-cell.aria.txt'), actionAria);
  const html = await actionCell.evaluate((el) => el.outerHTML).catch((e) => `failed: ${e.message}`);
  fs.writeFileSync(path.join(OUT, '02-action-cell.html'), html);

  // Try clicking whatever button(s) live there, one at a time, dumping what
  // opens - then Escape, never confirm.
  const buttons = actionCell.getByRole('button');
  const count = await buttons.count();
  console.log(`  Action cell has ${count} button(s)`);
  for (let i = 0; i < count; i += 1) {
    const btn = buttons.nth(i);
    const label = (await btn.getAttribute('aria-label')) || (await btn.innerText().catch(() => '')) || `button-${i}`;
    console.log(`  [${i}] "${label}"`);
    await btn.click({ timeout: 10000 }).catch((e) => console.log(`    click failed: ${e.message}`));
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(OUT, `03-after-click-${i}.png`) }).catch(() => {});
    const bodyAria = await page.locator('body').ariaSnapshot({ timeout: 10000 }).catch((e) => `failed: ${e.message}`);
    fs.writeFileSync(path.join(OUT, `03-after-click-${i}.aria.txt`), `clicked: "${label}"\n\n${bodyAria}`);
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(300);
  }

  console.log(`  blocked writes: ${blocked.length ? blocked.join(', ') : '(none)'}`);
});
