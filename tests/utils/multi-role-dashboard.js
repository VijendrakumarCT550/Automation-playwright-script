// DASHBOARD / MY TASKS CHECKS for the multi-role user - the Pulse side of spec 75.
// Measured live on pulse-qa 2026-11-05 (inspection/00_inspect_dashboard_notifications_downloads
// + the app owner's screenshots):
//   * the header bell is a button holding svg.lucide-bell (its name is the unread
//     count); it opens a full-height "Notifications" dialog: "Mark all as read",
//     then one item per notification (bold title, text, age, an open-link icon);
//   * My Tasks has an RFI and an NC tab, each a row of tile LINKS to
//     /my-tasks/<kind>/list/<tile>; a list says "Total RFIs: N" / "Total NCs: N";
//   * DESKTOP list = react-data-grid (columns virtualized: the Actions column,
//     eye = view + download icon, is off-screen until the grid is scrolled right);
//   * MOBILE list = cards: code link, version badge, status pill, the fields,
//     "Created at / Last updated on", the C.I. > E.E. > Q.I. chips and two
//     buttons - "Download PDF" (RFI) / "Download" (NC) and "View".
const fs = require('fs');
const path = require('path');
const { expect } = require('@playwright/test');
const DashboardPage = require('../pages/DashboardPage');
const RFIListPage = require('../pages/RFIListPage');
const NCListPage = require('../pages/NCListPage');
const { environmentKey } = require('../config/environments');

const SEEDED = path.resolve(__dirname, '../fixtures/drs/multi-role-seeded-records.json');
const HIERARCHY_ROLES = ['Admin', 'Cluster Admin', 'Site Admin', 'Plot Admin', 'Project Manager', 'Execution Lead', 'Quality Lead'];
const FLOW = { 'Contractor Incharge': 'ci', 'Execution Engineer': 'ee', 'Quality Inspector': 'qi' };
const TOTAL = { rfi: /Total RFIs:\s*([\d,]+)/i, nc: /Total NCs:\s*([\d,]+)/i };

function loadSeeded() {
  const all = fs.existsSync(SEEDED) ? JSON.parse(fs.readFileSync(SEEDED, 'utf8')) : {};
  const entry = all[environmentKey()];
  if (!entry || !entry.records || !entry.records.length) {
    throw new Error(`no seeded records recorded for "${environmentKey()}" - run spec 74 first (it writes ${path.basename(SEEDED)})`);
  }
  return entry;
}

// The seeded records this person, in this role, must see (and, for a flow role,
// the ones they must NOT): hierarchy roles see all, CI / EE / QI only their own.
// A Contractor Manager sees every record of their own vendor in their mapped
// regions / packages, whatever the SO (app owner, 2026-11-05) - `plan` is the
// fixture's users block, where each vendor user names its vendor.
function visibility(records, prefix, role, plan = {}) {
  if (HIERARCHY_ROLES.includes(role)) return { sees: records, hidden: [] };
  if (role === 'Contractor Manager') {
    const mine = (r) => (plan[r.ci] || {}).vendor === (plan[prefix] || {}).vendor;
    return { sees: records.filter(mine), hidden: records.filter((r) => !mine(r)) };
  }
  const field = FLOW[role];
  if (!field) return { sees: [], hidden: [], unasserted: true }; // e.g. Contractor Manager: not specified
  return {
    sees: records.filter((r) => r[field] === prefix),
    hidden: records.filter((r) => r[field] !== prefix),
  };
}

const listPage = (page, kind) => (kind === 'nc' ? new NCListPage(page) : new RFIListPage(page));

// ---- Dashboard home -----------------------------------------------------------

