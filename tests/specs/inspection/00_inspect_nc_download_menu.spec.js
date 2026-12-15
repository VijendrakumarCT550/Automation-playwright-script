const { test } = require('@playwright/test');
const { adminFreshLogin } = require('../../utils/helpers');

// ===========================================================================
// INSPECTION — NC Approved list's bulk-download menu TEXT specifically
// (never actually confirmed live - only assumed to match RFI's "Merged PDF" /
// "Individual PDFs (zip)"). Does not actually trigger a download.
// Run: npx cross-env PULSE_ENV=dev playwright test tests/specs/inspection/00_inspect_nc_download_menu.spec.js --project=chromium --workers=1
// ===========================================================================

test('NC Approved: tick one, open the download menu, read its real text', async ({ browser }) => {
  test.setTimeout(10 * 60 * 1000);
  const admin = await adminFreshLogin(browser);
  try {
    const page = admin.page;
    await page.goto(`${process.env.BASE_URL}/my-tasks/nc/list/approved`);
    await page.waitForLoadState('networkidle').catch(() => {});

    const grid = page.locator('[role="grid"]:not([data-scope="date-picker"])').first();
    const rows = grid.locator('.rdg-row[role="row"]');
    await rows.nth(0).locator('[data-scope="checkbox"][data-part="control"]').first().click();
    await page.waitForTimeout(300);
    await rows.nth(1).locator('[data-scope="checkbox"][data-part="control"]').first().click();
    await page.waitForTimeout(500);
    console.log(`  selected text now: "${(await page.getByText(/selected/i).first().innerText()).trim()}"`);

    const btn = page.locator('xpath=//button[.//svg[contains(@class,"lucide-download")]][not(ancestor::*[@role="grid"])]').first();
    const btnCount = await btn.count();
    console.log(`  toolbar download button (excl. grid) count: ${btnCount}`);
    const allDownloadBtns = page.locator('button:has(svg.lucide-download)');
    console.log(`  ALL svg.lucide-download buttons on page: ${await allDownloadBtns.count()}`);
    for (let i = 0; i < await allDownloadBtns.count(); i += 1) {
      const b = allDownloadBtns.nth(i);
      console.log(`    [${i}] text="${(await b.innerText().catch(() => '')).trim()}" aria-label="${await b.getAttribute('aria-label').catch(() => '')}"`);
    }

    const target = btnCount ? btn : allDownloadBtns.first();
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 15000 }).catch((e) => { console.log(`  no download event: ${e.message}`); return null; }),
      target.click(),
    ]);
    await page.waitForTimeout(800);
    const menuItems = page.locator('[role="menuitem"]:visible');
    const n = await menuItems.count();
    console.log(`  visible menuitem count: ${n}`);
    for (let i = 0; i < n; i += 1) console.log(`    menuitem[${i}]: "${(await menuItems.nth(i).innerText()).trim()}"`);
    if (download) {
      const p = require('path').join('inspect-output/bulk-download', download.suggestedFilename());
      await download.saveAs(p);
      console.log(`  DOWNLOADED: "${download.suggestedFilename()}" (${require('fs').statSync(p).size} bytes)`);
    }

    await page.screenshot({ path: 'inspect-output/bulk-download/nc-download-menu-check.png', fullPage: true });
  } finally {
    await admin.context.close().catch(() => {});
  }
});
