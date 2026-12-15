const { test } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { drsEnv, loginSuperAdmin, makeDumper } = require('../utils/drs-ui');
const { drsSuperAdmin } = require('../../config/drs-environments');

// ===========================================================================
// DRS EXPLORATION — ROUND 30. READ-ONLY, ENFORCED.
// CR1 (docs/cr-drs-user-management-and-assignment-model.md): user creation for
// ALL roles moved from PULSE to DRS Common User Management, live on drs-dev +
// pulse-qa. Round 6 measured this app on uat for Vendors only; this round maps
// what user creation + role/place assignment look like on dev:
//   1. DRS profile menu -> User Management (new tab? own login? which host?);
//   2. Users tab: grid columns, filter, row count;
//   3. Add User dialog: fields, User Type options, the fields AGEL vs Vendor
//      each show, Status options, Manager Email suggestions (never saved);
//   4. Edit dialog of the first row (does it carry roles?) - never saved;
//   5. Roles tab;
//   6. Pulse -> Roles and User Assignments: Role -> Place -> Users, and the
//      "+" that adds users (opened, never saved).
// Every non-GET API call on EVERY host is aborted (reads that go out as POST
// /query|/search are let through), so nothing here can create or change data.
// Run: npx cross-env DRS_ENV=dev playwright test --project=drs tests/drs/inspection/00_drs_explore_round30_user_management_users.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const OUT = path.resolve(__dirname, '../../../drs-explore/round30');

let context, page, dump;
const blocked = [];
const apiCalls = [];
const summary = { env: ENV.key, screens: [], findings: {} };

test.afterAll(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'blocked-writes.txt'), blocked.join('\n') || '(none)');
  fs.writeFileSync(path.join(OUT, 'api-calls.txt'), [...new Set(apiCalls)].join('\n') || '(none)');
  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
  if (context) await context.close();
});

const clean = (t) => String(t || '').trim().replace(/\s+/g, ' ');

async function texts(locator) {
  return (await locator.allInnerTexts().catch(() => [])).map(clean).filter(Boolean);
}

// Runs one section; a failure is recorded and the next section still runs.
async function section(name, fn) {
  try {
    await fn();
  } catch (e) {
    summary.findings[`${name}Error`] = e.message.split('\n')[0];
    console.log(`  !! ${name}: ${e.message.split('\n')[0]}`);
    await dump(`${name}-error`).catch(() => {});
  }
}

// The dialog's form fields, by label, with what kind of control each is.
async function dialogFields(dialog) {
  return dialog.locator('input, textarea, select, button[role="combobox"], [role="combobox"]').evaluateAll((els) =>
    els.map((el) => {
      const id = el.id;
      const lbl = (id && document.querySelector(`label[for="${id}"]`))
        || el.closest('label')
        || (el.closest('[data-part="root"], .field, div') || {}).querySelector?.('label');
      return {
        label: lbl ? lbl.innerText.trim() : '',
        tag: el.tagName.toLowerCase(),
        type: el.getAttribute('type') || '',
        role: el.getAttribute('role') || '',
        placeholder: el.getAttribute('placeholder') || '',
        disabled: el.disabled || el.getAttribute('aria-disabled') === 'true',
        value: el.value || '',
      };
    }));
}

// Comboboxes here open from their "Toggle suggestions" button (pass 1: a click
// on the input itself timed out). In the Add User dialog the button is the
// combobox's sibling inside a labelled group; on User Assignments it WRAPS the
// combobox.
function toggleFor(scope, matcher) {
  return scope.getByRole('group').filter({ hasText: matcher }).getByRole('button', { name: 'Toggle suggestions' }).first()
    .or(scope.getByRole('button', { name: 'Toggle suggestions' }).filter({ has: page.getByRole('combobox', { name: matcher }) }).first())
    .first();
}

// Opens the combobox whose label matches, lists its options, closes it.
async function optionsOf(scope, matcher) {
  await toggleFor(scope, matcher).click({ timeout: 10000 });
  await page.waitForTimeout(1200);
  const opts = await texts(page.locator('[role="option"]:visible'));
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(400);
  return opts;
}

async function pickOption(scope, matcher, text) {
  await toggleFor(scope, matcher).click({ timeout: 10000 });
  await page.getByRole('option', { name: text, exact: true }).first().click({ timeout: 10000 });
  await page.waitForTimeout(1200);
}