async function checkDashboardHome(page, { expectData }) {
  await new DashboardPage(page).goToDashboard();
  await expect(page.getByText('RFI Distribution'), 'RFI Distribution card').toBeVisible({ timeout: 60000 });
  await expect(page.getByText('NC Distribution'), 'NC Distribution card').toBeVisible({ timeout: 30000 });
  await expect(page.getByText('TAT Summary'), 'TAT Summary card').toBeVisible({ timeout: 30000 });
  await expect(page.locator('button:has-text("Detail Records")').first(), 'Detail Records tab').toBeVisible({ timeout: 60000 });
  await expect(page.locator('button:has-text("Summary View")').first(), 'Summary View tab').toBeVisible({ timeout: 30000 });
  // Was a single page.locator('text=TOTAL').evaluateAll() read with no settle/
  // poll wait at all — a pre-paint race (the card can briefly show no readable
  // total, or "TOTAL 0", before its real figure paints), the same one
  // DashboardPage.getDistributionTotal() already documents and guards against
  // with a settle-then-reread poll. This one-shot read used to get away with
  // it when the aggregate totals were small/fast to paint; confirmed live
  // 2026-12-14 that it now fails intermittently (NaN) once Admin's own totals
  // grew into the tens of thousands (58,819+ RFIs) and take longer to render.
  // Reuse the already-proven, polling reader instead of a second ad hoc one.
  const dashboard = new DashboardPage(page);
  const rfiTotal = await dashboard.getDistributionTotal('RFI Distribution', { wantNonZero: expectData });
  const ncTotal = await dashboard.getDistributionTotal('NC Distribution', { wantNonZero: expectData });
  // getDistributionTotal() returns a real number or null (never NaN) — assert
  // not-null, which is what actually proves a readable total (toBeNaN() would
  // pass vacuously for null, since null is not NaN).
  expect(rfiTotal, 'RFI Distribution total is a number').not.toBeNull();
  expect(ncTotal, 'NC Distribution total is a number').not.toBeNull();
  if (expectData) {
    expect(rfiTotal, 'RFI Distribution total').toBeGreaterThan(0);
    expect(ncTotal, 'NC Distribution total').toBeGreaterThan(0);
    await expect(page.getByRole('columnheader', { name: /RFI ID/i }).first(), 'Detail Records grid').toBeVisible({ timeout: 30000 });
  }
}

// ---- Notifications --------------------------------------------------------------

const bell = (page) => page.locator('button:has(svg.lucide-bell)').first();

async function checkNotifications(page) {
  await expect(bell(page), 'notification bell').toBeVisible({ timeout: 30000 });
  await bell(page).click();
  const dialog = page.locator('[role="dialog"]:visible').filter({ hasText: 'Notifications' }).last();
  await expect(dialog, 'notification panel').toBeVisible({ timeout: 15000 });
  await expect(dialog.getByText('Mark all as read'), 'Mark all as read').toBeVisible();
  const text = (await dialog.innerText()).replace(/\s+/g, ' ');
  // Escape closed it when the roles ran one at a time; with three windows open
  // at once it did not within 10 s (spec 75, first parallel run), so the panel's
  // own X is the fallback.
  await page.keyboard.press('Escape').catch(() => {});
  if (!(await dialog.waitFor({ state: 'hidden', timeout: 4000 }).then(() => true).catch(() => false))) {
    await dialog.locator('[data-part="close-trigger"], button:has(svg.lucide-x)').first().click();
  }
  await expect(dialog, 'notification panel closes').toBeHidden({ timeout: 10000 });
  return text;
}

// ---- My Tasks tiles --------------------------------------------------------------

// Polls `read` until it returns the same value three times in a row (counts on
// My Tasks and "Total ...: N" paint as 0 / blank first - spec 75 dev run, where
// every tile and list read 0 before its data arrived).
async function settled(page, read, { timeout = 45000 } = {}) {
  const until = Date.now() + timeout;
  let last, same = 0;
  while (Date.now() < until) {
    const now = JSON.stringify(await read());
    same = now === last ? same + 1 : 1;
    last = now;
    if (same >= 3) break;
    await page.waitForTimeout(1000);
  }
  return JSON.parse(last);
}

