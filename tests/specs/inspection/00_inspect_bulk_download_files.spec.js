const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { adminFreshLogin } = require('../../utils/helpers');

// ===========================================================================
// INSPECTION — actually triggers both bulk-download options (Merged PDF,
// Individual PDFs as zip) for RFI and NC, and inspects the real downloaded
// file (name, extension, size). Non-destructive (download only).
// Run: npx cross-env PULSE_ENV=dev playwright test tests/specs/inspection/00_inspect_bulk_download_files.spec.js --project=chromium --workers=1
// ===========================================================================

const OUT = path.resolve(__dirname, '../../../inspect-output/bulk-download');
fs.mkdirSync(OUT, { recursive: true });

async function tickFirstN(page, n) {
  const grid = page.locator('[role="grid"]:not([data-scope="date-picker"])').first();
  const rows = grid.locator('.rdg-row[role="row"]');
  for (let i = 0; i < n; i += 1) {
    await rows.nth(i).locator('[data-scope="checkbox"][data-part="control"]').first().click();
  }
}

async function downloadVia(page, label) {
  await page.locator('button:has(svg.lucide-download)').first().click();
  // Same Ark UI quirk as the comboboxes elsewhere in this app: the open
  // menu's items are visually rendered but Playwright's own visibility
  // check reports them hidden (role-based locators don't resolve) - CSS
  // :visible only, like [role="option"]:visible is used for comboboxes.
  const option = page.locator('[role="menuitem"]:visible').filter({ hasText: label }).first();
  await option.waitFor({ state: 'visible', timeout: 10000 });
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 30000 }),
    option.click(),
  ]);
  const suggested = download.suggestedFilename();
  const savePath = path.join(OUT, suggested);
  await download.saveAs(savePath);
  const size = fs.statSync(savePath).size;
  return { suggested, size };
}

for (const kind of ['rfi', 'nc']) {
  test(`${kind}: Merged PDF and Individual PDFs (zip), 2 records`, async ({ browser }) => {
    test.setTimeout(10 * 60 * 1000);
    const admin = await adminFreshLogin(browser);
    try {
      const page = admin.page;
      await page.goto(`${process.env.BASE_URL}/my-tasks/${kind}/list/approved`);
      await page.waitForLoadState('networkidle').catch(() => {});

      await tickFirstN(page, 2);
      const merged = await downloadVia(page, 'Merged PDF');
      console.log(`  ${kind} Merged PDF: "${merged.suggested}" (${merged.size} bytes)`);
      expect(merged.size, `${kind} Merged PDF should be a real file`).toBeGreaterThan(1000);

      // Re-tick (the selection likely cleared after downloading) and try ZIP.
      await page.reload();
      await page.waitForLoadState('networkidle').catch(() => {});
      await tickFirstN(page, 2);
      const zipped = await downloadVia(page, 'Individual PDFs (zip)');
      console.log(`  ${kind} Individual PDFs (zip): "${zipped.suggested}" (${zipped.size} bytes)`);
      expect(zipped.size, `${kind} zip should be a real file`).toBeGreaterThan(1000);
    } finally {
      await admin.context.close().catch(() => {});
    }
  });
}
