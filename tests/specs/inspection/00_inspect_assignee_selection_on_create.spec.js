const { test } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { loginAsFlowUser } = require('../../utils/helpers');
const { loadLastCreatedUsers } = require('../../utils/user-counter-utils');
const { discardCreateForm } = require('../../utils/rfi-dependency-flow');
const MyTasksPage = require('../../pages/MyTasksPage');
const RFICreatePage = require('../../pages/RFICreatePage');
const NCCreatePage = require('../../pages/NCCreatePage');

// THROWAWAY INSPECTOR — CR5 (docs/cr-drs-user-management-and-assignment-model.md):
// the RFI / NC create forms now ask the creator to PICK the users in the flow
// (app owner, 2026-11-02): a creator who is part of the flow picks the other
// two, anyone else picks all three; each dropdown is populated from WAM.
//
// Run on pulse-qa with spec 56/57's DRS users (mapped on A-06c). For each
// creator below it opens the create form, fills page 1 WITHOUT a Work Section
// (RFI '__skip__'; NC no work section, no photo), then records every field
// that looks like a user/assignee picker and lists its options. NOTHING is
// proceeded or submitted; the RFI form is cancelled through its Yes popup.
//   1. RFI as CI  (part of the flow -> 2 pickers?)
//   2. NC  as QI  (part of the flow)
//   3. NC  as PM  (not part of the flow -> 3 pickers?)
// It also proves a DRS-created user can log in to Pulse at all.
//
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/inspection/00_inspect_assignee_selection_on_create.spec.js --workers=1

const OUT = path.resolve(__dirname, '../../../inspect-output/assignee-selection');
const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;
const users = loadLastCreatedUsers();
const summary = {};

const RFI_DATA = {
  workLocation: 'A-06c', workArea: '__first__', package: 'Civil',
  subPackage: '__first__', activity: '__first__', subActivity: '__first__',
  inspectionCheckpoint: '__first__', inspectionChecklist: '__first__',
  workSection: '__skip__',
};
const NC_DATA = {
  workLocation: 'A-06c', workArea: '__first__', vendorName: 'CHOUHAN', package: 'Civil',
  activity: '__first__', subActivity: '__first__', capturePhoto: false,
};

test.afterAll(() => {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
});

async function dump(page, name) {
  fs.mkdirSync(OUT, { recursive: true });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true }).catch(() => {});
  const aria = await page.locator('body').ariaSnapshot({ timeout: 20000 }).catch((e) => `ariaSnapshot failed: ${e.message}`);
  fs.writeFileSync(path.join(OUT, `${name}.aria.txt`), `URL: ${page.url()}\n\n${aria}`);
}

// Every label on the form, and the ones that look like a user picker with
// what their dropdown offers (opened and closed, never chosen).
async function readPickers(page) {
  const labels = (await page.locator('label, legend, p, span').allInnerTexts())
    .map((t) => t.trim().replace(/\s+/g, ' ')).filter((t) => t && t.length < 60);
  const roleLike = /contractor|incharge|execution engineer|quality inspector|\bCI\b|\bEE\b|\bQI\b|assign|approver|reviewer|select user|user/i;
  const pickerLabels = [...new Set(labels.filter((t) => roleLike.test(t)))];
  const pickers = [];
  for (const label of pickerLabels.slice(0, 8)) {
    const field = page.locator('div').filter({ has: page.getByText(label, { exact: true }) })
      .filter({ has: page.locator('[role="combobox"], select, input') }).last();
    const combo = field.locator('[role="combobox"], select, input').first();
    if (!(await combo.isVisible().catch(() => false))) continue;
    await combo.click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(1200);
    const options = (await page.locator('[role="option"]:visible').allInnerTexts()).map((t) => t.trim()).filter(Boolean);
    pickers.push({ label, value: await combo.inputValue().catch(() => ''), options: options.slice(0, 30), optionCount: options.length });
    await page.locator('body').click({ position: { x: 5, y: 5 } }).catch(() => {}); // close without Escape (Escape leaves the RFI form)
    await page.waitForTimeout(500);
  }
  return { allLabels: [...new Set(labels)].slice(0, 120), pickers };
}

// PASS 2 (2026-11-02). Pass 1 found the field ORDER changed: Work Location ->
// PACKAGE -> WORK AREA (-> Vendor Name for NC) -> the user pickers (disabled until
// those are chosen) -> Sub-Package / Activity ... The page objects still pick Work
// Area before Package, so Work Area listed "No items found". This pass picks in
// the new order, then opens each picker and lists what it offers. Pass 1 also
// found the NC form saves a server draft as soon as it is filled
// (/my-tasks/nc/create/<uuid>); this pass tries the NC Cancel to see what it does.
const PICKERS = /^(AGEL Execution Engineer|AGEL Quality Inspector|Contractor Incharge)/i;

