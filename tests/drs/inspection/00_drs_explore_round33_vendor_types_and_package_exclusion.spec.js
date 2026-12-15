const { test } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { drsEnv, makeDumper } = require('../utils/drs-ui');
const { drsSuperAdmin } = require('../../config/drs-environments');
const UserManagementVendorPage = require('../pages/UserManagementVendorPage');

// ===========================================================================
// DRS EXPLORATION — ROUND 33. READ-ONLY, ENFORCED (every non-GET API call aborted).
// Prerequisites for the vendor-type WAM specs (app owner, 2026-11-04):
//   A. Vendors: the Add Vendor "Category" options (Service Contractor / Third
//      Party Inspection Agency / Testing Agency?) and which vendors of each
//      kind already exist (searches + the grid's Category column).
//   B. Add User as Vendor: what the Vendor picker offers for those searches.
//   C. User Assignments, Execution Engineer @ A-06c: how a user card shows its
//      packages and exclusions (package level vs Work Area level), and the
//      "Add a user" dialog's Packages section. Cancelled, nothing saved.
// Run: npx cross-env DRS_ENV=dev playwright test --project=drs tests/drs/inspection/00_drs_explore_round33_vendor_types_and_package_exclusion.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const OUT = path.resolve(__dirname, '../../../drs-explore/round33');
const blocked = [];
const summary = { env: ENV.key, screens: [], vendors: {}, addUser: {}, assignments: {} };
let context;
const SEARCHES = ['AUTOMATION', 'INSPECTION', 'TESTING', 'TPIA', 'CHOUHAN', 'SHREEJI', 'PRATIBHA', 'CEG', 'Testing Agency'];
// Round 33b (2026-11-04): vendor names a TPIA vendor really has - is it offered in Add User?
const PICKER_SEARCHES = ['CCTech', 'Khavda TPI', 'Bureau', 'Lab', 'Test'];

test.afterAll(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'blocked-writes.txt'), blocked.join('\n') || '(none)');
  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
  if (context) await context.close();
});

