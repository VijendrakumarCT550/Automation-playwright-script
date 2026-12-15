const { test } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { adminFreshLogin } = require('../../utils/helpers');

// ===========================================================================
// INSPECTION — the bulk-download modal/dropdown itself: single PDF vs ZIP
// choice, the 50-record cap, and what it looks like with 1 vs several ticked.
// Opens the dropdown/dialog only; does not actually trigger a download unless
// explicitly noted. Run against pulse-dev (app owner, 2026-11-24: avoid qa for
// now, many new features landing there).
// Run: npx cross-env PULSE_ENV=dev playwright test tests/specs/inspection/00_inspect_bulk_download_modal.spec.js --project=chromium --workers=1
// ===========================================================================

const OUT = path.resolve(__dirname, '../../../inspect-output/bulk-download');
fs.mkdirSync(OUT, { recursive: true });

async function dump(page, name) {
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true }).catch(() => {});
  console.log(`  [dump] ${name}`);
}

test('RFI Approved: tick one record, open the download control', async ({ browser }) => {
  test.setTimeout(10 * 60 * 1000);
  const admin = await adminFreshLogin(browser);
  try {
    const page = admin.page;
    await page.goto(`${process.env.BASE_URL}/my-tasks/rfi/list/approved`);
    await page.waitForLoadState('networkidle').catch(() => {});

    // Tick the first row's checkbox. Ark UI checkbox: the visible
    // [data-part="control"] div covers the hidden <input> and takes the
    // click (same pattern request-delete.js's selectableRow documents).
    const grid = page.locator('[role="grid"]:not([data-scope="date-picker"])').first();
    const firstCheckbox = grid.locator('.rdg-row[role="row"]').first().locator('[data-scope="checkbox"][data-part="control"]').first();
    await firstCheckbox.click();
    await dump(page, 'rfi-one-ticked');

    const selectedText = await page.getByText(/selected/i).first().innerText().catch(() => '(not found)');
    console.log(`  after ticking one: "${selectedText}"`);

    // The download control - find any button near "Download"/a download icon.
    const downloadBtn = page.getByRole('button', { name: /download/i }).first()
      .or(page.locator('button:has(svg.lucide-download)').first());
    const count = await downloadBtn.count();
    console.log(`  download button candidates: ${count}`);
    if (count) {
      await downloadBtn.first().click();
      await dump(page, 'rfi-download-menu-open');
      const menuText = (await page.locator('[role="menu"], [role="dialog"], [role="listbox"]').first().innerText().catch(() => '')).trim();
      console.log(`  download menu/dialog text: ${JSON.stringify(menuText)}`);
      await page.keyboard.press('Escape').catch(() => {});
    }

    // Select-all checkbox: what happens past 50 (there may be fewer than 50
    // Approved RFIs on this env - report what's offered either way).
    const selectAll = page.locator('[role="columnheader"]').first().locator('[data-scope="checkbox"][data-part="control"]').first();
    if (await selectAll.count()) {
      await selectAll.click();
      await dump(page, 'rfi-select-all');
      const afterAllText = await page.getByText(/selected/i).first().innerText().catch(() => '(not found)');
      console.log(`  after Select all: "${afterAllText}"`);
      const capWarning = await page.getByText(/50|maximum|limit/i).allInnerTexts().catch(() => []);
      console.log(`  cap-related text: ${JSON.stringify(capWarning)}`);
    }
  } finally {
    await admin.context.close().catch(() => {});
  }
});
