// Draft rows in "Pending with me", on BOTH layouts (app owner, 2026-11-03;
// docs/app-owner-decisions-and-conventions.md §3.10):
//   * a CREATION draft - desktop: a grid row with status "In-Draft" and no code;
//     mobile: a card titled "New RFI" / "New NC" (DRAFT, In-Draft);
//   * an RFI RESUBMIT draft - the rejected record's own row / card (by code).
// Each carries an eye (desktop) / "Continue" (mobile) that resumes the draft,
// and a trash button[aria-label="Discard draft"]: on a creation draft it
// DELETES the draft, on a resubmit draft it DISCARDS the CI's edits. Either
// asks "Discard this draft?" Yes / No.
//
// Desktop actions sit in the grid's last (Actions) column, which react-data-grid
// only renders once scrolled into range, so they are scrolled to. The mobile card
// is found from its title upwards: the nearest element that also holds the
// card's own Continue / Discard buttons, tagged data-auto-draft so the buttons
// are looked for inside THAT card only.
const RFIListPage = require('../pages/RFIListPage');
const GRID = '[role="grid"]:not([data-scope="date-picker"])';
const LIST = {
  rfi: '/my-tasks/rfi/list/pending-with-me',
  nc: '/my-tasks/nc/list/pending-with-me',
};

// Fresh list (lists are not kept locally - always reload). Returns 'grid' | 'cards' | 'empty'.
async function openPendingWithMe(page, kind) {
  await page.goto(`${process.env.BASE_URL}${LIST[kind]}`);
  await page.waitForLoadState('networkidle').catch(() => {});
  const label = kind === 'rfi' ? 'RFIs' : 'NCs';
  const race = (locator, name) => locator.waitFor({ state: 'visible', timeout: 20000 }).then(() => name).catch(() => null);
  const layout = await Promise.race([
    race(page.locator(GRID).first(), 'grid'),
    race(page.locator(`text=/Total\\s+${label}/i`).first(), 'cards'),
    race(page.locator(`text=/No\\s+${label}?\\s+found/i`).first(), 'empty'),
  ]);
  await page.waitForTimeout(1500); // rows mount a beat after the header
  // The "Total" header shows on desktop too; the grid decides.
  if (await page.locator(GRID).first().isVisible().catch(() => false)) return 'grid';
  return layout || 'empty';
}

function gridRows(page, { code }) {
  const rows = page.locator(GRID).first().locator('.rdg-row[role="row"]');
  return code ? rows.filter({ hasText: code }) : rows.filter({ hasText: 'In-Draft' });
}

// Scrolls the grid down until the row is mounted; returns it (count 0 = absent).
async function findGridRow(page, target) {
  const grid = page.locator(GRID).first();
  await grid.evaluate((el) => { el.scrollTop = 0; }).catch(() => {});
  const row = gridRows(page, target);
  for (let i = 0; i < 30 && !(await row.count()); i += 1) {
    const atEnd = await grid.evaluate((el) => {
      const before = el.scrollTop;
      el.scrollTop = el.scrollHeight;
      return el.scrollTop === before;
    });
    await page.waitForTimeout(400);
    if (atEnd) break;
  }
  return row.first();
}

// Tags the mobile card whose title is `code` (or "New RFI" / "New NC").
async function findCard(page, kind, { code }) {
  const title = code || `New ${kind.toUpperCase()}`;
  // Long mobile lists load more cards on scroll, newest at the bottom.
  await new RFIListPage(page).scrollCardsUntil(page.getByText(new RegExp(`^\\s*${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`)).first());
  const found = await page.evaluate((t) => {
    document.querySelectorAll('[data-auto-draft]').forEach((el) => el.removeAttribute('data-auto-draft'));
    const hasActions = (el) => [...el.querySelectorAll('button')].some((b) =>
      /^\s*continue\s*$/i.test(b.textContent || '') || /discard draft/i.test(b.getAttribute('aria-label') || ''));
    const leaves = [...document.querySelectorAll('body *')].filter((el) => el.children.length === 0 && (el.textContent || '').trim() === t);
    for (const leaf of leaves) {
      let card = leaf;
      while (card.parentElement && !hasActions(card)) card = card.parentElement;
      if (card && hasActions(card) && card !== document.body) { card.setAttribute('data-auto-draft', '1'); return true; }
    }
    return false;
  }, title);
  return found ? page.locator('[data-auto-draft="1"]').first() : null;
}