test('vendor categories, vendor picker, package-level exclusion UI', async ({ browser }) => {
  test.setTimeout(20 * 60 * 1000);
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
  const vm = new UserManagementVendorPage(page, ENV.userManagementUrl);
  await vm.login(drsSuperAdmin());
  const visibleOptions = async () => (await page.locator('[role="option"]:visible').allInnerTexts()).map((t) => t.trim()).filter(Boolean);

  // ---- A. Vendors -----------------------------------------------------------
  await vm.gotoVendors();
  summary.vendors.headers = (await page.getByRole('columnheader').allInnerTexts()).map((t) => t.trim());
  summary.vendors.firstPage = (await page.getByRole('row').allInnerTexts()).slice(1, 30).map((t) => t.replace(/\s+/g, ' ').trim());
  await dump('A1-vendors');
  for (const term of SEARCHES) {
    await vm.searchBox.fill(term);
    await page.waitForTimeout(1500);
    summary.vendors[`search:${term}`] = (await page.getByRole('row').allInnerTexts()).slice(1, 20).map((t) => t.replace(/\s+/g, ' ').trim());
    console.log(`  vendors "${term}": ${JSON.stringify(summary.vendors[`search:${term}`])}`);
  }
  await vm.searchBox.fill('');
  await page.waitForTimeout(1500);
  // Every row, scrolling the grid (and paging if it pages): non-SC categories.
  const seen = new Map();
  for (let pageNo = 0; pageNo < 60; pageNo += 1) {
    for (let i = 0; i < 40; i += 1) {
      for (const t of await page.getByRole('row').allInnerTexts()) {
        const line = t.replace(/\s+/g, ' ').trim();
        if (line && !/^Code Name/.test(line)) seen.set(line, true);
      }
      const atEnd = await page.getByRole('grid').evaluate((el) => {
        const box = [el, ...el.querySelectorAll('*')].find((n) => n.scrollHeight > n.clientHeight + 5) || el;
        const before = box.scrollTop; box.scrollTop = box.scrollHeight; return box.scrollTop === before;
      }).catch(() => true);
      if (atEnd) break;
      await page.waitForTimeout(300);
    }
    const next = page.getByRole('button', { name: /next page|^next$|›|»/i }).first();
    if (!(await next.isEnabled().catch(() => false))) break;
    await next.click();
    await page.waitForTimeout(1500);
  }
  summary.vendors.total = seen.size;
  summary.vendors.nonServiceContractor = [...seen.keys()].filter((l) => !/Service Contractor$/.test(l));
  console.log(`  vendors read: ${seen.size}; not Service Contractor: ${JSON.stringify(summary.vendors.nonServiceContractor)}`);
  await page.getByRole('button', { name: 'Add Vendor' }).click();
  const vDialog = page.getByRole('dialog', { name: /Add Vendor/i });
  await vDialog.waitFor({ state: 'visible', timeout: 30000 });
  const category = vDialog.getByRole('combobox', { name: 'Category' });
  summary.vendors.categoryDefault = (await category.inputValue().catch(() => '')) || (await category.innerText().catch(() => ''));
  // A combobox inside its own group, with a sibling "Toggle suggestions"; its
  // input holds the value, which filters the list - cleared first.
  const catGroup = vDialog.getByRole('group').filter({ hasText: /^\s*Category/ });
  await category.fill('').catch(() => {});
  await catGroup.getByRole('button', { name: 'Toggle suggestions' }).click();
  await page.waitForTimeout(800);
  summary.vendors.categoryOptions = await visibleOptions();
  console.log(`  Category default "${summary.vendors.categoryDefault}", options ${JSON.stringify(summary.vendors.categoryOptions)}`);
  await dump('A2-add-vendor-category');
  await page.keyboard.press('Escape');
  await vDialog.getByRole('button', { name: 'Cancel' }).click().catch(() => page.keyboard.press('Escape'));

  // ---- B. Add User -> Vendor picker ----------------------------------------
  await page.goto(`${ENV.userManagementUrl}/appSettings/users`);
  await page.getByRole('button', { name: 'Add User' }).click({ timeout: 60000 });
  const uDialog = page.getByRole('dialog', { name: 'Add User' });
  await uDialog.waitFor({ state: 'visible', timeout: 30000 });
  const group = (label) => uDialog.getByRole('group').filter({ hasText: new RegExp(`^\\s*${label}`) });
  await group('User Type').getByRole('button', { name: 'Toggle suggestions' }).click();
  await page.getByRole('option', { name: 'Vendor', exact: true }).first().click();
  await page.waitForTimeout(800);
  summary.addUser.fields = (await uDialog.getByRole('group').allInnerTexts()).map((t) => t.split('\n')[0].trim());
  for (const term of [...SEARCHES, ...PICKER_SEARCHES]) {
    await group('Vendor').getByRole('button', { name: 'Toggle suggestions' }).click().catch(() => {});
    await group('Vendor').getByRole('combobox').fill(term).catch(() => {});
    await page.waitForTimeout(1200);
    summary.addUser[`vendor:${term}`] = (await visibleOptions()).slice(0, 15);
    console.log(`  Add User vendor "${term}": ${JSON.stringify(summary.addUser[`vendor:${term}`])}`);
    await page.keyboard.press('Escape').catch(() => {});
  }
  await dump('B1-add-user-vendor');
  await uDialog.getByRole('button', { name: 'Cancel' }).click().catch(() => page.keyboard.press('Escape'));

  // ---- C. User Assignments: user cards and package-level exclusion ----------
  await page.goto(`${ENV.userManagementUrl}/pulse/userAssignments`);
  const panel = page.getByRole('tabpanel').first();
  await panel.getByText('Execution Engineer', { exact: true }).waitFor({ state: 'visible', timeout: 60000 });
  await panel.getByText('Execution Engineer', { exact: true }).first().click();
  await page.waitForTimeout(1000);
  for (const [combo, value] of [['Select cluster', 'Gujarat'], ['Select site', 'Khavda'], ['Select work location', 'A-06c']]) {
    await panel.getByRole('button', { name: 'Toggle suggestions' }).filter({ has: page.getByRole('combobox', { name: combo }) }).first().click();
    await page.getByRole('option', { name: value, exact: true }).first().click();
    await page.waitForTimeout(1200);
  }
  await panel.getByRole('button', { name: 'Remove from this place' }).first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
  const firstRemove = panel.getByRole('button', { name: 'Remove from this place' }).first();
  summary.assignments.removeButton = await firstRemove.evaluate((b) => ({ text: b.innerText, aria: b.getAttribute('aria-label'), html: b.outerHTML.slice(0, 400) })).catch(() => null);
  summary.assignments.firstCard = await firstRemove.evaluate((b) => {
    let card = b.parentElement;
    for (let i = 0; i < 6 && card && !card.querySelector('[aria-label="Exclude work areas"], input[placeholder]'); i += 1) card = card.parentElement;
    return card ? { text: card.innerText.slice(0, 1500), html: card.outerHTML.slice(0, 6000) } : null;
  }).catch(() => null);
  summary.assignments.excludeCombos = await panel.getByRole('combobox', { name: 'Exclude work areas' }).count();
  summary.assignments.checkboxes = await panel.getByRole('checkbox').evaluateAll((els) => els.slice(0, 20).map((e) => e.getAttribute('aria-label') || e.closest('label')?.innerText || ''));
  summary.assignments.switches = await panel.getByRole('switch').count();
  console.log(`  card: ${JSON.stringify(summary.assignments.firstCard && summary.assignments.firstCard.text)}`);
  await dump('C1-ee-a06c-users');
  // A card's exclude list: the options a package offers (does it list the package itself?).
  await panel.getByRole('button', { name: 'Toggle suggestions' })
    .filter({ has: page.getByRole('combobox', { name: 'Exclude work areas' }) }).first().click().catch(() => {});
  await page.waitForTimeout(800);
  summary.assignments.cardExcludeOptions = (await visibleOptions()).slice(0, 80);
  await dump('C2-card-exclude-open');
  await page.keyboard.press('Escape').catch(() => {});
  // The "+" Add a user dialog's Packages section.
  await panel.locator('button:not([aria-label])').filter({ hasNotText: /\S/ }).first().click().catch(() => {});
  const aDialog = page.getByRole('dialog').filter({ hasText: /add a user/i });
  if (await aDialog.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false)) {
    summary.assignments.addDialog = { text: (await aDialog.innerText()).slice(0, 1500), html: (await aDialog.innerHTML()).slice(0, 8000) };
    summary.assignments.addDialogCheckboxes = await aDialog.getByRole('checkbox').count();
    summary.assignments.addDialogSwitches = await aDialog.getByRole('switch').count();
    await dump('C3-add-a-user-dialog');
    await aDialog.getByRole('button', { name: 'Cancel' }).click().catch(() => page.keyboard.press('Escape'));
  }
  await page.getByRole('button', { name: 'Cancel' }).first().click().catch(() => {});
});
