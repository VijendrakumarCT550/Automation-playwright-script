const { test } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { makeDumper } = require('../../drs/utils/drs-ui');
const { loginAsFlowUser } = require('../../utils/helpers');
const RFIListPage = require('../../pages/RFIListPage');
const NCListPage = require('../../pages/NCListPage');

// ===========================================================================
// INSPECTION — REQUEST DELETION (RFI / NC), Pulse. READ-ONLY: every non-GET API
// call after login is aborted and logged, so no record can be deleted even if a
// confirm is clicked by mistake (none is clicked on purpose: the dialog is only
// opened, recorded and cancelled). For docs/request-deletion-test-scenarios.md
// (app owner, 2026-11-05). As the .env Admin, desktop then mobile, records:
//   A. each RFI / NC tile list (pending with others, approved): every control in
//      the first row's Actions cell, and any Delete / trash control on the page;
//   B. the Delete dialog from the first row, if a row control exists (text,
//      buttons, fields such as a reason), then cancelled;
//   C. the first record opened: any Delete control on the record page;
//   D. mobile: the first card expanded, its buttons.
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/inspection/00_inspect_request_deletion.spec.js --project=chromium --workers=1
// ===========================================================================

const OUT = path.resolve(__dirname, '../../../inspect-output/request-deletion');
const TILES = ['pending-with-others', 'approved'];
const blocked = [];
const summary = { screens: [] };
const contexts = [];

const DELETE_SEL = 'button:visible:has(svg[class*="trash"]), [aria-label*="delete" i]:visible, [title*="delete" i]:visible';
const describeControls = (loc) => loc.evaluateAll((els) => els.map((e) => ({
  tag: e.tagName,
  name: (e.getAttribute('aria-label') || e.innerText || e.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 60),
  icon: e.querySelector('svg') ? (e.querySelector('svg').getAttribute('class') || '') : '',
  disabled: e.disabled || e.getAttribute('aria-disabled') === 'true',
})));

async function guardedLogin(browser, options = {}) {
  const context = await browser.newContext({ ...options });
  contexts.push(context);
  const page = await context.newPage();
  await loginAsFlowUser(page, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD, { navigateToMyTasks: false });
  await context.route('**/*', async (route) => {
    const req = route.request();
    const isApi = ['fetch', 'xhr'].includes(req.resourceType());
    if (isApi && req.method() !== 'GET' && !/\/(auth|login|logout)(\/|$|\?)/i.test(req.url())) {
      blocked.push(`${req.method()} ${req.url()} ${String(req.postData() || '').slice(0, 300)}`);
      return route.abort();
    }
    return route.continue();
  });
  return page;
}

async function openList(page, kind, tile) {
  await page.goto(`${process.env.BASE_URL}/my-tasks/${kind}/list/${tile}`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(5000);
}

test.afterAll(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'blocked-writes.txt'), blocked.join('\n') || '(none)');
  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
  for (const c of contexts) await c.close().catch(() => {});
});