// { layout, where } for the draft; where is null when there is none.
async function locateDraft(page, kind, { code = null } = {}) {
  const layout = await openPendingWithMe(page, kind);
  if (layout === 'empty') return { layout, where: null };
  if (layout === 'grid') {
    const row = await findGridRow(page, { code });
    return { layout, where: (await row.count()) ? row : null };
  }
  return { layout, where: await findCard(page, kind, { code }) };
}

// The draft's own button: 'continue' (eye / Continue) or 'discard' (trash).
async function draftButton(page, layout, where, which) {
  if (layout === 'cards') {
    const button = which === 'continue'
      ? where.getByRole('button', { name: /^\s*continue\s*$/i }).first()
      : where.locator('button[aria-label="Discard draft"]').first();
    // A mobile card renders COLLAPSED (Work Location / Work Area / Package /
    // Contractor Name only) and its buttons only show once it is tapped open
    // (pulse-qa, 2026-11-03: collapsed in the run's screenshot, expanded in
    // the app owner's). Tap a plain label of the card - never the title,
    // which may be a link - then the buttons are there.
    if (!(await button.isVisible().catch(() => false))) {
      await where.getByText('Work Location', { exact: true }).first().click();
      await button.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
    }
    return button;
  }
  const rowIndex = await where.getAttribute('aria-rowindex');
  const grid = page.locator(GRID).first();
  const row = grid.locator(`.rdg-row[role="row"][aria-rowindex="${rowIndex}"]`);
  const button = which === 'continue'
    ? row.locator('button:has(svg.lucide-eye)').first()
    : row.locator('button[aria-label="Discard draft"]').first();
  for (let i = 0; i < 20 && !(await button.isVisible().catch(() => false)); i += 1) {
    const atEnd = await grid.evaluate((el) => {
      const before = el.scrollLeft;
      el.scrollLeft = el.scrollWidth;
      return el.scrollLeft === before;
    });
    await page.waitForTimeout(400);
    if (atEnd) break;
  }
  return button;
}

async function hasDraft(page, kind, opts = {}) {
  return !!(await locateDraft(page, kind, opts)).where;
}

// Whether the record's row / card offers "Discard draft" right now (RFI resubmit drafts).
async function offersDiscard(page, kind, opts) {
  const { layout, where } = await locateDraft(page, kind, opts);
  if (!where) return false;
  return (await draftButton(page, layout, where, 'discard')).isVisible({ timeout: 3000 }).catch(() => false);
}

async function continueDraft(page, kind, opts = {}) {
  const { layout, where } = await locateDraft(page, kind, opts);
  if (!where) throw new Error(`No ${kind.toUpperCase()} draft ${opts.code || '(creation)'} in Pending with me to continue (${layout})`);
  const button = await draftButton(page, layout, where, 'continue');
  await button.waitFor({ state: 'visible', timeout: 10000 });
  await button.click();
  await page.waitForLoadState('networkidle').catch(() => {});
  return layout;
}

// Trash -> "Discard this draft?" -> Yes.
async function discardDraft(page, kind, opts = {}) {
  const { layout, where } = await locateDraft(page, kind, opts);
  if (!where) throw new Error(`No ${kind.toUpperCase()} draft ${opts.code || '(creation)'} in Pending with me to discard (${layout})`);
  const button = await draftButton(page, layout, where, 'discard');
  await button.waitFor({ state: 'visible', timeout: 10000 });
  await button.click();
  const dialog = page.locator('[role="dialog"], [data-scope="dialog"][data-part="content"]').filter({ hasText: /discard this draft/i }).first();
  await dialog.waitFor({ state: 'visible', timeout: 10000 });
  await dialog.getByRole('button', { name: /^\s*yes\s*$/i }).click();
  await dialog.waitFor({ state: 'hidden', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(1500);
  return layout;
}

module.exports = { openPendingWithMe, locateDraft, hasDraft, offersDiscard, continueDraft, discardDraft };
