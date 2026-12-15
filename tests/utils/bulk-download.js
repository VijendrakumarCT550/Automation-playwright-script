// BULK DOWNLOAD (RFI / NC Approved lists) - for specs 84+.
// docs/ - new feature, app owner 2026-11-24: a checkbox at the start of the
// Approved list (desktop grid) and on the mobile card lets several Approved
// records be selected (max 50 at a time) and downloaded. Offered to EVERY
// role; delete (specs 76-82, request-delete.js) stays Admin / Super Admin
// only. The SAME checkbox column shifts the ID column to aria-colindex 2 in
// multi-select mode - already handled by request-delete.js's selectableRow
// (matches by visible text, not colindex), reused here rather than duplicated.
//
// Measured live on pulse-dev 2026-11-24 (inspection specs under
// tests/specs/inspection/00_inspect_bulk_download_*/00_inspect_nc_download_menu):
//   * Desktop: ticking a row shows "Selected N" (RFI) / updates "Download
//     selected (N)" (NC) above the grid, next to a small icon-only button
//     (svg.lucide-download) and, for Admin only, a red trash (Delete) icon.
//   * RFI's download control opens an ARK UI MENU with two items, "Merged
//     PDF" (one consolidated PDF) and "Individual PDFs (zip)" (one PDF per
//     record, zipped) - same quirk as this app's comboboxes: the open menu's
//     items are visually rendered but Playwright's own role-based visibility
//     check reports them hidden, so they are matched by CSS
//     ([role="menuitem"]:visible), never getByRole/getByText. Filenames:
//     "Approved_Checklists_<activity-or-Mixed>_<timestamp>.pdf" / "...zip".
//   * NC's download control has NO menu and NO format choice - clicking it
//     downloads directly, one consolidated PDF every time ("NCs_<date>.pdf").
//     Confirmed real (tens of KB) AND confirmed EXPECTED by the app owner
//     (2026-11-24) - not a gap versus RFI's two formats, NC is simply
//     designed this way. See downloadSelected's `menuShown` return value.
const { expect } = require('@playwright/test');
const { selectableRow } = require('./request-delete');
const { listPage, clickAndSave } = require('./multi-role-dashboard');

// The Approved list can hold thousands of rows with no recency sort (see
// tickRows' comment) - generous enough to reach a row anywhere in a list this
// size at ~12 rows/pass, without being effectively unbounded.
const APPROVED_LIST_SCROLL_PASSES = 200;

const SELECTED_COUNT = /(?:selected|download selected)[^\d]*(\d+)|(\d+)[^\d]*selected/i;

// Reads the current "N selected" count shown above the grid, however this
// kind's copy phrases it (RFI: "Selected N"; NC: "Download selected (N)").
async function readSelectedCount(page) {
  const text = (await page.getByText(/selected/i).first().innerText().catch(() => '')) || '';
  const m = text.match(SELECTED_COUNT);
  const n = m ? Number(m[1] || m[2]) : NaN;
  if (Number.isNaN(n)) throw new Error(`could not read a selection count out of "${text}"`);
  return n;
}

// Ticks each of `codes`' rows on the Approved grid (desktop), verifying the
// selection counter increments every time - never trusting the click alone.
//
// Uses request-delete.js's selectableRow with a LARGE scroll-pass budget
// (not listPage's own scrollToRowByCode, which jumps straight to
// scrollTop=scrollHeight each pass - fine for finding a row near the bottom,
// but it skips straight PAST a row in the middle without ever rendering it,
// since react-data-grid only keeps a window around the current scroll
// position mounted). The Approved list is NOT sorted newest-first the way
// "Pending with me" is (confirmed live 2026-11-24 - a just-approved NC sat
// well past the first several hundred rows of a 1500+-row list), so this
// also needs a much bigger pass budget than the delete specs' default.
async function tickRows(page, kind, codes) {
  const list = listPage(page, kind);
  for (const [i, code] of codes.entries()) {
    const row = await selectableRow(page, list, code, { maxPasses: APPROVED_LIST_SCROLL_PASSES });
    await row.locator('[data-scope="checkbox"][data-part="control"]').first().click();
    await expect.poll(() => readSelectedCount(page), { timeout: 10000, message: `selection count after ticking ${code} (want ${i + 1})` })
      .toBe(i + 1);
  }
}

// Clicks the bulk-download control and gets the real downloaded file, saved
// under `dir`. Returns { name, bytes, head, menuShown } (multi-role-
// dashboard.clickAndSave's shape, plus whether a format menu appeared).
//
// RFI and NC do NOT behave the same here (confirmed live 2026-11-24, after
// NC's "Merged PDF" wait kept timing out with no app error at all):
//   * RFI: the control opens an ARK UI MENU with two items, "Merged PDF" and
//     "Individual PDFs (zip)" - same quirk as this app's comboboxes, the
//     open menu's items are visually rendered but Playwright's own role-based
//     visibility check reports them hidden, so they are matched by CSS
//     ([role="menuitem"]:visible), never getByRole/getByText.
//   * NC: the control downloads DIRECTLY on click, no menu, no format choice -
//     one PDF ("NCs_<date>.pdf") every time, confirmed real
//     (tests/specs/inspection/00_inspect_nc_download_menu.spec.js). Passing a
//     `format` here is then just which RFI option to pick; NC ignores it.
async function downloadSelected(page, format, dir, tag) {
  // The bulk-download control sits OUTSIDE [role="grid"], beside the
  // "Selected"/"Download selected" counter - excluding any per-row download
  // icon inside the grid itself is the more specific match. Falls back to the
  // plain "first download icon anywhere" if that specific match finds nothing
  // (seen live: the exact DOM nesting differs slightly between RFI's and NC's
  // list, so neither selector alone is safe to assume for both).
  let toolbarDownloadBtn = page.locator('xpath=//button[.//svg[contains(@class,"lucide-download")]][not(ancestor::*[@role="grid"])]').first();
  if (!(await toolbarDownloadBtn.count())) {
    toolbarDownloadBtn = page.locator('button:has(svg.lucide-download)').first();
  }

  const directDownload = page.waitForEvent('download', { timeout: 6000 }).catch(() => null);
  await toolbarDownloadBtn.click();
  const option = page.locator('[role="menuitem"]:visible').filter({ hasText: format }).first();
  const menuShown = await option.waitFor({ state: 'visible', timeout: 6000 }).then(() => true).catch(() => false);

  if (menuShown) {
    const result = await clickAndSave(page, option, dir, tag);
    return { ...result, menuShown: true };
  }
  // No menu - the click above may already have triggered the download directly.
  const download = (await directDownload) || await page.waitForEvent('download', { timeout: 15000 });
  const fs = require('fs');
  const path = require('path');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${tag}-${download.suggestedFilename()}`);
  await download.saveAs(file);
  const buf = fs.readFileSync(file);
  return { name: download.suggestedFilename(), bytes: buf.length, head: buf.subarray(0, 5).toString('latin1'), menuShown: false };
}

module.exports = { readSelectedCount, tickRows, downloadSelected };
