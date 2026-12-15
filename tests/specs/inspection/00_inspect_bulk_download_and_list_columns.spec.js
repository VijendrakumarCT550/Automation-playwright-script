const { test } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { adminFreshLogin, loginFreshUserSession } = require('../../utils/helpers');
const { loadLastCreatedUsers } = require('../../utils/user-counter-utils');
const { environmentKey } = require('../../config/environments');

// ===========================================================================
// INSPECTION — bulk download (RFI/NC) + the new checkbox column (app owner,
// 2026-11-24): a checkbox at the start of the RFI/NC list (desktop) and on
// the mobile card lets several records be selected for bulk download
// (consolidated single PDF or separate ZIP, max 50 at a time, Approved
// records only - RFI's "inspection checklist report", NC). Download is
// offered to every role; delete (specs 76-82) stays Admin/Super Admin only.
// Read-only: looks at the UI, does not click Download or Delete.
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/inspection/00_inspect_bulk_download_and_list_columns.spec.js --project=chromium --workers=1
// ===========================================================================

const OUT = path.resolve(__dirname, '../../../inspect-output/bulk-download');
fs.mkdirSync(OUT, { recursive: true });

async function dump(page, name) {
  await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {});
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true }).catch(() => {});
  console.log(`  [dump] ${name}`);
}

async function readGridHeaders(page) {
  const grid = page.locator('[role="grid"]:not([data-scope="date-picker"])').first();
  const headers = grid.locator('[role="columnheader"]');
  const count = await headers.count();
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const h = headers.nth(i);
    const colIndex = await h.getAttribute('aria-colindex');
    const text = (await h.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    out.push(`col=${colIndex} "${text}"`);
  }
  return out;
}

async function readFirstRowCells(page) {
  const grid = page.locator('[role="grid"]:not([data-scope="date-picker"])').first();
  const row = grid.locator('.rdg-row[role="row"]').first();
  if (!(await row.count())) return ['(no rows)'];
  const cells = row.locator('[role="gridcell"]');
  const count = await cells.count();
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const c = cells.nth(i);
    const colIndex = await c.getAttribute('aria-colindex');
    const hasCheckbox = (await c.locator('input[type="checkbox"], [role="checkbox"]').count()) > 0;
    const text = (await c.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    out.push(`col=${colIndex}${hasCheckbox ? ' [CHECKBOX]' : ''} "${text}"`);
  }
  return out;
}

test('Admin: RFI and NC Approved lists - checkbox column, headers, bulk download/delete affordances', async ({ browser }) => {
  test.setTimeout(10 * 60 * 1000);
  const admin = await adminFreshLogin(browser);
  try {
    const page = admin.page;
    for (const [kind, url] of [['rfi', '/my-tasks/rfi/list/approved'], ['nc', '/my-tasks/nc/list/approved']]) {
      await page.goto(`${process.env.BASE_URL}${url}`);
      await page.waitForLoadState('networkidle').catch(() => {});
      console.log(`  ${kind} Approved headers: ${JSON.stringify(await readGridHeaders(page))}`);
      console.log(`  ${kind} Approved first row: ${JSON.stringify(await readFirstRowCells(page))}`);
      // Any bulk-action bar/button text visible (Download / Delete / Export…).
      const actionWords = await page.getByText(/download|delete|export|selected/i).allInnerTexts().catch(() => []);
      console.log(`  ${kind} action-area text: ${JSON.stringify([...new Set(actionWords.map((t) => t.trim()).filter(Boolean))])}`);
      await dump(page, `admin-${kind}-approved`);
    }
  } finally {
    await admin.context.close().catch(() => {});
  }
});

test('CI flow user: RFI Approved list - is the checkbox/download offered, is delete offered', async ({ browser }) => {
  test.setTimeout(10 * 60 * 1000);
  const ci = loadLastCreatedUsers({ env: environmentKey() }).CICR;
  if (!ci) { console.log('  no CICR recorded for this PULSE_ENV - skipping'); return; }
  const { context, page } = await loginFreshUserSession(browser, ci.email, process.env.BULK_USER_DEFAULT_PASSWORD);
  try {
    await page.goto(`${process.env.BASE_URL}/my-tasks/rfi/list/approved`);
    await page.waitForLoadState('networkidle').catch(() => {});
    console.log(`  CI RFI Approved headers: ${JSON.stringify(await readGridHeaders(page))}`);
    console.log(`  CI RFI Approved first row: ${JSON.stringify(await readFirstRowCells(page))}`);
    const actionWords = await page.getByText(/download|delete|export|selected/i).allInnerTexts().catch(() => []);
    console.log(`  CI action-area text: ${JSON.stringify([...new Set(actionWords.map((t) => t.trim()).filter(Boolean))])}`);
    await dump(page, 'ci-rfi-approved');
  } finally {
    await context.close().catch(() => {});
  }
});

test('Admin: mobile view - card checkbox for bulk download', async ({ browser }) => {
  test.setTimeout(10 * 60 * 1000);
  const admin = await adminFreshLogin(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const page = admin.page;
    await page.goto(`${process.env.BASE_URL}/my-tasks/rfi/list/approved`);
    await page.waitForLoadState('networkidle').catch(() => {});
    await dump(page, 'admin-rfi-approved-mobile');
    const bodyText = (await page.locator('body').innerText().catch(() => '')).slice(0, 2000);
    console.log(`  mobile body text (first 2000 chars): ${bodyText.replace(/\n+/g, ' | ')}`);
  } finally {
    await admin.context.close().catch(() => {});
  }
});