async function listPickerOptions(form, page) {
  const out = {};
  const combos = page.getByRole('combobox', { name: PICKERS });
  const n = await combos.count();
  for (let i = 0; i < n; i += 1) {
    const combo = combos.nth(i);
    const label = (await combo.getAttribute('aria-label')) || (await combo.evaluate((el) => {
      const id = el.getAttribute('aria-labelledby');
      return id ? (document.getElementById(id) || {}).innerText : '';
    })) || `picker${i}`;
    out[label.trim()] = { disabled: await combo.isDisabled().catch(() => null) };
    const listbox = await form._openDropdown(combo).catch(() => null);
    if (listbox) {
      out[label.trim()].options = (await listbox.locator('[role="option"]').allInnerTexts()).map((t) => t.trim());
      await page.getByText(/Required fields/i).first().click().catch(() => {}); // close without Escape
      await page.waitForTimeout(400);
    }
  }
  return out;
}

for (const { key, role, kind } of [
  { key: 'CICR', role: 'CI', kind: 'RFI' },
  { key: 'PMCR', role: 'PM', kind: 'NC' },
]) {
  test(`${kind} create form as ${role} (${key}) - pass 2`, async ({ page }) => {
    test.setTimeout(15 * 60 * 1000);
    const user = users[key];
    if (!user) throw new Error(`${key} not recorded for this env - run specs 56/57 first`);
    const s = (summary[`${kind}-${role}-pass2`] = { user: user.email });
    await loginAsFlowUser(page, user.email, PASSWORD);

    try {
      let form;
      if (kind === 'RFI') {
        const tasks = new MyTasksPage(page);
        await tasks.waitForLoad();
        await tasks.clickCreateRFI();
        form = new RFICreatePage(page);
        await form.selectOption(form.workLocationDropdown, 'A-06c');
        await form.selectOption(form.packageDropdown, 'Civil');
        await form.selectFirstAvailable(form.workAreaDropdown);
      } else {
        form = new NCCreatePage(page);
        await form.goto();
        await form.clickCreateNC();
        await form._selectScrollableOption(form.workLocationDropdown, 'A-06c');
        await form._selectScrollableOption(form.packageDropdown, 'Civil');
        await form.selectFirstDropdownOption(form.workAreaDropdown);
        await form._selectScrollableOption(form.vendorNameDropdown, 'CHOUHAN').catch((e) => { s.vendorError = e.message.split('\n')[0]; });
      }
      s.workArea = await form.workAreaDropdown.inputValue().catch(() => null);
      await dump(page, `${kind}-${role}-p2-1-cascade-done`);
      // Some forms build the picker's open-handler on the generic BasePage helper; RFICreatePage has its own.
      if (!form._openDropdown) form._openDropdown = RFICreatePage.prototype._openDropdown.bind(form);
      s.pickers = await listPickerOptions(form, page);
      console.log(`  ${kind} as ${role} @ A-06c / Civil / ${s.workArea}:`);
      for (const [label, p] of Object.entries(s.pickers)) {
        console.log(`    ${label}: ${p.options ? `${p.options.length} -> ${JSON.stringify(p.options.slice(0, 12))}` : 'did not open'}${p.disabled ? ' [disabled]' : ''}`);
      }
      await dump(page, `${kind}-${role}-p2-2-pickers`);
    } finally {
      if (kind === 'RFI') {
        await discardCreateForm(page).catch(() => {});
      } else {
        // NC Cancel: what does it ask, and is the server draft gone afterwards?
        s.ncUrlBeforeCancel = page.url();
        await page.getByRole('button', { name: 'Cancel', exact: true }).click().catch(() => {});
        await page.waitForTimeout(1500);
        s.ncCancelDialog = (await page.locator('[role="dialog"]:visible, [role="alertdialog"]:visible').first().innerText().catch(() => '(no dialog)')).trim();
        await dump(page, `${kind}-${role}-p2-3-cancel-dialog`);
        await page.getByRole('button', { name: /^\s*yes\s*$/i }).first().click().catch(() => {});
        await page.waitForTimeout(2000);
        s.ncUrlAfterCancel = page.url();
        console.log(`  NC Cancel dialog: ${JSON.stringify(s.ncCancelDialog)}; ${s.ncUrlBeforeCancel} -> ${s.ncUrlAfterCancel}`);
      }
      await dump(page, `${kind}-${role}-p2-4-left`);
    }
  });
}
