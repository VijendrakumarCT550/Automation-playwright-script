// REQUEST DELETION (RFI / NC) - the Admin's Delete controls and the checks
// around them, for specs 76-78. docs/request-deletion-test-scenarios.md.
//
// Measured live on pulse-qa 2026-11-05 (inspection/00_inspect_request_deletion +
// the app owner's screenshots), as the .env Admin:
//   * desktop row: a `Delete` trash button in the Actions cell (after the eye and
//     the replace / download icon), off-screen until the grid is scrolled right;
//   * desktop multi-select: a trash button above the grid, `Select RFIs to delete`
//     / `Select NCs to delete`; it adds a `Select` checkbox per row and `Select
//     all`, shows "N of 50 selected", `Delete N selected` and `Cancel`;
//   * mobile: a `Delete` button on the expanded card, between Download and View;
//   * dialogs: "Delete <code>? Every version of it is deleted too. This cannot be
//     undone from the app." / "Delete N selected RFIs? Every version of each one
//     is deleted too. ...", each with `Delete` and `Cancel`.
// The UI deletes; the backend archives (app owner). A spec deletes ONLY the
// records it raised itself in the same run (app owner, 2026-11-05).
const { expect } = require('@playwright/test');
const { loginAsFlowUser, loginFreshRoleSession } = require('./helpers');
const { TOTAL, listPage, listCodes, cardFor, expandCard, rowInView } = require('./multi-role-dashboard');
const { BasePage } = require('../pages/BasePage');

