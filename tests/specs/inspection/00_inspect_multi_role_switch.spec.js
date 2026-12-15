const { test } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { makeDumper } = require('../../drs/utils/drs-ui');
const { loadLastCreatedUsers } = require('../../utils/user-counter-utils');
const { environmentKey } = require('../../config/environments');
const LoginPage = require('../../pages/LoginPage');

// ===========================================================================
// INSPECTION — MULTI-ROLE USER: THE "SWITCH ROLE" MENU (Pulse). READ-ONLY,
// ENFORCED: every non-GET API call after login is aborted and logged, so a
// role switch that needs a write is SEEN (blocked-writes.txt), not made.
// For the multi-role spec (app owner, 2026-11-04): a user may hold Admin, CAD,
// SAD, PAD, PM, EL, QL, EE, QI (and CI + CM); the roles are listed under the
// arrow beside the profile icon, current one ticked. Logs in as spec 74's
// AGELuserMULTI (9 roles; INSPECT_USER=<prefix> for another; the .env Admin
// holds only Admin, so it shows no dropdown), and records:
//   A. the header's user / role block and the menu it opens (role list, tick);
//   B. the dashboard's RFI / NC Distribution totals as Admin;
//   C. clicking another role (Project Manager): what it requests, what changes;
//   D. My Tasks tiles as whatever role is current.
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/inspection/00_inspect_multi_role_switch.spec.js --project=chromium --workers=1
// ===========================================================================

const OUT = path.resolve(__dirname, '../../../inspect-output/multi-role-switch');
const blocked = [];
const allowed = [];
const summary = { screens: [] };
let context;

test.afterAll(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'blocked-writes.txt'), blocked.join('\n') || '(none)');
  fs.writeFileSync(path.join(OUT, 'requests-after-switch.txt'), allowed.join('\n') || '(none)');
  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
  if (context) await context.close();
});

test('switch role menu, totals, tiles (read-only)', async ({ browser }) => {
  test.setTimeout(20 * 60 * 1000);
  const user = loadLastCreatedUsers({ env: environmentKey() })[process.env.INSPECT_USER || 'AGELuserMULTI'];
  if (!user) throw new Error('no AGELuserMULTI recorded - run spec 74 first');
  summary.user = { name: user.name, roles: user.roles };
  context = await browser.newContext({ permissions: ['geolocation', 'camera'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
  const page = await context.newPage();
  const login = new LoginPage(page);
  await login.goto();
  await login.login(user.email, process.env.BULK_USER_DEFAULT_PASSWORD);
  // Whatever a multi-role login lands on (a role picker? the dashboard?) - wait for the name.
  await page.getByText(user.name, { exact: true }).first().waitFor({ state: 'visible', timeout: 600000 });
  let watching = false;
  await context.route('**/*', async (route) => {
    const req = route.request();
    const isApi = ['fetch', 'xhr'].includes(req.resourceType());
    if (isApi && watching) allowed.push(`${req.method()} ${req.url()}`);
    if (isApi && req.method() !== 'GET' && !/\/(auth|login|logout)(\/|$|\?)/i.test(req.url())) {
      blocked.push(`${req.method()} ${req.url()} ${String(req.postData() || '').slice(0, 300)}`);
      return route.abort();
    }
    return route.continue();
  });
  const dump = makeDumper(page, OUT, summary);
  const totals = async () => page.locator('text=TOTAL').evaluateAll((els) => els.map((e) => (e.parentElement || e).innerText.replace(/\s+/g, ' ').trim()));

  // ---- A. Header user / role block and its menu --------------------------
  await page.waitForTimeout(3000);
  summary.header = await page.locator('header, [role="banner"]').first().innerText().catch(() => null);
  await dump('A1-dashboard-admin');
  // The header: the user name, then a button "Switch role" holding the current
  // role's name and the arrow (round 1: the .env Admin's single role shows no
  // such button; a 2+ role user does).
  const trigger = page.getByRole('button', { name: 'Switch role' });
  summary.triggerHtml = await trigger.evaluate((e) => e.outerHTML.slice(0, 1500)).catch(() => null);
  summary.currentRole = await trigger.innerText().catch(() => null);
  await trigger.click({ timeout: 15000 });
  await page.waitForTimeout(1500);
  summary.menu = await page.locator('[role="menu"]:visible, [data-part="content"]:visible, [role="dialog"]:visible')
    .evaluateAll((els) => els.map((e) => ({ role: e.getAttribute('role'), scope: e.getAttribute('data-scope'), text: e.innerText.replace(/\s+/g, ' ').trim(), html: e.outerHTML.slice(0, 4000) })));
  summary.menuItems = await page.locator('[role="menuitem"]:visible, [role="menuitemradio"]:visible, [role="option"]:visible')
    .evaluateAll((els) => els.map((e) => ({ role: e.getAttribute('role'), text: e.innerText.trim(), checked: e.getAttribute('aria-checked') || e.getAttribute('data-state') })));
  console.log(`  menu: ${JSON.stringify(summary.menu.map((m) => m.text))}`);
  console.log(`  items: ${JSON.stringify(summary.menuItems)}`);
  await dump('A2-role-menu-open');

  // ---- B. Totals as Admin --------------------------------------------------
  summary.totalsAdmin = await totals();
  console.log(`  totals as Admin: ${JSON.stringify(summary.totalsAdmin)}`);

  // ---- C. Click "Project Manager" in the menu -----------------------------
  watching = true;
  const pm = page.getByText('Project Manager', { exact: true }).last();
  if (await pm.isVisible().catch(() => false)) {
    await pm.click();
    await page.waitForTimeout(6000);
    summary.afterSwitchUrl = page.url();
    summary.afterSwitchHeader = await trigger.innerText().catch(() => null);
    summary.totalsAfterSwitch = await totals();
    console.log(`  after clicking PM: url ${summary.afterSwitchUrl}, header "${summary.afterSwitchHeader}", totals ${JSON.stringify(summary.totalsAfterSwitch)}`);
    await dump('C1-after-switch-click');
  } else {
    console.log('  no "Project Manager" entry visible in the menu');
  }
  watching = false;

  // ---- D. My Tasks tiles ---------------------------------------------------
  await page.getByText('My Tasks', { exact: true }).first().click().catch(() => {});
  await page.waitForTimeout(5000);
  summary.myTasks = (await page.locator('main').first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 1500);
  console.log(`  my tasks: ${summary.myTasks.slice(0, 400)}`);
  await dump('D1-my-tasks');
  console.log(`  blocked writes: ${blocked.length}`);
});