test('request deletion: where the Delete control lives (read-only)', async ({ browser }) => {
  test.setTimeout(40 * 60 * 1000);
  const page = await guardedLogin(browser);
  const dump = makeDumper(page, OUT, summary);

  for (const kind of ['rfi', 'nc']) {
    const List = kind === 'nc' ? NCListPage : RFIListPage;
    for (const tile of TILES) {
      const tag = `${kind}-${tile}`;
      const s = (summary[tag] = {});
      await openList(page, kind, tile);
      const list = new List(page);
      s.hasGrid = await list.hasGrid().catch(() => false);
      // Round 1: NCListPage has no listRowCodes; read the mounted rows' codes directly.
      s.codes = s.hasGrid ? await page.locator('[role="row"]').evaluateAll((rows) => rows
        .map((r) => ((r.innerText || '').match(/\b(?:RFI|NC)-[A-Za-z0-9._/-]*\d\b/) || [])[0]).filter(Boolean).slice(0, 5)) : [];
      s.pageDeleteControls = await describeControls(page.locator(DELETE_SEL));
      s.pageText = (await page.locator('main').first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 600);
      await dump(`A-${tag}-list`);
      if (!s.codes.length) continue;

      // A2. Round 1: a "Select RFIs to delete" button sits above the grid (bulk
      // delete). Enter that mode, record it (checkboxes, count, buttons), leave.
      const bulk = page.getByRole('button', { name: /select .* to delete/i }).first();
      if (await bulk.isVisible().catch(() => false)) {
        await bulk.click();
        await page.waitForTimeout(2000);
        const box = page.locator('[role="row"]').filter({ hasText: s.codes[0] }).first().locator('input[type="checkbox"], [role="checkbox"], [data-part="control"]').first();
        if (await box.isVisible().catch(() => false)) { await box.click().catch(() => {}); await page.waitForTimeout(1000); }
        s.bulkMode = {
          text: (await page.locator('main').first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 800),
          controls: await describeControls(page.locator('main button:visible')),
          checkboxes: await page.locator('[role="row"] input[type="checkbox"], [role="row"] [role="checkbox"]').count(),
        };
        await dump(`A2-${tag}-bulk-select-mode`);
        const delSel = page.getByRole('button', { name: /^delete( selected)?\b/i }).first();
        if (await delSel.isVisible().catch(() => false)) {
          await delSel.click().catch(() => {});
          await page.waitForTimeout(2000);
          const d = page.locator('[role="dialog"]:visible, [role="alertdialog"]:visible').first();
          s.bulkMode.dialog = (await d.innerText().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 1000);
          await dump(`A2-${tag}-bulk-delete-dialog`);
          const c = d.getByRole('button', { name: /cancel/i }).first();
          if (await c.isVisible().catch(() => false)) await c.click(); else await page.keyboard.press('Escape');
        }
        await openList(page, kind, tile);
      }

      // A. The first row's cells, scrolled right until the Actions cell shows.
      await list.grid.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
      await page.waitForTimeout(1500);
      const row = page.locator('[role="row"]').filter({ hasText: s.codes[0] }).first();
      s.rowControls = await describeControls(row.locator('button, a, [role="button"]'));
      s.rowDeleteControls = await describeControls(row.locator(DELETE_SEL));
      await dump(`A-${tag}-actions-cell`);

      // B. The Delete dialog from the row (opened, recorded, cancelled).
      if (s.rowDeleteControls.length) {
        await row.locator(DELETE_SEL).first().click();
        await page.waitForTimeout(2000);
        const dialog = page.locator('[role="dialog"]:visible, [role="alertdialog"]:visible, [data-scope="dialog"][data-part="content"]:visible').first();
        s.dialog = {
          text: (await dialog.innerText().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 1500),
          controls: await describeControls(dialog.locator('button, input, textarea, [role="combobox"], [role="checkbox"]')),
        };
        await dump(`B-${tag}-delete-dialog`);
        const cancel = dialog.getByRole('button', { name: /cancel|no|close/i }).first();
        if (await cancel.isVisible().catch(() => false)) await cancel.click(); else await page.keyboard.press('Escape');
        await page.waitForTimeout(1000);
      }

      // C. The first record's page.
      if (await list.openRowByCode(s.codes[0]).then(() => true).catch(() => false)) {
        await page.waitForLoadState('networkidle').catch(() => {});
        await page.waitForTimeout(3000);
        s.recordUrl = page.url();
        s.recordDeleteControls = await describeControls(page.locator(DELETE_SEL).or(page.getByRole('button', { name: /delete/i })));
        s.recordControls = await describeControls(page.locator('main button:visible, main [role="button"]:visible'));
        await dump(`C-${tag}-record`);
      }
    }
  }

  // D. Mobile: first card of each list, expanded.
  const mobile = await guardedLogin(browser, { viewport: { width: 430, height: 932 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const mdump = makeDumper(mobile, path.join(OUT, 'mobile'), summary);
  for (const kind of ['rfi', 'nc']) {
    for (const tile of TILES) {
      const tag = `mobile-${kind}-${tile}`;
      const s = (summary[tag] = {});
      await openList(mobile, kind, tile);
      const header = mobile.getByText('Contractor Name', { exact: true }).first();
      s.hasCard = await header.isVisible().catch(() => false);
      if (s.hasCard) {
        await header.click().catch(() => {});
        await mobile.waitForTimeout(2000);
      }
      s.deleteControls = await describeControls(mobile.locator(DELETE_SEL).or(mobile.getByRole('button', { name: /delete/i })));
      s.buttons = (await describeControls(mobile.locator('main button:visible'))).slice(0, 40);
      await mdump(`D-${tag}`);
    }
  }
  console.log(`  blocked writes: ${blocked.length}`);
  console.log(JSON.stringify(Object.fromEntries(Object.entries(summary).filter(([k]) => k !== 'screens')
    .map(([k, v]) => [k, { codes: v.codes, row: v.rowDeleteControls, dialog: v.dialog && v.dialog.text, record: v.recordDeleteControls, mobile: v.deleteControls }])), null, 1));
});