test('DRS Common User Management: users, add-user form, role assignments', async ({ browser }) => {
  test.setTimeout(12 * 60 * 1000);
  context = await browser.newContext({ viewport: { width: 1700, height: 1100 } });
  await context.route('**/*', async (route) => {
    const req = route.request();
    const isApi = ['fetch', 'xhr'].includes(req.resourceType());
    if (isApi) apiCalls.push(`${req.method()} ${req.url().split('?')[0]}`);
    const allowed = req.method() === 'GET' || /\/(auth|login|query|search)(\/|$|\?)/i.test(req.url());
    if (isApi && !allowed) { blocked.push(`${req.method()} ${req.url()}`); return route.abort(); }
    return route.continue();
  });
  page = await context.newPage();
  dump = makeDumper(page, OUT, summary);

  // ---- 1. DRS -> profile menu -> User Management -------------------------
  await loginSuperAdmin(page, ENV);
  await dump('drs-projects');
  const avatar = page.getByText('Super Admin').first();
  const box = await avatar.boundingBox();
  if (box) await page.mouse.click(box.x + box.width + 28, box.y + box.height / 2);
  await page.waitForTimeout(1000);
  summary.findings.profileMenu = await texts(page.getByRole('menuitem'));
  console.log(`  profile menu: ${JSON.stringify(summary.findings.profileMenu)}`);
  await dump('profile-menu');

  const popupPromise = context.waitForEvent('page', { timeout: 15000 }).catch(() => null);
  await page.getByRole('menuitem', { name: /user management/i }).first().click();
  const popup = await popupPromise;
  summary.findings.openedInNewTab = !!popup;
  if (popup) {
    page = popup;
    await page.waitForLoadState('domcontentloaded').catch(() => {});
    dump = makeDumper(page, OUT, summary);
  }
  await page.waitForTimeout(3000);
  summary.findings.userManagementLandedOn = page.url();
  summary.findings.configuredUserManagementUrl = ENV.userManagementUrl;
  summary.findings.hostMatchesConfig = page.url().startsWith(ENV.userManagementUrl);
  console.log(`  new tab: ${!!popup}; landed on ${page.url()} (config: ${ENV.userManagementUrl})`);
  await dump('user-management-landing');

  if (/\/login/.test(page.url())) {
    // ONE attempt with the DRS Super Admin creds; a second could lock the account.
    const { email, password } = drsSuperAdmin();
    await page.getByRole('textbox', { name: 'Email' }).fill(email);
    await page.getByRole('textbox', { name: 'Password' }).fill(password);
    await page.getByRole('button', { name: 'Log In', exact: true }).click();
    await page.waitForURL((u) => !/\/login/.test(u.pathname), { timeout: 60000 }).catch(() => {});
    summary.findings.ownLoginNeeded = true;
    summary.findings.loginWithDrsCreds = /\/login/.test(page.url()) ? 'FAILED' : 'OK';
    console.log(`  own login with DRS creds: ${summary.findings.loginWithDrsCreds}`);
    await dump('user-management-after-login');
  } else {
    summary.findings.ownLoginNeeded = false;
  }

  // ---- 2. Users tab ------------------------------------------------------
  await section('usersTab', async () => {
    if (!/\/appSettings\/users/.test(page.url())) {
      await page.goto(`${new URL(page.url()).origin}/appSettings/users`);
    }
    await page.getByRole('tab', { name: 'Users' }).first().waitFor({ state: 'visible', timeout: 60000 });
    await page.waitForTimeout(2500);
    summary.findings.sidebar = await texts(page.locator('aside a, aside button, nav a, nav button'));
    summary.findings.tabs = await texts(page.getByRole('tab'));
    summary.findings.usersColumns = await texts(page.getByRole('columnheader'));
    summary.findings.usersRowCount = await page.getByRole('row').count();
    summary.findings.usersFirstRows = (await texts(page.getByRole('row'))).slice(1, 6);
    summary.findings.usersPagination = await texts(page.locator('[aria-label*="pagination" i], nav[aria-label*="page" i]'));
    console.log(`  tabs ${JSON.stringify(summary.findings.tabs)}; columns ${JSON.stringify(summary.findings.usersColumns)}; rows ${summary.findings.usersRowCount}`);
    await dump('users-tab');

    const filter = page.getByRole('button', { name: /filter/i }).first();
    if (await filter.isVisible().catch(() => false)) {
      await filter.click();
      await page.waitForTimeout(1000);
      await dump('users-filter');
      await page.keyboard.press('Escape').catch(() => {});
    }
  });

  // ---- 3. Add User dialog (never saved) ----------------------------------
  await section('addUser', async () => {
    await page.getByRole('button', { name: /add user/i }).first().click();
    const dialog = page.getByRole('dialog').filter({ hasText: /add user/i }).first();
    await dialog.waitFor({ state: 'visible', timeout: 30000 });
    await dump('add-user-empty');
    summary.findings.addUserFieldsEmpty = await dialogFields(dialog);
    summary.findings.addUserLabels = await texts(dialog.locator('label'));
    summary.findings.userTypeOptions = await optionsOf(dialog, /user type/i);
    summary.findings.statusOptions = await optionsOf(dialog, /status/i);
    console.log(`  labels ${JSON.stringify(summary.findings.addUserLabels)}`);
    console.log(`  user types ${JSON.stringify(summary.findings.userTypeOptions)}; status ${JSON.stringify(summary.findings.statusOptions)}`);

    for (const type of summary.findings.userTypeOptions) {
      await pickOption(dialog, /user type/i, type);
      const key = type.replace(/\W+/g, '');
      summary.findings[`addUserLabels_${key}`] = await texts(dialog.locator('label'));
      summary.findings[`addUserFields_${key}`] = await dialogFields(dialog);
      console.log(`  ${type} -> labels ${JSON.stringify(summary.findings[`addUserLabels_${key}`])}`);
      await dump(`add-user-type-${key}`);
      // Every other combobox this user type shows (vendor? manager?) - list it.
      const labels = await texts(dialog.getByRole('group').filter({ has: page.getByRole('combobox') }).locator('> :first-child'));
      for (const label of labels) {
        if (/user type|status/i.test(label)) continue;
        const opts = await optionsOf(dialog, label).catch((e) => [`(could not open: ${e.message.split('\n')[0]})`]);
        summary.findings[`addUserCombo_${key}_${label.replace(/\W+/g, '')}`] = opts.slice(0, 25);
        console.log(`    combo "${label}": ${opts.length} options, first ${JSON.stringify(opts.slice(0, 5))}`);
      }
    }

    // Save with everything empty shows which fields the form itself requires.
    // The write guard aborts the request if the form lets one out.
    await dialog.getByRole('button', { name: 'Save' }).click().catch(() => {});
    await page.waitForTimeout(1500);
    summary.findings.emptySaveMessages = await texts(dialog.locator('[role="alert"], [data-part="error-text"], .error, [class*="error" i]'));
    console.log(`  empty-save messages ${JSON.stringify(summary.findings.emptySaveMessages)}`);
    await dump('add-user-empty-save');

    await dialog.getByRole('button', { name: /close/i }).first().click().catch(() => page.keyboard.press('Escape'));
    await dialog.waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {});
  });

  // ---- 4. Edit dialog of the first user (never saved) --------------------
  await section('editUser', async () => {
    const row = page.getByRole('row').nth(1);
    await row.locator('button, svg').last().click();
    const dialog = page.getByRole('dialog').first();
    await dialog.waitFor({ state: 'visible', timeout: 30000 });
    summary.findings.editUserTitle = clean(await dialog.locator('h2, h3, [data-part="title"]').first().innerText().catch(() => ''));
    summary.findings.editUserLabels = await texts(dialog.locator('label'));
    summary.findings.editUserFields = await dialogFields(dialog);
    summary.findings.editUserText = clean(await dialog.innerText()).slice(0, 1500);
    console.log(`  edit "${summary.findings.editUserTitle}" labels ${JSON.stringify(summary.findings.editUserLabels)}`);
    await dump('edit-user');
    await dialog.getByRole('button', { name: /close|cancel/i }).first().click().catch(() => page.keyboard.press('Escape'));
    await dialog.waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {});
  });

  // ---- 5. Roles tab ------------------------------------------------------
  await section('rolesTab', async () => {
    await page.getByRole('tab', { name: 'Roles' }).first().click();
    await page.waitForTimeout(2500);
    summary.findings.rolesColumns = await texts(page.getByRole('columnheader'));
    summary.findings.rolesRows = (await texts(page.getByRole('row'))).slice(1, 40);
    console.log(`  roles columns ${JSON.stringify(summary.findings.rolesColumns)}; ${summary.findings.rolesRows.length} rows`);
    await dump('roles-tab');
  });

  // ---- 6. Pulse -> Roles + User Assignments ------------------------------
  await section('pulseAssignments', async () => {
    await page.getByText('Pulse', { exact: true }).first().click();
    await page.waitForTimeout(2500);
    summary.findings.pulseLandedOn = page.url();
    summary.findings.pulseTabs = await texts(page.getByRole('tab'));
    await dump('pulse-landing');

    const panel = () => page.getByRole('tabpanel').first();
    const rolesTab = page.getByRole('tab', { name: 'Roles' }).first();
    if (await rolesTab.isVisible().catch(() => false)) {
      await rolesTab.click();
      await page.waitForTimeout(2000);
      await dump('pulse-roles');
      // Pulse -> Roles: Role | Users. Click a flow role and see who holds it.
      await panel().getByText('Execution Engineer', { exact: true }).first().click();
      await page.waitForTimeout(2000);
      summary.findings.pulseRolesEE = clean(await panel().innerText().catch(() => '')).slice(0, 3000);
      summary.findings.pulseRolesButtons = await panel().getByRole('button').evaluateAll((els) =>
        els.map((b) => `${(b.innerText || b.getAttribute('aria-label') || '').trim()}${b.disabled ? ' [disabled]' : ''}`));
      await dump('pulse-roles-ee');
      // The header buttons (add / remove?) - open the first enabled one, never save.
      const btn = panel().getByRole('button').filter({ hasNot: page.locator('[disabled]') });
      for (let i = 0; i < Math.min(await btn.count(), 2); i += 1) {
        if (!(await btn.nth(i).isEnabled().catch(() => false))) continue;
        await btn.nth(i).click().catch(() => {});
        await page.waitForTimeout(1500);
        summary.findings[`pulseRolesButton${i}Opens`] = clean(await page.locator('[role="dialog"]:visible, [role="listbox"]:visible, [data-part="content"]:visible').first().innerText().catch(() => '(nothing)')).slice(0, 2000);
        await dump(`pulse-roles-ee-button${i}`);
        await page.keyboard.press('Escape').catch(() => {});
        await page.waitForTimeout(500);
      }
      await page.getByRole('button', { name: 'Cancel' }).first().click().catch(() => {});
    }

    await page.getByRole('tab', { name: /user assignments/i }).first().click();
    await page.waitForTimeout(2500);
    summary.findings.assignmentsUrl = page.url();

    // Execution Engineer: a flow role that used to be single-assignee in PULSE WAM.
    await panel().getByText('Execution Engineer', { exact: true }).first().click();
    await page.waitForTimeout(2000);

    // Place = Cluster -> Site -> Work location cascade. List each level, pick
    // Gujarat / Khavda when offered (where the suite's ground is), else the first.
    const place = {};
    for (const [label, prefer] of [[/select cluster/i, /gujarat/i], [/select site/i, /khavda/i], [/select work location/i, /^S-01|BL|solar/i]]) {
      const opts = await optionsOf(panel(), label).catch(() => []);
      const key = String(label).replace(/\W+/g, '');
      place[key] = opts.slice(0, 40);
      const choice = opts.find((o) => prefer.test(o)) || opts[0];
      if (!choice) break;
      await pickOption(panel(), label, choice);
      place[`${key}Chosen`] = choice;
    }
    summary.findings.eePlaceCascade = place;
    console.log(`  EE place cascade ${JSON.stringify(place).slice(0, 600)}`);
    summary.findings.eeAfterPlace = clean(await panel().innerText().catch(() => '')).slice(0, 4000);
    await dump('user-assignments-ee-place');

    // The "+" in the Users column header: opened, never saved.
    summary.findings.assignmentsButtons = await panel().getByRole('button').evaluateAll((els) =>
      els.map((b) => `${(b.innerText || b.getAttribute('aria-label') || '').trim()}${b.disabled ? ' [disabled]' : ''}`));
    const plus = panel().locator('button:not([aria-label="Toggle suggestions"])').filter({ hasNotText: /\w/ }).last();
    if (await plus.isEnabled().catch(() => false)) {
      await plus.click().catch(() => {});
      await page.waitForTimeout(2000);
      summary.findings.addUsersPopup = clean(await page.locator('[role="dialog"]:visible, [role="listbox"]:visible, [data-part="content"]:visible').first().innerText().catch(() => '(nothing)')).slice(0, 3000);
      await dump('user-assignments-plus');
      const combo = page.locator('[role="dialog"]:visible, [data-part="content"]:visible').getByRole('combobox').first();
      if (await combo.isVisible().catch(() => false)) {
        await combo.click().catch(() => {});
        await page.waitForTimeout(1500);
        summary.findings.addUsersOptions = (await texts(page.locator('[role="option"]:visible'))).slice(0, 30);
        await dump('user-assignments-plus-options');
      }
      await page.keyboard.press('Escape').catch(() => {});
    } else {
      summary.findings.addUsersPopup = 'Users "+" still disabled after picking a place';
    }
    console.log(`  "+" -> ${String(summary.findings.addUsersPopup).slice(0, 300)}`);
    await page.getByRole('button', { name: 'Cancel' }).first().click().catch(() => {});
  });

  // ---- 7. DRS sidebar entry (its own assignment screen?) -----------------
  await section('drsSidebar', async () => {
    await page.getByText('DRS', { exact: true }).first().click();
    await page.waitForTimeout(2500);
    summary.findings.drsSidebarUrl = page.url();
    summary.findings.drsSidebarTabs = await texts(page.getByRole('tab'));
    await dump('drs-sidebar');
    // DRS has its own Work Area Mapping tab - just look at it.
    await page.getByRole('tab', { name: 'Work Area Mapping' }).first().click();
    await page.waitForTimeout(2500);
    summary.findings.drsWamText = clean(await page.getByRole('tabpanel').first().innerText().catch(() => '')).slice(0, 2500);
    await dump('drs-work-area-mapping');
  });
});