const MOBILE = { viewport: { width: 430, height: 932 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const PLURAL = { rfi: 'RFIs', nc: 'NCs' };

// ---- Sessions -------------------------------------------------------------------

// The .env Admin (ADMIN_EMAIL / ADMIN_PASSWORD), in its own context; desktop by
// default, `MOBILE` for the card layout.
async function adminSession(browser, contextOptions = {}) {
  const context = await browser.newContext({
    permissions: ['geolocation', 'camera'],
    geolocation: { latitude: 23.0225, longitude: 72.5714 },
    ...contextOptions,
  });
  try {
    const page = await context.newPage();
    await loginAsFlowUser(page, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD, { navigateToMyTasks: false });
    return { context, page };
  } catch (err) {
    await context.close().catch(() => {});
    throw err;
  }
}

// Every session a spec asks for, logged in side by side (each login is the
// 5-6 min PWA load). `wanted`: { name: 'admin' | 'adminMobile' | 'CI' | 'EE' | 'QI' }.
// Returns { name: page } and a closeAll().
async function openSessions(browser, wanted) {
  const open = {};
  const entries = await Promise.all(Object.entries(wanted).map(async ([name, who]) => {
    let s;
    if (who === 'admin') s = await adminSession(browser);
    else if (who === 'adminMobile') s = await adminSession(browser, MOBILE);
    else if (who.endsWith('Mobile')) s = await loginFreshRoleSession(browser, who.replace(/Mobile$/, ''), MOBILE);
    else s = await loginFreshRoleSession(browser, who);
    open[name] = s.context;
    return [name, s.page];
  }));
  return {
    pages: Object.fromEntries(entries),
    closeAll: async () => { for (const c of Object.values(open)) await c.close().catch(() => {}); },
  };
}

// ---- Lists ----------------------------------------------------------------------

// /my-tasks/<kind>/list/<tile>, loaded: the "Total RFIs / NCs" line shown, or -
// an empty MOBILE list has no total line (spec 76 run 3) - "No RFIs / NCs found".
async function openList(page, kind, tile) {
  await page.goto(`${process.env.BASE_URL}/my-tasks/${kind}/list/${tile}`);
  await page.waitForLoadState('networkidle').catch(() => {});
  const loaded = page.getByText(TOTAL[kind]).or(page.getByText(`No ${PLURAL[kind]} found`)).first();
  await expect(loaded, `${kind.toUpperCase()} ${tile} list`).toBeVisible({ timeout: 60000 });
}

// Which of `codes` this user's `tiles` list (every row read: their lists are
// small). Returns { tile: [codes found] }.
async function whereListed(page, kind, tiles, codes) {
  const out = {};
  for (const tile of tiles) {
    const all = await listCodes(page, kind, tile);
    out[tile] = codes.filter((c) => all.includes(c));
  }
  return out;
}

// The codes of the rows at the top of a (large) list - the Admin's lists hold
// thousands, newest first (by Updated AT), so a just-touched record is here.
async function topCodes(page, kind, tile) {
  await openList(page, kind, tile);
  const list = listPage(page, kind);
  if (!(await list.hasGrid().catch(() => false))) return [];
  await list.grid.evaluate((el) => { el.scrollTop = 0; });
  await page.waitForTimeout(1500);
  return page.locator('[role="row"]').evaluateAll((rows) => rows
    .map((r) => ((r.innerText || '').match(/\b(?:RFI|NC)-[A-Za-z0-9._/-]*\d\b/) || [])[0]).filter(Boolean));
}

// The row's text as the grid shows it at scrollLeft 0 (ID, version, Status ...).
async function rowText(page, kind, tile, code) {
  await openList(page, kind, tile);
  const row = await rowInView(page, listPage(page, kind), code);
  return (await row.innerText()).replace(/\s+/g, ' ').trim();
}

// ---- Delete controls --------------------------------------------------------------

const confirmDialog = (page, text) => page.locator('[role="dialog"], [role="alertdialog"]').filter({ hasText: text }).first();

// Confirms the open Delete dialog: its text, then Delete, proven by the delete
// call succeeding and the dialog closing.
async function confirmDelete(page, text, { responseTimeout = 60000 } = {}) {
  const dialog = confirmDialog(page, text);
  await expect(dialog, `delete dialog "${text}"`).toBeVisible({ timeout: 15000 });
  await expect(dialog).toContainText(/cannot be undone from the app/i);
  const call = page.waitForResponse((r) => /\/api\//.test(r.url()) && !['GET', 'OPTIONS'].includes(r.request().method()), { timeout: responseTimeout });
  // force: true — reported live, 2026-12-02 (user watching the browser directly): a plain
  // click on this dialog's Delete button was not registering. Same gradient-button-overlay
  // class of issue already seen on the Apply button elsewhere in these fixes — the visible
  // click lands but something above the real target intercepts it.
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click({ force: true });
  const res = await call;
  expect(res.status(), `delete call ${res.request().method()} ${res.url()}`).toBeLessThan(400);
  await expect(dialog, 'the delete dialog closes').toBeHidden({ timeout: Math.max(30000, responseTimeout / 2) });

  // Wait for the app's own "deleted successfully" confirmation toast before telling the
  // caller this is done (app owner, 2026-12-02, watching live) — the API call succeeding and
  // the dialog closing both happen before the app has actually finished applying the delete
  // server-side for a LARGE batch (thousands of rows); re-checking "remaining" too soon can
  // still read the pre-delete count, which is what made the loop look like it was repeating
  // itself. Not fatal if no toast ever appears (some flows may not raise one) — still proceed,
  // just without the extra confidence.
  await page.locator('[data-scope="toast"], [role="alert"], [role="status"]')
    .filter({ hasText: /success|deleted/i })
    .first()
    .waitFor({ state: 'visible', timeout: 15000 })
    .catch(() => {});
}

// Desktop: the row's trash icon in the Actions column.
//
// The horizontal scroll-then-check used to be a single scrollLeft + a fixed
// 800ms settle. Confirmed live (2026-12-14, Admin's "Pending with others" at
// 1381 total RFIs): the Delete button lookup timed out with the row visible
// but the grid still scrolled to the LEFT in the failure screenshot, despite
// this same scrollLeft call having already run — a single evaluate() + fixed
// wait raced a redraw that a much smaller grid never used to trigger. Retries
// the scroll itself (not just the wait) a few times, re-reading scrollWidth
// each pass, since a virtualized grid can still be resizing columns right
// after rowInView's own vertical scroll settles.
async function deleteFromRow(page, kind, tile, code) {
  await openList(page, kind, tile);
  const list = listPage(page, kind);
  await rowInView(page, list, code);
  const button = list.getRowByCode(code).getByRole('button', { name: 'Delete', exact: true });
  let visible = false;
  for (let attempt = 1; attempt <= 3 && !visible; attempt += 1) {
    await list.grid.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
    await page.waitForTimeout(800);
    visible = await button.isVisible({ timeout: 5000 }).catch(() => false);
  }
  await expect(button, `${code}: Delete in the Actions column`).toBeVisible({ timeout: 15000 });
  await button.click();
  await confirmDelete(page, `Delete ${code}?`);
}

// A row in multi-select mode. The checkbox column becomes column 1 there, so the
// list pages' getRowByCode (code in aria-colindex 1) matches nothing (spec 77
// run 1); match the code in any cell, stepping down from the top of the grid.
//
// `maxPasses` (2026-11-24, default unchanged): at ~0.8*clientHeight per step
// this covers roughly 40 * (clientHeight / row height) rows - about 480 at a
// ~600px viewport - which is enough for the handful of records the delete
// specs raise themselves, but not for a list of thousands sorted with no
// regard for recency (confirmed live: bulk-download's Approved list, spec 84 -
// NOT sorted newest-first the way "Pending with me" is, so a just-approved
// record can sit well past the first several hundred rows). A caller with a
// larger list raises this rather than this function guessing a worst case for
// every caller.
async function selectableRow(page, list, code, { maxPasses = 40 } = {}) {
  const row = list.grid.locator('.rdg-row[role="row"]').filter({ hasText: code }).first();
  await list.grid.evaluate((el) => { el.scrollTop = 0; el.scrollLeft = 0; });
  for (let i = 0; i < maxPasses; i += 1) {
    if (await row.isVisible().catch(() => false)) return row;
    const atEnd = await list.grid.evaluate((el) => { const b = el.scrollTop; el.scrollTop = b + el.clientHeight * 0.8; return el.scrollTop === b; });
    await page.waitForTimeout(400);
    if (atEnd && !(await row.isVisible().catch(() => false))) break;
  }
  await expect(row, `${code}: its row in multi-select mode`).toBeVisible({ timeout: 5000 });
  return row;
}

// Desktop: the trash above the grid -> tick each record -> "Delete N selected".
async function deleteSelected(page, kind, tile, codes) {
  await openList(page, kind, tile);
  await page.getByRole('button', { name: `Select ${PLURAL[kind]} to delete` }).click();
  const list = listPage(page, kind);
  await expect(page.getByRole('checkbox', { name: 'Select all' }), 'multi-select mode: the Select all checkbox').toBeVisible({ timeout: 15000 });
  for (const [i, code] of codes.entries()) {
    const row = await selectableRow(page, list, code);
    // An Ark UI checkbox: the visible control covers the hidden <input> and takes
    // the click (spec 77 run 2: clicking the input timed out on "intercepts").
    await row.locator('[data-scope="checkbox"][data-part="control"]').first().click();
    await expect(page.getByText(`${i + 1} of 50 selected`), 'the selection count follows each tick').toBeVisible({ timeout: 10000 });
  }
  await page.getByRole('button', { name: `Delete ${codes.length} selected`, exact: true }).click();
  await confirmDelete(page, `Delete ${codes.length} selected ${PLURAL[kind]}?`);
}

// ---- Bulk delete by ANY combination of Filter-dialog fields (ground hygiene,
// EXPLICITLY confirmed) ------------------------------------------------------
//
// The standing rule is "delete only what this run created" (app owner,
// 2026-11-05) — this is a NAMED EXCEPTION the app owner gave directly
// (2026-11-25), first for ONE Work Location: Wind's WTG-Mandvi carries ~2900
// historical RFIs (approved + pending), each of which PERMANENTLY consumes
// its (checkpoint, Work Section) pair — wind has exactly one Work Section per
// Work Area, so a heavily-used area like MNP29 can run out entirely for a
// given checkpoint. Clearing the backlog once is cheaper than hunting for an
// unconsumed combination forever. NEVER call this without the app owner
// naming the ground explicitly — it deletes records this suite did not
// create.
//
// GENERALIZED 2026-11-26 to every field the Filter dialog offers, in the SAME
// RFI_DATA-style plain object a caller already uses for RFI creation
// (02_rfi_ci.spec.js etc) — one key per field, camelCase, null/absent for
// "don't filter on this", a bare string for a single value, or an ARRAY for a
// field where more than one value should match (BasePage.selectMultiAware
// handles either a genuinely multi-select field or a single-select one the
// same way, picking each preferred value it can find).
//
// Several fields CASCADE — the dialog disables a field until its prerequisite
// is chosen ("Select Work Location first" on Work Area, "Select Activity
// first" on Sub-Activity) — so filters are applied in the SAME top-to-bottom
// order the dialog lists them (FILTER_FIELD_ORDER); a value whose
// prerequisite was left unset simply finds nothing to select (the trigger
// stays on its "Select X first" placeholder), which surfaces as that one
// field's filter not actually narrowing anything, not a thrown error.
//
// Only workLocation has been proven live (the original single-field version
// of this function); every other field follows the identical label +
// following-sibling `[data-part="control"]` shape the dialog uses throughout,
// but has not been individually confirmed — a first real run against a new
// field is the place that would surface a mismatch.
const FILTER_FIELD_LABELS = {
  cluster: 'Cluster',
  site: 'Site',
  projectType: 'Project Type',
  workLocation: 'Work Location',
  workArea: 'Work Area',
  package: 'Package',
  subPackage: 'Sub-Package',
  activity: 'Activity',
  subActivity: 'Sub-Activity',
  workSection: 'Work Section',
};
const FILTER_FIELD_ORDER = Object.keys(FILTER_FIELD_LABELS); // cascade order, top to bottom

// EXACT label match, not substring: "Package"/"Sub-Package" and "Activity"/
// "Sub-Activity" are substrings of each other, so a careless hasText match on
// the shorter name could hit the longer field's label instead.
function filterLabel(dialog, label) {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return dialog.locator('label').filter({ hasText: new RegExp(`^\\s*${escaped}\\s*$`) }).first();
}

function hasFilterValue(v) {
  return v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0);
}

// The Filter dialog does NOT persist across a tab switch or a fresh
// navigation (confirmed live: switching from "Pending with others" to
// "Approved" reset the count to the whole deployment's total) — re-apply it
// every time a list is opened.
//
// `filterData`: { cluster, site, projectType, workLocation, workArea,
// package, subPackage, activity, subActivity, workSection } — each null (or
// absent) to skip, a string for one value, or an array for several.
async function applyFilter(page, filterData) {
  await page.locator('svg.lucide-funnel, svg.lucide-filter').first().click();
  const dialog = page.locator('[role="dialog"]').filter({ hasText: 'Filter' }).first();
  await dialog.waitFor({ state: 'visible', timeout: 10000 });
  const base = new BasePage(page);
  for (const key of FILTER_FIELD_ORDER) {
    const value = filterData[key];
    if (!hasFilterValue(value)) continue;
    const trigger = filterLabel(dialog, FILTER_FIELD_LABELS[key]).locator('xpath=following-sibling::div[@data-part="control"][1]');
    if (Array.isArray(value)) {
      await base.selectMultiAware(trigger, { preferred: value, count: value.length });
    } else {
      await base.selectDropdownOption(trigger, value);
    }
  }
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(1000);
}

// Back-compat single-field wrapper — still used wherever only a Work Location
// scope is needed.
async function applyWorkLocationFilter(page, workLocation) {
  return applyFilter(page, { workLocation });
}

function describeFilter(filterData) {
  const parts = FILTER_FIELD_ORDER
    .filter((k) => hasFilterValue(filterData[k]))
    .map((k) => `${k}=${Array.isArray(filterData[k]) ? `[${filterData[k].join(', ')}]` : filterData[k]}`);
  return parts.join(', ') || '(no filter)';
}

// Deletes EVERY record of `kind` matching `filterData` on `tile`, 50 at a
// time (the UI's own selection cap), looping until the filtered list is
// empty or `maxBatches` is reached. Returns the total deleted.
async function deleteAllByFilter(page, kind, tile, filterData, { maxBatches = 100, note = () => {} } = {}) {
  const label = describeFilter(filterData);
  let total = 0;
  for (let batch = 0; batch < maxBatches; batch += 1) {
    await openList(page, kind, tile);
    await applyFilter(page, filterData);
    const totalText = await page.getByText(/Total (RFIs|NCs):/).innerText().catch(() => '');
    const remaining = parseInt((totalText.match(/\d+/) || [0])[0], 10);
    note(`${tile}: ${remaining} ${PLURAL[kind]} left matching ${label}`);
    if (!remaining) break;

    // RFI's list needs a "Select RFIs to delete" toggle clicked first to reveal per-row
    // checkboxes; NC's list (confirmed live, 2026-12-02) has NO such toggle at all — its grid
    // is ALREADY in select mode, with a "Select all loaded" checkbox column present from the
    // start and a disabled "Download selected (0)"/delete icon pair that enable once something
    // is checked. Try the toggle with a short timeout and carry on without it when it's not
    // there, rather than burning the full 30s on a control this report simply doesn't have.
    await page.getByRole('button', { name: `Select ${PLURAL[kind]} to delete` }).click({ timeout: 5000 }).catch(() => {});
    // THREE confirmed-live variants of the "select all" checkbox's name, 2026-12-02:
    // RFI/pending = "Select all" (behind the toggle above); NC/pending = "Select all loaded"
    // (no toggle, always-on select mode); RFI/approved = "Select all matching" (also no
    // toggle, and — true to its name — selects every row matching the filter across every
    // page at once, not just the ones currently rendered).
    const selectAll = page.getByRole('checkbox', { name: /^Select all( loaded| matching)?$/ });
    await expect(selectAll, 'multi-select mode: the Select all checkbox').toBeVisible({ timeout: 15000 });
    // "Select all MATCHING" (RFI/approved) selects every row matching the filter across every
    // page in one go — a single confirm then deletes everything, so the batch loop below
    // should stop right after, instead of re-querying and re-selecting for a "remaining" that
    // is already 0 (reported live, 2026-12-02: the confirm popup appearing to cycle).
    const isSelectAllMatching = (await page.getByRole('checkbox', { name: 'Select all matching' }).count().catch(() => 0)) > 0;
    // force: true — confirmed live 2026-12-02: the real <input> sits under a styled
    // [data-part="control"] sibling that permanently intercepts pointer events at the
    // checkbox's own coordinates, the same shape RFIReviewPage.setAllChecklistOk() already
    // works around for its "Ok" radios. A plain click retried for 30s and never got through.
    await selectAll.click({ force: true });
    await page.waitForTimeout(800);

    // The exact count, where the UI shows one: RFI/pending's own bulk-delete trigger IS the
    // text "Delete N selected" (button doubles as both count and trigger); RFI/approved shows
    // it separately in a "Selected N" counter button (its own delete trigger is icon-only).
    // NC/pending shows no count ANYWHERE (confirmed live) — approximated from `remaining`,
    // capped at the "Select all LOADED" 50-per-batch (NOT true of "Select all MATCHING",
    // which selects everything regardless of page size — but NC never offers that variant,
    // only "loaded", so the cap is correct for the one case it's actually used in).
    // Large counts render with a thousands separator ("Selected 1,669" — confirmed live,
    // 2026-12-02 screenshot) — [\d,]+ and stripping commas before parseInt, not bare \d+,
    // which silently failed to match and was why this fell to the 50-row approximation below
    // even when "Select all matching" had genuinely selected everything remaining.
    const parseCount = (s) => parseInt((s.match(/[\d,]+/)?.[0] || '0').replace(/,/g, ''), 10);
    let n = 0;
    const deleteSelectedBtn = page.getByRole('button', { name: /^Delete [\d,]+ selected$/ }).first();
    const selectedCountBtn = page.getByRole('button', { name: /^Selected [\d,]+$/ }).first();
    let deleteBtn;
    let exactCount = true;
    if (await deleteSelectedBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
      n = parseCount((await deleteSelectedBtn.textContent()) || '');
      deleteBtn = deleteSelectedBtn;
    } else if (await selectedCountBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
      n = parseCount((await selectedCountBtn.textContent()) || '');
      deleteBtn = page.locator('button:not([disabled])').filter({ has: page.locator('svg.lucide-trash-2') }).first();
    } else {
      deleteBtn = page.locator('button:not([disabled])').filter({ has: page.locator('svg.lucide-trash-2') }).first();
      n = Math.min(remaining, 50);
      exactCount = false;
    }
    if (!n) break; // nothing actually got selected - stop rather than loop forever
    await deleteBtn.click();
    // Three distinct dialog phrasings (confirmed live, 2026-12-02), matched loosely rather
    // than on an exact comma-formatted number in every case — "Select all MATCHING"'s own
    // dialog reads "Delete all N selected RFIs, including any selected under other filters?
    // ...", where the "?" is NOT right after "selected RFIs", so even ITS own exact count
    // can't anchor a tight regex the way the plain pending-tile text button's can.
    let confirmText;
    if (isSelectAllMatching) confirmText = new RegExp(`Delete all [\\d,]+ selected ${PLURAL[kind]}`, 'i');
    else if (exactCount) confirmText = new RegExp(`Delete ${n} selected ${PLURAL[kind]}\\?`);
    else confirmText = new RegExp(`selected ${PLURAL[kind]}`, 'i');
    // "Select all MATCHING" (RFI/approved) can select — and this one call then delete —
    // every row matching the filter at once, not just 50; a large ground (thousands of
    // historical records) can genuinely take longer than 60s server-side to process.
    await confirmDelete(page, confirmText, { responseTimeout: 180000 });
    total += n;
    note(`${tile}: deleted ${n} (running total ${total}) matching ${label}`);

    // NOT short-circuited on isSelectAllMatching here, on purpose, after a close call: `n`
    // can be an UNDER-estimate (the exactCount=false fallback caps it at 50 purely for
    // logging/dialog-matching, even though "Select all matching" itself may have actually
    // selected — and this one confirm actually deleted — every remaining row). Trusting that
    // assumption to skip re-checking almost left 1,669 of 1,719 approved RFIs undeleted
    // (confirmed live, 2026-12-02). The loop's own `if (!remaining) break` above already stops
    // with NO further popup once a re-check genuinely finds nothing left — that's the correct
    // way to avoid a redundant confirmation, not skipping the re-check itself.
  }
  return total;
}

// Back-compat single-field wrapper.
async function deleteAllByWorkLocation(page, kind, tile, workLocation, opts) {
  return deleteAllByFilter(page, kind, tile, { workLocation }, opts);
}

// Mobile: the expanded card's Delete button.
async function deleteFromCard(page, kind, tile, code) {
  await openList(page, kind, tile);
  const card = cardFor(page, kind, code);
  await card.scrollIntoViewIfNeeded({ timeout: 30000 });
  await expandCard(card, 'Delete');
  await card.getByRole('button', { name: 'Delete', exact: true }).click();
  await confirmDelete(page, `Delete ${code}?`);
}

// ---- Cleanup of this suite's own records -----------------------------------------------

// Records a spec raised but did not get to delete (a failed run) are kept in
// LEFTOVERS, per environment, and deleted by the next run's cleanup. Only codes
// these specs raised ever go in (app owner, 2026-11-05: never delete old records).
const fs = require('fs');
const path = require('path');
const { environmentKey } = require('../config/environments');
const LEFTOVERS = path.resolve(__dirname, '../fixtures/request-delete-leftovers.json');

function readLeftovers() {
  const all = fs.existsSync(LEFTOVERS) ? JSON.parse(fs.readFileSync(LEFTOVERS, 'utf8')) : {};
  return { all, mine: all[environmentKey()] || { rfi: [], nc: [] } };
}

// Admin deletes each of `codes` (from Pending with others, else Approved); any
// it cannot delete stays in LEFTOVERS, together with the earlier runs' ones.
async function cleanupOwn(page, own) {
  const { all, mine } = readLeftovers();
  const left = { rfi: [], nc: [] };
  for (const kind of ['rfi', 'nc']) {
    for (const code of [...new Set([...(mine[kind] || []), ...(own[kind] || [])])]) {
      let done = false;
      for (const tile of ['pending-with-others', 'approved']) {
        if (done) break;
        done = await deleteFromRow(page, kind, tile, code).then(() => true).catch(() => false);
      }
      console.log(`  cleanup: ${done ? 'deleted' : 'could NOT delete (kept in leftovers)'} ${code}`);
      if (!done) left[kind].push(code);
    }
  }
  all[environmentKey()] = left;
  fs.writeFileSync(LEFTOVERS, JSON.stringify(all, null, 2));
}

// ---- What a role is offered (R1 / N1) -----------------------------------------------

// On a desktop list: the top multi-select trash, and the first row's Actions cell
// (eye proves the cell rendered). Returns { rows, bulk, rowDelete, rowView }.
async function deleteControlsDesktop(page, kind, tile) {
  await openList(page, kind, tile);
  const list = listPage(page, kind);
  const bulk = await page.getByRole('button', { name: `Select ${PLURAL[kind]} to delete` }).isVisible().catch(() => false);
  if (!(await list.hasGrid().catch(() => false))) return { rows: 0, bulk, rowDelete: false, rowView: false };
  const first = list.grid.locator('.rdg-row[role="row"]').first();
  // An empty list still renders the grid (header only) - spec 76 run 1, CI.
  if (!(await first.waitFor({ state: 'visible', timeout: 30000 }).then(() => true).catch(() => false))) {
    return { rows: 0, bulk, rowDelete: false, rowView: false };
  }
  await list.grid.evaluate((el) => { el.scrollTop = 0; el.scrollLeft = el.scrollWidth; });
  await page.waitForTimeout(1000);
  return {
    rows: await list.grid.locator('.rdg-row[role="row"]').count(),
    bulk,
    rowDelete: (await first.getByRole('button', { name: 'Delete', exact: true }).count()) > 0,
    rowView: (await first.locator('svg.lucide-eye').count()) > 0,
  };
}

// On a mobile list: the first card, expanded. Returns { cards, delete, view, buttons }.
// `view` = the card's details opened, proven by its Activity field: the action
// button differs by tile (spec 76 run 4: the CI's NC "Pending with me" card has
// no View button), so it cannot be the proof.
async function deleteControlsMobile(page, kind, tile) {
  await openList(page, kind, tile);
  const header = page.getByText('Contractor Name', { exact: true }).first();
  if (!(await header.waitFor({ state: 'visible', timeout: 20000 }).then(() => true).catch(() => false))) return { cards: 0, delete: false, view: false, buttons: [] };
  await header.click();
  const details = page.getByText('Activity', { exact: true }).first();
  await details.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
  return {
    cards: 1,
    delete: (await page.getByRole('button', { name: 'Delete', exact: true }).count()) > 0,
    view: await details.isVisible().catch(() => false),
    buttons: (await page.locator('main button:visible').allInnerTexts().catch(() => [])).map((t) => t.trim()).filter(Boolean),
  };
}

// ---- RFI versions and section checks (R4 - R6, N3) ------------------------------------

const RFICreatePage = require('../pages/RFICreatePage');
const RFIChecklistPage = require('../pages/RFIChecklistPage');
const { openFromList } = require('./multi-role-flow');
const { attemptCheckpoint, resetToMyTasks } = require('./rfi-dependency-flow');

const firstLine = (t) => String(t || '').split('\n')[0].trim();

// Leaves EXACTLY one Work Section chosen in the (multi-select) picker: `label`,
// or else the first unchosen option not in `exclude`. A chosen option is never
// clicked again unless it must go (a click on it deselects it - RFICreatePage).
// Returns the label chosen.
async function setOnlyWorkSection(form, { label = null, exclude = [] } = {}) {
  const listbox = await form._openDropdown(form.workSectionToggle);
  const options = listbox.locator('[role="option"]');
  await form.page.waitForTimeout(500);
  const texts = (await options.allInnerTexts()).map(firstLine);
  const skip = new Set(exclude.map(firstLine));
  const target = label ? texts.indexOf(firstLine(label)) : texts.findIndex((t) => t && !skip.has(t));
  if (target === -1) {
    const err = new Error(`WORK_SECTION_NOT_FOUND: "${label || '(a free one)'}" not offered; options: ${texts.join(', ')}`);
    err.workSectionNotFound = true;
    throw err;
  }
  for (let i = 0; i < texts.length; i += 1) {
    const option = options.nth(i);
    const checked = (await option.getAttribute('data-state').catch(() => null)) === 'checked';
    if (checked === (i === target)) continue;
    await option.scrollIntoViewIfNeeded().catch(() => {});
    await option.click({ timeout: 3000 });
    await form.page.waitForTimeout(200);
  }
  await form.workSectionToggle.click({ timeout: 1500 }).catch(() => form.workSectionToggle.click());
  await form.page.locator('[role="listbox"][data-state="open"]').waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
  return texts[target];
}

// The CI resubmits an RFI rejected on Page 1, optionally CHANGING what it holds
// (R4): `change` = { activity, subActivity, inspectionCheckpoint,
// inspectionChecklist, workSection }; workSection null = the first free one
// not in `avoid` (a refusal naming the taken sections excludes them and
// retries). Without a change it resubmits the same details (R6), re-pinning
// `keepWorkSection`. Returns { id, workSection }: a resubmit is a new child record.
async function resubmitRfi(page, code, { change = {}, keepWorkSection = null, avoid = [] } = {}) {
  await openFromList(page, 'rfi', code);
  if (!page.url().includes('/re-submit')) {
    const button = page.getByRole('button', { name: /resubmit|edit/i }).first();
    await button.waitFor({ state: 'visible', timeout: 15000 });
    await button.click();
    await page.waitForLoadState('networkidle').catch(() => {});
  }
  const form = new RFICreatePage(page);
  expect(await form.isFirstPageLocked(), `${code}: Page 1 should be editable after a Page-1 rejection`).toBe(false);
  for (const [field, dropdown] of [['activity', 'activityDropdown'], ['subActivity', 'subActivityDropdown'],
    ['inspectionCheckpoint', 'inspectionCheckpointDropdown'], ['inspectionChecklist', 'inspectionChecklistDropdown']]) {
    if (change[field]) await form.selectOption(form[dropdown], change[field]);
  }
  const pin = 'workSection' in change ? change.workSection : keepWorkSection;
  const exclude = [...avoid];
  let chosen = null;
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    chosen = await setOnlyWorkSection(form, { label: pin, exclude });
    const outcome = await form.clickProceedAndCheckOutcome();
    if (outcome.proceeded) break;
    expect(pin, `${code}: resubmit on Work Section "${chosen}" refused: "${outcome.toastText}"`).toBeNull();
    const taken = (outcome.toastText || '').match(/workSections?:\s*([^.]+)/i);
    exclude.push(...(taken ? taken[1].split(',').map((x) => x.trim()) : [chosen]));
    console.log(`  resubmit ${code}: "${chosen}" refused (${outcome.toastText}); trying another`);
    chosen = null;
  }
  expect(chosen, `${code}: no Work Section accepted on resubmit (excluded ${exclude.join(', ')})`).toBeTruthy();
  const checklist = new RFIChecklistPage(page);
  await checklist.fillAllObservations('OK - as per standard', true);
  await checklist.submitRFI();
  const id = (page.url().match(/rfi\/([a-f0-9-]+)\/view/i) || [])[1];
  expect(id, `RFI view URL after resubmitting ${code}, got ${page.url()}`).toBeTruthy();
  return { id, workSection: chosen };
}

// Whether the CI may raise an RFI for `checkpoint` on Work Section `ws`
// WITHOUT raising it: Proceed is tried, then the form is cancelled (Cancel +
// Yes, which releases the section). Blocked has two shapes, both recorded: the
// section is not offered, or Proceed is refused with a message.
// Returns { allowed, how, toast }.
async function trySection(page, baseData, checkpoint, ws) {
  let result;
  try {
    const outcome = await attemptCheckpoint(page, baseData, checkpoint, ws);
    result = outcome.proceeded
      ? { allowed: true, how: 'proceeded', toast: '' }
      : { allowed: false, how: 'proceed-refused', toast: outcome.toastText || '' };
  } catch (err) {
    if (!err.workSectionNotFound) throw err;
    result = { allowed: false, how: 'section-not-offered', toast: '' };
  }
  await resetToMyTasks(page);
  console.log(`  ${checkpoint.name} on ${ws}: ${result.allowed ? 'ALLOWED' : `BLOCKED (${result.how})`}${result.toast ? ` - "${result.toast}"` : ''}`);
  return result;
}

// `n` Work Sections the CI may raise `checkpoint` on now, each proven by a
// Proceed that went through, then cancelled (Cancel + Yes releases it). The
// option list alone cannot tell a spent section from a free one (RFICreatePage).
async function freeSections(page, baseData, checkpoint, n, exclude = []) {
  const { fillPageOne } = require('./rfi-dependency-flow');
  const skip = [...exclude];
  const free = [];
  for (let attempt = 1; free.length < n && attempt <= n + 6; attempt += 1) {
    const { rfiCreate } = await fillPageOne(page, baseData, checkpoint, '__skip__');
    const ws = firstLine(await rfiCreate.selectWorkSection(null, { exclude: skip }));
    const outcome = await rfiCreate.clickProceedAndCheckOutcome();
    await resetToMyTasks(page);
    skip.push(ws);
    console.log(`  candidate ${ws}: ${outcome.proceeded ? 'free' : `taken ("${outcome.toastText}")`}`);
    if (outcome.proceeded) free.push(ws);
  }
  expect(free, `${n} free Work Section(s) for ${checkpoint.name} (tried ${skip.join(', ')})`).toHaveLength(n);
  return free;
}

// The NCs in this user's NC "Pending with me" that carry each of `descriptions`
// (the linked-NC panel's text: the app never shows the raising QI the code).
// The whole list is read (spec 82 run 1: a read of only the rendered rows
// missed both new NCs), polled while any is missing; only codes on `area` and
// not in `skip` are opened. Returns { description: code | null }.
async function findNcsByDescription(page, descriptions, { area, skip = [], timeoutMs = 5 * 60 * 1000 } = {}) {
  const found = Object.fromEntries(descriptions.map((d) => [d, null]));
  const opened = new Set(skip);
  const deadline = Date.now() + timeoutMs;
  while (Object.values(found).includes(null)) {
    const codes = (await listCodes(page, 'nc', 'pending-with-me')).filter((c) => (!area || c.includes(`-${area}-`)) && !opened.has(c));
    for (const code of codes.reverse()) {
      opened.add(code);
      await openFromList(page, 'nc', code);
      // hasText as linked-nc-flow's findLinkedNc (it matched there, spec 36).
      await page.waitForLoadState('networkidle').catch(() => {});
      await page.getByText('Contractor Response').first().waitFor({ state: 'visible', timeout: 30000 }).catch(() => {});
      let hit = null;
      for (const d of descriptions.filter((x) => !found[x])) {
        if (await page.locator('body').filter({ hasText: d }).count()) { hit = d; break; }
      }
      console.log(`  ${code}: ${hit ? `MATCH "${hit}"` : 'no'}`);
      if (hit) found[hit] = code;
      if (!Object.values(found).includes(null)) break;
    }
    if (!Object.values(found).includes(null) || Date.now() > deadline) break;
    await page.waitForTimeout(20000);
  }
  return found;
}

module.exports = {
  MOBILE, adminSession, openSessions, openList, whereListed, topCodes, rowText,
  deleteFromRow, deleteSelected, deleteFromCard, deleteControlsDesktop, deleteControlsMobile, cleanupOwn,
  setOnlyWorkSection, resubmitRfi, trySection, freeSections, findNcsByDescription, firstLine,
  selectableRow, // shared with tests/utils/bulk-download.js - same checkbox mechanics, different button; takes { maxPasses }
  FILTER_FIELD_LABELS, FILTER_FIELD_ORDER, applyFilter, deleteAllByFilter, describeFilter,
  applyWorkLocationFilter, deleteAllByWorkLocation, // back-compat single-field wrappers
};
