const { test } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { drsEnv, makeDumper } = require('../utils/drs-ui');
const { drsSuperAdmin } = require('../../config/drs-environments');
const UserManagementVendorPage = require('../pages/UserManagementVendorPage');

// ===========================================================================
// DRS EXPLORATION — ROUND 32. READ-ONLY, ENFORCED.
// Pulse -> User Assignments: for EVERY Pulse role, which Place levels does the
// cascade offer (Cluster / Site / Work location), and is the "+" enabled once
// the deepest level is picked? Feeds spec 57's mapping file - an admin tier may
// stop at Cluster or Site, and Admin may hold no place at all.
// Run: npx cross-env DRS_ENV=dev playwright test --project=drs tests/drs/inspection/00_drs_explore_round32_place_levels_per_role.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const OUT = path.resolve(__dirname, '../../../drs-explore/round32');
const blocked = [];
const summary = { env: ENV.key, screens: [], roles: {} };
let context;

test.afterAll(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'blocked-writes.txt'), blocked.join('\n') || '(none)');
  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
  if (context) await context.close();
});

test('place levels per role on User Assignments', async ({ browser }) => {
  test.setTimeout(15 * 60 * 1000);
  context = await browser.newContext({ viewport: { width: 1700, height: 1100 } });
  await context.route('**/*', async (route) => {
    const req = route.request();
    const isApi = ['fetch', 'xhr'].includes(req.resourceType());
    const allowed = req.method() === 'GET' || /\/(auth|login|query|search)(\/|$|\?)/i.test(req.url());
    if (isApi && !allowed) { blocked.push(`${req.method()} ${req.url()}`); return route.abort(); }
    return route.continue();
  });
  const page = await context.newPage();
  const dump = makeDumper(page, OUT, summary);
  await new UserManagementVendorPage(page, ENV.userManagementUrl).login(drsSuperAdmin());
  await page.goto(`${ENV.userManagementUrl}/pulse/userAssignments`);
  const panel = page.getByRole('tabpanel').first();
  await panel.getByText('Execution Engineer', { exact: true }).waitFor({ state: 'visible', timeout: 60000 });
  const roles = (await panel.locator('p').allInnerTexts()).map((t) => t.trim())
    .filter((t) => t && !/^(Role|Place|Users)$/.test(t)).slice(0, 14);

  const toggle = (name) => panel.getByRole('button', { name: 'Toggle suggestions' })
    .filter({ has: page.getByRole('combobox', { name }) }).first();
  const pick = async (name, prefer) => {
    await toggle(name).click({ timeout: 8000 });
    await page.waitForTimeout(800);
    const opts = (await page.locator('[role="option"]:visible').allInnerTexts()).map((t) => t.trim());
    const choice = opts.find((o) => prefer.test(o)) || opts[0];
    if (choice) await page.getByRole('option', { name: choice, exact: true }).first().click();
    else await page.keyboard.press('Escape');
    await page.waitForTimeout(1200);
    return choice || null;
  };

  for (const role of roles) {
    const r = {};
    await panel.getByText(role, { exact: true }).first().click();
    await page.waitForTimeout(1500);
    r.levels = (await panel.getByRole('combobox').evaluateAll((els) =>
      els.map((e) => e.getAttribute('aria-label') || e.getAttribute('placeholder') || '').filter((n) => /^select /i.test(n))));
    r.message = (await panel.locator('p').allInnerTexts()).map((t) => t.trim())
      .filter((t) => /place|hold|grant|pick/i.test(t)).slice(0, 3);
    if (r.levels.some((l) => /cluster/i.test(l))) r.cluster = await pick('Select cluster', /gujarat/i);
    if (r.levels.some((l) => /site/i.test(l))) r.site = await pick('Select site', /khavda/i).catch(() => null);
    if (r.levels.some((l) => /work location/i.test(l))) r.workLocation = await pick('Select work location', /^S05b$/i).catch(() => null);
    r.plusEnabled = await panel.locator('button:not([aria-label])').filter({ hasNotText: /\S/ }).first().isEnabled().catch(() => null);
    r.usersShown = await panel.getByRole('button', { name: 'Remove from this place' }).count();
    r.hasExclude = (await panel.getByRole('combobox', { name: 'Exclude work areas' }).count()) > 0;
    summary.roles[role] = r;
    console.log(`  ${role.padEnd(20)} levels=${JSON.stringify(r.levels)} picked=${[r.cluster, r.site, r.workLocation].filter(Boolean).join(' > ')} plus=${r.plusEnabled} users=${r.usersShown} exclude=${r.hasExclude} ${r.message.join(' | ')}`);
    await dump(`role-${role.replace(/\W+/g, '')}`);
    await page.getByRole('button', { name: 'Cancel' }).first().click().catch(() => {});
  }
});