async function listTotal(page, kind) {
  await expect(page.getByText(TOTAL[kind]).first(), 'list total').toBeVisible({ timeout: 60000 });
  return settled(page, async () => {
    const m = (await page.locator('body').innerText()).match(TOTAL[kind]);
    return m ? Number(m[1].replace(/,/g, '')) : null;
  });
}

// Opens every tile of the RFI and NC tabs; each must land on its list and show a
// total. A tile that shows one number (e.g. "Approved 3") must match the list's total.
async function checkTiles(page, kind) {
  await new DashboardPage(page).goToDashboard().catch(() => {});
  await page.goto(`${process.env.BASE_URL}/my-tasks`);
  await page.getByRole('tab', { name: kind.toUpperCase(), exact: true }).click();
  const panel = page.locator('[role="tabpanel"]:visible').first();
  await panel.locator('a[href*="/list/"]').first().waitFor({ state: 'visible', timeout: 30000 });
  const tiles = await settled(page, () => panel.locator('a[href*="/list/"]').evaluateAll((els) => els.map((a) => ({
    href: a.getAttribute('href'), text: a.innerText.replace(/\s+/g, ' ').trim(),
  }))));
  expect(tiles.length, `${kind.toUpperCase()} tiles`).toBeGreaterThan(0);
  const opened = [];
  for (const tile of tiles) {
    await page.goto(`${process.env.BASE_URL}/my-tasks`);
    await page.getByRole('tab', { name: kind.toUpperCase(), exact: true }).click();
    await page.locator(`[role="tabpanel"]:visible a[href="${tile.href}"]`).first().click();
    await page.waitForURL(`**${tile.href}`, { timeout: 30000 });
    const total = await listTotal(page, kind);
    expect(total, `${tile.text}: list total is a number`).not.toBeNull();
    const numbers = tile.text.match(/\d[\d,]*/g) || [];
    if (numbers.length === 1) expect(total, `"${tile.text}" tile vs its list total`).toBe(Number(numbers[0].replace(/,/g, '')));
    opened.push(`${tile.text} -> ${total}`);
  }
  return opened;
}

// Is `code` listed (presence, found by scrolling) in /my-tasks/<kind>/list/<tile>?
async function listed(page, kind, tile, code) {
  await page.goto(`${process.env.BASE_URL}/my-tasks/${kind}/list/${tile}`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await expect(page.getByText(TOTAL[kind]).first()).toBeVisible({ timeout: 60000 });
  const found = await listPage(page, kind).scrollToRowByCode(code);
  return (await found.count()) > 0;
}

// Every code of a (small) list, for the exact "must not see" checks of CI / EE / QI.
async function listCodes(page, kind, tile) {
  await page.goto(`${process.env.BASE_URL}/my-tasks/${kind}/list/${tile}`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await expect(page.getByText(TOTAL[kind]).first()).toBeVisible({ timeout: 60000 });
  const total = Number(((await page.locator('body').innerText()).match(TOTAL[kind]) || [])[1].replace(/,/g, ''));
  if (!total) return [];
  const ReassignPage = require('../pages/ReassignPage');
  const grid = new ReassignPage(page);
  await grid.waitForGrid();
  await grid.waitForGridToSettle().catch(() => {});
  return grid.collectAllRowIds();
}

// ---- Desktop row: every column, read by header ---------------------------------------

// The record's row, in view: from the top of the grid once its rows have painted
// (scrollToRowByCode alone can run past a row that has not rendered yet and the
// virtualized grid then unmounts it - spec 75 dev run, NC approved list).
async function rowInView(page, list, code) {
  await list.waitForGrid();
  await list.grid.locator('.rdg-row[role="row"]').first().waitFor({ state: 'attached', timeout: 30000 });
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await list.grid.evaluate((el) => { el.scrollTop = 0; el.scrollLeft = 0; });
    await page.waitForTimeout(500);
    const row = await list.scrollToRowByCode(code);
    if (await row.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false)) return row;
  }
  throw new Error(`${code} is not in view in the ${page.url()} grid`);
}

