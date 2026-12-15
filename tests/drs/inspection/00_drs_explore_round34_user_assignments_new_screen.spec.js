const { test } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { drsEnv, makeDumper } = require('../utils/drs-ui');
const { drsSuperAdmin } = require('../../config/drs-environments');
const { loadLastCreatedUsers } = require('../../utils/user-counter-utils');
const { environmentKey } = require('../../config/environments');
const UserManagementVendorPage = require('../pages/UserManagementVendorPage');

// ===========================================================================
// DRS EXPLORATION — ROUND 34. READ-ONLY, ENFORCED (every non-GET API call
// aborted). User Assignments (auth-mgmt-<env>/pulse/user-assignments) has
// moved from the old Role | Place | Users columns to a per-user list + modal
// (app owner, 2026-11-23, with screenshots). This round maps:
//   A. The list screen: stat cards, search, filter, table columns.
//   B. The per-user modal for a user with NO role yet (AGEL, then Vendor of
//      each category): "ROLES HELD" section, "ASSIGN A ROLE" Role dropdown
//      options (does AGEL exclude Contractor Incharge/Contractor Manager? does
//      a vendor's category filter the list the way the old "Vendor users only
//      offered where their vendor is mapped" rule did?).
//   C. The per-user modal for a user that ALREADY holds one or more roles
//      (ROLES HELD display format: role name + scope path), and what the
//      "ASSIGN A ROLE" dropdown offers on top of that (held roles excluded?).
//   D. Picking a role in "ASSIGN A ROLE": what the work-region picker looks
//      like now (cascade levels, per-package exclude, Save/Cancel scope — one
//      role at a time, or still a staged multi-add?). Not saved — read the
//      form, then Cancel.
// Everything is cancelled; nothing is saved. Uses existing users from
// last-created-users.json (qa): AGELuserMULTI/SCuserMULTI/TPIAuserMULTI
// (roleGranted:false, multi-role candidates) plus one already-mapped user
// per family (EECR/CICR/TAuserQI) as the "already has roles" case.
//
// Run: npx cross-env DRS_ENV=dev PULSE_ENV=qa playwright test --project=drs tests/drs/inspection/00_drs_explore_round34_user_assignments_new_screen.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const OUT = path.resolve(__dirname, '../../../drs-explore/round34');
const blocked = [];
const summary = { env: ENV.key, screens: [], list: {}, modals: {} };
let context;

test.afterAll(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'blocked-writes.txt'), blocked.join('\n') || '(none)');
  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
  if (context) await context.close();
});

