const { test } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { drsEnv, makeDumper } = require('../utils/drs-ui');
const { drsSuperAdmin } = require('../../config/drs-environments');
const UserManagementVendorPage = require('../pages/UserManagementVendorPage');

// ===========================================================================
// DRS EXPLORATION — ROUND 31. READ-ONLY, ENFORCED.
// Follow-up to round 30 (docs/cr-drs-user-management-and-assignment-model.md §7):
//   1. Add User validation: round 30's empty Save flagged only Status. Here
//      Status = Active (the app owner's rule) and Name/Email/Phone stay blank -
//      does the form flag them, or does it let a create request out?
//      Then a malformed email/phone, then Vendor with no Vendor picked.
//   2. Pulse -> User Assignments, Execution Engineer at Gujarat > Khavda >
//      S-01 - 75MW: open the Users "+" picker and one "Exclude work areas"
//      dropdown, list what they offer, never Save.
// Every non-GET API call on EVERY host is aborted and recorded: a recorded
// POST means the FORM let the request out (a validation gap), and the guard
// kept it from reaching the server.
// Run: npx cross-env DRS_ENV=dev playwright test --project=drs tests/drs/inspection/00_drs_explore_round31_add_user_validation_and_place_picker.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const OUT = path.resolve(__dirname, '../../../drs-explore/round31');

let context, page, dump;
const blocked = [];
const summary = { env: ENV.key, screens: [], findings: {} };

test.afterAll(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'blocked-writes.txt'), blocked.join('\n') || '(none)');
  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
  if (context) await context.close();
});

const clean = (t) => String(t || '').trim().replace(/\s+/g, ' ');
const texts = async (loc) => (await loc.allInnerTexts().catch(() => [])).map(clean).filter(Boolean);

async function section(name, fn) {
  try {
    await fn();
  } catch (e) {
    summary.findings[`${name}Error`] = e.message.split('\n')[0];
    console.log(`  !! ${name}: ${e.message.split('\n')[0]}`);
    await dump(`${name}-error`).catch(() => {});
  }
}

// Round 30: comboboxes open only from their "Toggle suggestions" button - the
// group's sibling in Add User, the wrapping button on User Assignments.
function toggleFor(scope, matcher) {
  return scope.getByRole('group').filter({ hasText: matcher }).getByRole('button', { name: 'Toggle suggestions' }).first()
    .or(scope.getByRole('button', { name: 'Toggle suggestions' }).filter({ has: page.getByRole('combobox', { name: matcher }) }).first())
    .first();
}

async function pickOption(scope, matcher, text) {
  await toggleFor(scope, matcher).click({ timeout: 10000 });
  await page.getByRole('option', { name: text, exact: true }).first().click({ timeout: 10000 });
  await page.waitForTimeout(1000);
}

// Presses Save and reports the field messages plus any write the form let out.
async function trySave(dialog, label) {
  const before = blocked.length;
  await dialog.getByRole('button', { name: 'Save' }).click();
  await page.waitForTimeout(2500);
  const messages = await texts(dialog.locator('[data-part="error-text"], [role="alert"], [class*="error" i]'));
  const writes = blocked.slice(before);
  const toasts = await texts(page.locator('[data-sonner-toast], [role="status"]'));
  summary.findings[`save_${label}`] = { messages, requestLetOut: writes, toasts, dialogStillOpen: await dialog.isVisible() };
  console.log(`  save[${label}] messages ${JSON.stringify(messages)}; request let out ${JSON.stringify(writes)}; toasts ${JSON.stringify(toasts)}`);
  await dump(`save-${label}`);
}

async function openAddUser() {
  await page.getByRole('button', { name: /add user/i }).first().click();
  const dialog = page.getByRole('dialog').filter({ hasText: /add user/i }).first();
  await dialog.waitFor({ state: 'visible', timeout: 30000 });
  return dialog;
}

async function closeDialog(dialog) {
  await dialog.locator('button').first().click().catch(() => page.keyboard.press('Escape'));
  await dialog.waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {});
}