// Scrolls the grid across and reads the record's row as { header: text }, plus
// whether the Actions cell holds a view and a download button.
async function readRow(page, kind, code) {
  const list = listPage(page, kind);
  const row = await rowInView(page, list, code);
  const cells = new Map();
  const headers = new Map();
  await list.grid.evaluate((el) => { el.scrollLeft = 0; });
  for (let i = 0; i < 14; i += 1) {
    await page.waitForTimeout(250);
    for (const h of await page.locator('[role="columnheader"]').evaluateAll((els) => els.map((e) => ({ i: e.getAttribute('aria-colindex'), t: e.innerText.replace(/\s+/g, ' ').trim() })))) {
      if (h.i) headers.set(h.i, h.t);
    }
    for (const c of await listRowLocator(list, kind, code).locator('[role="gridcell"]').evaluateAll((els) => els.map((e) => ({
      i: e.getAttribute('aria-colindex'), t: e.innerText.replace(/\s+/g, ' ').trim(),
      view: !!e.querySelector('svg.lucide-eye'), download: !!e.querySelector('svg[class*="download"]'),
    })))) {
      if (c.i) cells.set(c.i, { ...(cells.get(c.i) || {}), ...c });
    }
    const atEnd = await list.grid.evaluate((el) => { const b = el.scrollLeft; el.scrollLeft = b + el.clientWidth * 0.7; return el.scrollLeft === b; });
    if (atEnd) break;
  }
  const data = {};
  let actions = { view: false, download: false };
  for (const [i, h] of headers) {
    const c = cells.get(i) || {};
    if (/^actions$/i.test(h)) actions = { view: !!c.view, download: !!c.download };
    else if (h) data[h.replace(/\s*[↕⇅]+\s*$/, '')] = c.t; // skip the unlabeled select-checkbox column
  }
  return { data, actions };
}

const listRowLocator = (list, kind, code) => list.getRowByCode(code);

// Clicks the row's download icon and returns the saved file { name, bytes, head }.
async function downloadFromRow(page, kind, code, dir) {
  const list = listPage(page, kind);
  await rowInView(page, list, code);
  await list.grid.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
  await page.waitForTimeout(600);
  return clickAndSave(page, listRowLocator(list, kind, code).locator('button:has(svg[class*="download"])').first(), dir, `${kind}-${code}-desktop`);
}

async function clickAndSave(page, button, dir, tag) {
  await expect(button, 'download control').toBeVisible({ timeout: 15000 });
  const [d] = await Promise.all([page.waitForEvent('download', { timeout: 90000 }), button.click()]);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${tag}-${d.suggestedFilename()}`);
  await d.saveAs(file);
  const buf = fs.readFileSync(file);
  return { name: d.suggestedFilename(), bytes: buf.length, head: buf.subarray(0, 5).toString('latin1') };
}

// ---- Mobile card ----------------------------------------------------------------------

// A mobile card is a collapsible: the header (code, version, status, Work
// Location / Work Area / Package / Contractor) is always shown; Activity,
// Sub-Activity, Created / Updated, the C.I. > E.E. > Q.I. chips and the Download /
// View buttons sit in its collapsed-by-default content (measured 2026-11-05).
function cardFor(page, kind, code) {
  const list = listPage(page, kind);
  return list.cardByCode(code).locator('xpath=ancestor::div[.//*[@data-scope="collapsible" and @data-part="content"]][1]');
}

// Opens the card (tapping its header text) unless its content is already shown.
async function expandCard(card, downloadName) {
  const button = card.getByRole('button', { name: downloadName });
  if (await button.isVisible().catch(() => false)) return;
  await card.getByText('Contractor Name', { exact: true }).click();
  await expect(button, 'card expands to show its details').toBeVisible({ timeout: 10000 });
}

module.exports = {
  HIERARCHY_ROLES, FLOW, TOTAL, loadSeeded, visibility, listPage,
  checkDashboardHome, checkNotifications, checkTiles, listed, listCodes,
  readRow, downloadFromRow, clickAndSave, cardFor, expandCard, rowInView,
};