test('new User Assignments list + per-user modal', async ({ browser }) => {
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

  const users = loadLastCreatedUsers({ env: environmentKey() });
  const visibleOptions = async () => (await page.locator('[role="option"]:visible').allInnerTexts()).map((t) => t.trim()).filter(Boolean);

  // ---- A. The list screen --------------------------------------------------
  await page.goto(`${ENV.userManagementUrl}/pulse/user-assignments`);
  await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
  summary.list.url = page.url();
  summary.list.statCards = (await page.locator('body').innerText()).split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 30);
  summary.list.headers = (await page.getByRole('columnheader').allInnerTexts()).map((t) => t.trim());
  summary.list.tabs = (await page.getByRole('tab').allInnerTexts()).map((t) => t.trim());
  console.log(`  list headers: ${JSON.stringify(summary.list.headers)}`);
  await dump('A1-user-assignments-list');

  // Open the filter popover (if any) read-only, to see what it offers.
  const filterBtn = page.locator('button:has(svg.lucide-filter), button:has(svg.lucide-funnel)').first();
  if (await filterBtn.isVisible().catch(() => false)) {
    await filterBtn.click();
    await page.waitForTimeout(600);
    summary.list.filterOptions = (await page.locator('[role="dialog"], [data-scope="popover"]').first().innerText().catch(() => '')).split('\n').map((l) => l.trim()).filter(Boolean);
    await dump('A2-filter-popover');
    await page.keyboard.press('Escape').catch(() => {});
  }

  const searchBox = page.getByRole('textbox', { name: /search/i }).first();

  // Opens a user's row by email via the search box, clicks it, and returns the
  // modal locator once visible (or null if the row never appeared).
  async function openUserModal(email) {
    await page.goto(`${ENV.userManagementUrl}/pulse/user-assignments`);
    await searchBox.waitFor({ state: 'visible', timeout: 30000 });
    await searchBox.fill(email);
    await page.waitForTimeout(1500);
    const row = page.getByRole('row').filter({ hasText: email }).first();
    if (!(await row.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false))) return null;
    const rowCells = (await row.getByRole('gridcell').allInnerTexts()).map((t) => t.trim());
    summary.modals[`${email}__rowCells`] = rowCells;
    console.log(`  row cells for ${email}: ${JSON.stringify(rowCells)}`);
    await row.click();
    const modal = page.getByRole('dialog').first();
    if (!(await modal.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false))) return null;
    return modal;
  }

  // Opens a combobox inside `modal` by its placeholder and picks `text` via CSS
  // (role-based locators don't resolve inside this modal).
  async function pickInModal(modal, placeholder, text) {
    const input = modal.locator(`input[placeholder="${placeholder}"]`).first();
    await input.locator('xpath=ancestor::button[@data-part="trigger"][1]').click({ timeout: 10000 });
    await page.waitForTimeout(600);
    const escaped = String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const option = page.locator('[role="option"]:visible').filter({ hasText: new RegExp(`^\\s*${escaped}\\s*$`) }).first();
    await option.waitFor({ state: 'visible', timeout: 10000 });
    await option.click();
    await page.waitForTimeout(1000);
  }

  // Reads ROLES HELD + the ASSIGN A ROLE dropdown options, screenshots, closes.
  async function inspectModal(label, email, { openRoleDropdown = true, pickRole = null, fillRegion = null } = {}) {
    const modal = await openUserModal(email);
    summary.modals[label] = { email, found: !!modal };
    if (!modal) { console.log(`  ${label} (${email}): row not found`); return; }
    const text = await modal.innerText();
    summary.modals[label].text = text;
    summary.modals[label].html = (await modal.innerHTML()).slice(0, 12000);
    console.log(`  ${label} (${email}):\n${text}\n---`);
    await dump(`modal-${label}`);

    if (openRoleDropdown) {
      const roleField = modal.getByRole('combobox', { name: /role/i }).first()
        .or(modal.locator('text=Select role').first());
      await roleField.click({ timeout: 10000 }).catch(() => {});
      await page.waitForTimeout(800);
      summary.modals[label].roleOptions = await visibleOptions();
      console.log(`  ${label} role options: ${JSON.stringify(summary.modals[label].roleOptions)}`);
      await dump(`modal-${label}-role-options`);

      if (pickRole && summary.modals[label].roleOptions.includes(pickRole)) {
        // getByRole('option') does not resolve inside this modal (the open
        // dialog hides the rest of the page from the accessibility tree, same
        // as the old "Add a user" dialog) - CSS only, as UserAssignmentsPage does.
        const escaped = pickRole.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        await page.locator('[role="option"]:visible').filter({ hasText: new RegExp(`^\\s*${escaped}\\s*$`) }).first().click({ timeout: 10000 });
        await page.waitForTimeout(1000);
        summary.modals[label].afterPickRole = { text: await modal.innerText(), html: (await modal.innerHTML()).slice(0, 12000) };
        console.log(`  ${label} after picking "${pickRole}":\n${summary.modals[label].afterPickRole.text}\n---`);
        await dump(`modal-${label}-after-pick-${pickRole.replace(/\s+/g, '-')}`);

        // Map every cascade combobox/dropdown the work-region picker now shows,
        // by its placeholder (role-based names are blank - no aria-label here).
        summary.modals[label].regionCombos = await modal.locator('input[placeholder]').evaluateAll(
          (els) => els.map((e) => e.getAttribute('placeholder')),
        );
        console.log(`  ${label} region/package fields after role pick: ${JSON.stringify(summary.modals[label].regionCombos)}`);

        if (fillRegion) {
          for (const [placeholder, value] of [
            ['Select cluster', fillRegion.cluster], ['Select site', fillRegion.site], ['Select work location', fillRegion.workLocation],
          ]) {
            if (!value) continue;
            await pickInModal(modal, placeholder, value);
            summary.modals[label][`after-${placeholder}`] = {
              text: await modal.innerText(),
              fields: await modal.locator('input[placeholder]').evaluateAll((els) => els.map((e) => e.getAttribute('placeholder'))),
              saveEnabled: !(await modal.getByRole('button', { name: 'Save', exact: true }).isDisabled().catch(() => true)),
            };
            console.log(`  ${label} after "${placeholder}"=${value}: fields=${JSON.stringify(summary.modals[label][`after-${placeholder}`].fields)} saveEnabled=${summary.modals[label][`after-${placeholder}`].saveEnabled}`);
            await dump(`modal-${label}-after-${placeholder.replace(/\s+/g, '-')}`);
          }
          summary.modals[label].finalHtml = (await modal.innerHTML()).slice(0, 16000);
        }
      } else if (pickRole) {
        console.log(`  ${label}: "${pickRole}" not offered, skipping pick`);
      }
    }

    await page.keyboard.press('Escape').catch(() => {});
    await modal.getByRole('button', { name: /cancel|close/i }).first().click({ timeout: 5000 }).catch(() => page.keyboard.press('Escape'));
    await modal.waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {});
  }

  // ---- B. No-role-yet users: AGEL, SC, TPIA (role list per user type) -------
  if (users.AGELuserMULTI) {
    await inspectModal('B1-agel-no-role', users.AGELuserMULTI.email, {
      pickRole: 'Execution Engineer',
      fillRegion: { cluster: 'Gujarat', site: 'Khavda', workLocation: 'A-06c' },
    });
  }
  if (users.SCuserMULTI) await inspectModal('B2-sc-vendor-no-role', users.SCuserMULTI.email, { pickRole: 'Contractor Incharge' });
  if (users.TPIAuserMULTI) await inspectModal('B3-tpia-vendor-no-role', users.TPIAuserMULTI.email, { pickRole: 'Execution Engineer' });
  if (users.TAuserQI) await inspectModal('B4-ta-vendor-already-qi', users.TAuserQI.email, { pickRole: null });

  // ---- D. Does picking Cluster/Site/WorkLocation AGAIN (same role) stage a
  // SECOND place card ("Pick another place to add it below")? And what region
  // depth does a Cluster-level-only / Site-level-only role show? -------------
  if (users.AGELuserMULTI) {
    const modal = await openUserModal(users.AGELuserMULTI.email);
    if (modal) {
      await pickInModal(modal, 'Select role', 'Execution Engineer');
      await pickInModal(modal, 'Select cluster', 'Gujarat');
      await pickInModal(modal, 'Select site', 'Khavda');
      await pickInModal(modal, 'Select work location', 'A-06c');
      await pickInModal(modal, 'Select cluster', 'Gujarat');
      await pickInModal(modal, 'Select site', 'Khavda');
      await pickInModal(modal, 'Select work location', 'S05b');
      summary.modals['D1-second-place-same-role'] = {
        text: await modal.innerText(),
        placeCards: await modal.locator('p.text.fs_xs.fw_semibold.c_neutral\\.11.px_1').allInnerTexts(),
      };
      console.log(`  D1 second place same role: ${JSON.stringify(summary.modals['D1-second-place-same-role'])}`);
      await dump('D1-second-place-same-role');
      await page.keyboard.press('Escape').catch(() => {});
      await modal.getByRole('button', { name: /cancel|close/i }).first().click({ timeout: 5000 }).catch(() => page.keyboard.press('Escape'));
      await modal.waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {});
    }

    // Region depth for Cluster Admin / Site Admin / Management User.
    for (const role of ['Cluster Admin', 'Site Admin', 'Management User']) {
      const m2 = await openUserModal(users.AGELuserMULTI.email);
      if (!m2) continue;
      await pickInModal(m2, 'Select role', role);
      const fields = await m2.locator('input[placeholder]').evaluateAll((els) => els.map((e) => e.getAttribute('placeholder')));
      summary.modals[`D2-depth-${role.replace(/\s+/g, '-')}`] = fields;
      console.log(`  D2 ${role} fields: ${JSON.stringify(fields)}`);
      await dump(`D2-depth-${role.replace(/\s+/g, '-')}`);
      await page.keyboard.press('Escape').catch(() => {});
      await m2.getByRole('button', { name: /cancel|close/i }).first().click({ timeout: 5000 }).catch(() => page.keyboard.press('Escape'));
      await m2.waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {});
    }
  }

  // ---- E. Clicking a HELD role's place button: edit/exclude/remove UI -------
  {
    const modal = await openUserModal('testwam2@adani.com');
    if (modal) {
      const roleBlock = modal.locator('p.fs_sm.fw_semibold', { hasText: 'Execution Lead' }).locator('xpath=..');
      await roleBlock.getByRole('button').first().click({ timeout: 10000 });
      await page.waitForTimeout(800);
      summary.modals['E1-click-held-place'] = {
        text: await modal.innerText(),
        html: (await modal.innerHTML()).slice(0, 10000),
      };
      console.log(`  E1 click held place (Execution Lead):\n${summary.modals['E1-click-held-place'].text}\n---`);
      await dump('E1-click-held-place');
      await page.keyboard.press('Escape').catch(() => {});
      await modal.getByRole('button', { name: /cancel|close/i }).first().click({ timeout: 5000 }).catch(() => page.keyboard.press('Escape'));
      await modal.waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {});
    }
  }

  // Sanity check: the app owner's OWN screenshot showed "testwam2" holding
  // Cluster Admin / Execution Lead / Project Manager. If that one still shows
  // its roles, the "No Pulse role yet" seen above for our batch users is real
  // data (reset), not a bug in this inspection script.
  await inspectModal('Z1-testwam2-sanity-check', 'testwam2@adani.com', { pickRole: null });

  // ---- C. Already-mapped users: ROLES HELD display + remaining options ------
  if (users.EECR) await inspectModal('C1-eecr-ee-already', users.EECR.email, { pickRole: null });
  if (users.PMCR) await inspectModal('C2-pmcr-pm-two-places', users.PMCR.email, { pickRole: null });
  if (users.CICR) await inspectModal('C3-cicr-vendor-ci-already', users.CICR.email, { pickRole: null });
});