test('Add User validation + User Assignments "+" picker', async ({ browser }) => {
  test.setTimeout(10 * 60 * 1000);
  context = await browser.newContext({ viewport: { width: 1700, height: 1100 } });
  await context.route('**/*', async (route) => {
    const req = route.request();
    const isApi = ['fetch', 'xhr'].includes(req.resourceType());
    const allowed = req.method() === 'GET' || /\/(auth|login|query|search)(\/|$|\?)/i.test(req.url());
    if (isApi && !allowed) {
      blocked.push(`${req.method()} ${req.url()} ${String(req.postData() || '').slice(0, 400)}`);
      return route.abort();
    }
    return route.continue();
  });
  page = await context.newPage();
  dump = makeDumper(page, OUT, summary);

  const um = new UserManagementVendorPage(page, ENV.userManagementUrl);
  await um.login(drsSuperAdmin());
  await page.goto(`${ENV.userManagementUrl}/appSettings/users`);
  await page.getByRole('tab', { name: 'Users' }).first().waitFor({ state: 'visible', timeout: 60000 });
  await page.waitForTimeout(2000);
  await dump('users');

  // ---- 1. Add User validation --------------------------------------------
  await section('agelBlank', async () => {
    const dialog = await openAddUser();
    await pickOption(dialog, /user type/i, 'AGEL');
    await pickOption(dialog, /status/i, 'Active');
    await trySave(dialog, 'agel-active-name-email-phone-blank');
    await closeDialog(dialog);
  });

  await section('agelMalformed', async () => {
    const dialog = await openAddUser();
    await pickOption(dialog, /user type/i, 'AGEL');
    await dialog.getByRole('textbox', { name: 'Name*' }).fill('Round31 Probe');
    await dialog.getByRole('textbox', { name: 'Email*' }).fill('not-an-email');
    await dialog.getByRole('textbox', { name: 'Phone*' }).fill('12ab');
    await pickOption(dialog, /status/i, 'Active');
    await trySave(dialog, 'agel-bad-email-bad-phone');
    await closeDialog(dialog);
  });

  await section('vendorNoVendor', async () => {
    const dialog = await openAddUser();
    await pickOption(dialog, /user type/i, 'Vendor');
    await dialog.getByRole('textbox', { name: 'Name*' }).fill('Round31 Probe');
    await dialog.getByRole('textbox', { name: 'Email*' }).fill('round31.probe@example.com');
    await dialog.getByRole('textbox', { name: 'Phone*' }).fill('9000000031');
    await pickOption(dialog, /status/i, 'Active');
    await trySave(dialog, 'vendor-no-vendor-picked');
    await closeDialog(dialog);
  });

  // ---- 2. User Assignments: "+" picker + Exclude work areas --------------
  await section('placePicker', async () => {
    await page.goto(`${ENV.userManagementUrl}/pulse/userAssignments`);
    const panel = page.getByRole('tabpanel').first();
    await panel.getByText('Execution Engineer', { exact: true }).first().waitFor({ state: 'visible', timeout: 60000 });
    await panel.getByText('Execution Engineer', { exact: true }).first().click();
    await page.waitForTimeout(1500);
    await pickOption(panel, /select cluster/i, 'Gujarat');
    await pickOption(panel, /select site/i, 'Khavda');
    await pickOption(panel, /select work location/i, 'S-01 - 75MW');
    await page.waitForTimeout(2000);
    summary.findings.usersAtPlace = await texts(panel.getByRole('button').filter({ hasNotText: /^$/ }).locator('p'));
    await dump('ee-at-S-01-75MW');

    // The Users "+" is the only textless, unlabelled button in the panel
    // (round 30's button dump: the first "" entry). "Remove from this place"
    // and "Toggle suggestions" carry aria-labels.
    const plus = panel.locator('button:not([aria-label])').filter({ hasNotText: /\S/ }).first();
    summary.findings.plusEnabled = await plus.isEnabled().catch(() => false);
    // Pass 1 of this round: "+" opens an "Add a user" dialog - User ("Pick a
    // user"), Packages (Civil / Electrical / Mechanical, each "Exclude work
    // areas"), Cancel / Add. The page behind it is inert, so read the dialog.
    await plus.click({ timeout: 10000 });
    const dialog = page.getByRole('dialog').filter({ hasText: /add a user/i }).first();
    await dialog.waitFor({ state: 'visible', timeout: 15000 });
    summary.findings.addAUserDialog = clean(await dialog.innerText()).slice(0, 1500);
    summary.findings.addAUserControls = await dialog.locator('button, [role="combobox"]').evaluateAll((els) =>
      els.map((b) => `${b.getAttribute('role') || b.tagName.toLowerCase()} "${(b.getAttribute('aria-label') || b.innerText || '').trim()}"${b.disabled ? ' [disabled]' : ''}`));
    await dump('add-a-user-dialog');

    // The user picker: how many users it offers, and whether it is the whole
    // user list or only some of them (Inactive users must not be here).
    await dialog.getByRole('button', { name: 'Toggle suggestions' }).first().click({ timeout: 10000 });
    await page.waitForTimeout(1500);
    const userOpts = await texts(page.locator('[role="option"]:visible'));
    summary.findings.pickAUserCount = userOpts.length;
    summary.findings.pickAUserOptions = userOpts.slice(0, 60);
    await dump('pick-a-user-options');
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(500);
    console.log(`  "Pick a user": ${userOpts.length} options, first ${JSON.stringify(userOpts.slice(0, 8))}`);

    // Civil "Exclude work areas": which Work Areas of S-01 - 75MW it offers.
    await dialog.getByRole('button', { name: 'Toggle suggestions' }).nth(1).click({ timeout: 10000 });
    await page.waitForTimeout(1500);
    summary.findings.excludeWorkAreaOptions = (await texts(page.locator('[role="option"]:visible'))).slice(0, 80);
    await dump('exclude-work-areas-options');
    await page.keyboard.press('Escape').catch(() => {});
    console.log(`  Civil exclude options (${summary.findings.excludeWorkAreaOptions.length}) ${JSON.stringify(summary.findings.excludeWorkAreaOptions.slice(0, 15))}`);
    summary.findings.addButtonEnabledWithNoUser = await dialog.getByRole('button', { name: 'Add', exact: true }).isEnabled().catch(() => null);

    await dialog.getByRole('button', { name: 'Cancel' }).click().catch(() => page.keyboard.press('Escape'));
    await page.getByRole('button', { name: 'Cancel' }).first().click().catch(() => {});
  });
});
