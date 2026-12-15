const { BasePage } = require('./BasePage');

// Covers the "Pending with me" / "Pending with others" NC grid, reached via
// NCTasksPage's tile clicks — the exact same react-data-grid shape as
// RFI's equivalent grid (confirmed live for RFI's own list AND documented
// in ReassignPage.js's header comment: "RFI and NC use the exact same
// react-data-grid shape"), column 1 = the NC's visible code.
//
// Deliberately a separate file from RFIListPage.js, not a shared/reused
// class — explicit user instruction to keep NC 100% isolated from RFI's
// files even where the logic looks reusable (see project_nc_creation_feature
// memory). The logic below mirrors RFIListPage.js's, including the
// vertical-scroll fix (newly created/modified rows sort to the BOTTOM of
// "Pending with me", virtualized out of the DOM until scrolled down) —
// applied here preemptively since it's the same app/grid component, not
// yet separately re-confirmed live for NC specifically.
class NCListPage extends BasePage {
  constructor(page) {
    super(page);
    // EXCLUDING the date picker is load-bearing, not defensive. Ark UI's
    // date-picker renders its calendar as <table role="grid"
    // data-scope="date-picker" aria-roledescription="calendar month">, so a bare
    // [role="grid"].first() can resolve to a HIDDEN calendar instead of the data
    // grid. Confirmed live on mobile 2026-09-01: waitForGrid logged
    //   43 x locator resolved to hidden <table role="grid" data-scope="date-picker">
    // and burned its full 20s timeout while the real RFI grid was on the page.
    this.grid = page.locator('[role="grid"]:not([data-scope="date-picker"])').first();
  }

  // MOBILE IS A DIFFERENT COMPONENT, not a reflow of the grid. Confirmed live
  // 2026-09-03 from an HTML dump of "NCs Pending with me" at a Pixel 7
  // viewport: no `.rdg-row` anywhere (count 0), a "Total NCs: N" header, and one
  // card per NC as `<div data-index="N">` containing the code in a plain <p>.
  // Every `role="grid"` on that page belongs to an Ark UI date picker
  // (aria-roledescription="calendar month|year|decade"), so the grid wait below
  // could only ever time out there — which is exactly what happened: all four
  // TCs failed at CI respond with "waiting for [role=grid] to be visible".
  //
  // RFIListPage was already made layout-aware for this; NCListPage never was.
  // Written independently rather than importing RFI's version, per the standing
  // instruction to keep NC isolated from RFI's files (see this file's header).
  // WHICH LAYOUT IS ON SCREEN — WAITED FOR, not sampled (2026-09-26, NC copy).
  // hasGrid() is one immediate isVisible() check (which never polls), and
  // right after a navigation or reload the desktop grid is not painted yet —
  // so openRowByCode took the MOBILE branch on desktop and waited 15 s for a
  // card that never exists there. That was the whole "listed but cannot be
  // opened" pattern in the DRS matrices: every ROW_DIAG showed the row present
  // and visible with the grid never scrolled. This races the two layouts and
  // returns whichever actually appears.
  async layoutFor(code) {
    const grid = this.grid.waitFor({ state: 'visible', timeout: 15000 }).then(() => 'grid');
    const card = this.cardByCode(code).waitFor({ state: 'visible', timeout: 15000 }).then(() => 'cards');
    const winner = await Promise.any([grid, card]).catch(() => null);
    return winner || ((await this.hasGrid()) ? 'grid' : 'cards');
  }

  async hasGrid() {
    return this.grid.isVisible().catch(() => false);
  }

  // A code rendered as a card title (mobile). Anchored so a short code cannot
  // match a longer one — "…CIV-5" must not match "…CIV-50".
  cardByCode(code) {
    const escaped = String(code).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return this.page.getByText(new RegExp(`^\\s*${escaped}\\s*$`)).first();
  }

  // THE MOBILE CARD LIST IS VIRTUALIZED, exactly like the desktop grid, and
  // needs the same treatment. `div[data-index="N"]` is the giveaway — that is a
  // virtualizer's row wrapper, and only the cards near the viewport exist in the
  // DOM at all.
  //
  // Measured live 2026-09-03: with 4 NCs pending, two of them were found
  // immediately while the other two burned the full 15s card wait and failed —
  // nav took 37s (22.5s baseline + 15s timeout) for those, versus 22.5s for the
  // ones already rendered. An earlier version of the mobile path had no
  // scrolling and simply could not reach a card outside the initial window,
  // which reads as "the NC is not in my queue" when it is.
  //
  // Scrolls whichever thing actually scrolls: the cards' own scroll container
  // when there is one, otherwise the window. Deliberately checks both rather
  // than assuming, since which one applies is a layout detail.
  async scrollToCardByCode(code) {
    const card = this.cardByCode(code);
    for (let i = 0; i < 30; i++) {
      if (await card.count() > 0) return card;

      const atEnd = await this.page.evaluate(() => {
        // The nearest scrollable ancestor shared by the virtualized cards.
        const anyCard = document.querySelector('div[data-index]');
        let container = null;
        for (let n = anyCard && anyCard.parentElement; n; n = n.parentElement) {
          const s = getComputedStyle(n);
          if (/(auto|scroll)/.test(s.overflowY) && n.scrollHeight > n.clientHeight + 4) {
            container = n;
            break;
          }
        }
        if (container) {
          const before = container.scrollTop;
          container.scrollTop = Math.min(
            container.scrollTop + container.clientHeight * 0.8,
            container.scrollHeight
          );
          return container.scrollTop === before;
        }
        const before = window.scrollY;
        window.scrollBy(0, Math.round(window.innerHeight * 0.8));
        return window.scrollY === before;
      });

      await this.page.waitForTimeout(350);
      if (atEnd) break;
    }
    return card;
  }

  // Waits for whichever layout this viewport renders and reports which. KEPT
  // UNDER THE ORIGINAL NAME so nc-nav.js and every existing caller need no
  // change, and the desktop path behaves exactly as before.
  //
  //   'grid'  — desktop react-data-grid
  //   'cards' — mobile card list, header "Total NCs: N"
  //
  // An empty list is included in the race deliberately: it is a valid state, and
  // waiting 20s for a grid that will never appear turns "no NCs pending" into a
  // timeout that reads like a broken page.
  async waitForGrid() {
    // Promise.any, NOT Promise.all — this returns as soon as ONE layout is
    // recognised. An earlier version used Promise.all, which waits for every
    // race to SETTLE: on mobile the 'grid' and 'empty' waits then ran their full
    // 20s each after 'cards' had already won, adding a guaranteed ~20s to every
    // single call for no information.
    const race = (locator, label) =>
      locator.waitFor({ state: 'visible', timeout: 20000 }).then(() => label);

    const winner = await Promise.any([
      race(this.grid, 'grid'),
      race(this.page.locator('text=/Total\\s+NCs/i').first(), 'cards'),
      race(this.page.locator('text=/no\\s+NCs?\\b/i').first(), 'empty'),
    ]).catch(() => null);

    if (winner) return winner;

    // Nothing recognisable — let the grid wait produce the real error rather
    // than inventing one.
    await this.grid.waitFor({ state: 'visible', timeout: 5000 });
    return 'grid';
  }

  // WHOLE-CELL match, never substring: `NC-A-06c-BL07-CIV-4` is also a prefix of
  // CIV-40 and CIV-41, so a substring filter resolved to 3 rows and the spec died
  // on a strict-mode violation (spec 51 I4, 2026-10-09). A code may be given as a
  // RegExp by a caller that already wants its own matching.
  //
  // NOT scoped to aria-colindex="1" (2026-11-24): a reserved/frozen placeholder
  // column can sit at colindex 1 with NO visible content and no checkbox either
  // - confirmed live on "NC Pending with me" (no bulk-select UI at all): its
  // colindex=1 cell is EMPTY (`rdg-cell-frozen`, no text), while the NC ID
  // renders at a higher index. Matching ANY gridcell by the code's own exact,
  // anchored text is immune to wherever the ID column actually sits.
  getRowByCode(code) {
    const exact = code instanceof RegExp
      ? code
      : new RegExp('^\\s*' + String(code).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$');
    return this.grid.locator('.rdg-row[role="row"]').filter({
      has: this.page.locator('[role="gridcell"]', { hasText: exact }),
    });
  }

  // Rows survive horizontal scroll unchanged — only their cells virtualize
  // in/out — so aria-rowindex is a stable handle for re-finding the same row
  // once its ID column (used to locate it originally) scrolls out of view.
  getRowByAriaIndex(rowIndex) {
    return this.grid.locator(`.rdg-row[role="row"][aria-rowindex="${rowIndex}"]`);
  }

  // Scrolls the grid down in steps until the target row exists — see this
  // file's header comment for why (newest rows sort to the bottom of
  // "Pending with me", virtualized out of the DOM until scrolled into
  // range).
  async scrollToRowByCode(code) {
    const row = this.getRowByCode(code);
    for (let i = 0; i < 30; i++) {
      if (await row.count() > 0) break;
      const atEnd = await this.grid.evaluate(el => {
        const before = el.scrollTop;
        el.scrollTop = el.scrollHeight;
        return el.scrollTop === before;
      });
      await this.page.waitForTimeout(400);
      if (atEnd) break;
    }
    return row;
  }

  // USER-LIKE GRID HANDLING (app owner, 2026-09-26) — NC's own copy, never
  // shared across the NC/RFI page objects.
  //
  // The ID column is RESIZABLE and truncates long codes (DRS-project codes like
  // RFI-AUTO-WL-26092026-FQQ-BL03-CIV-10 render as 'RFI-AUTO-WL-26092026-FQQ-BLO…').
  // Matching reads the cell's full text, so it still works, but a user widens
  // the column by dragging its header edge — so this does too, whenever the
  // first ID cell is visibly cut off.
  async widenIdColumnIfTruncated() {
    // Resolved by header TEXT, not a fixed index (2026-11-24) - see
    // getRowByCode's comment: a reserved/frozen placeholder column can occupy
    // aria-colindex 1 ahead of the real "NC ID" column.
    const header = this.grid.locator('[role="columnheader"]').filter({ hasText: /^NC ID$/i }).first();
    const colIndex = await header.getAttribute('aria-colindex').catch(() => null);
    if (!colIndex) return;
    const truncated = () => this.grid.evaluate((g, idx) => {
      const c = g.querySelector(`.rdg-row [role="gridcell"][aria-colindex="${idx}"]`);
      return !!c && c.scrollWidth > c.clientWidth + 1;
    }, colIndex).catch(() => false);
    if (!(await truncated())) return;
    const hb = await header.boundingBox().catch(() => null);
    if (!hb) return;
    const x = hb.x + hb.width - 2;
    const y = hb.y + hb.height / 2;
    await this.page.mouse.move(x, y);
    await this.page.mouse.down();
    await this.page.mouse.move(x + 220, y, { steps: 8 });
    await this.page.mouse.up();
    await this.page.waitForTimeout(300);
    console.log('  [observe] ID_COLUMN_WIDENED' + ((await truncated()) ? ' (still truncated)' : ''));
  }

  // One step right, the way a user does: drag the grid's HORIZONTAL SCROLLBAR
  // (the slider under the rows). Falls back to horizontal wheel input, then to
  // a code-level scroll, each logged. Returns false once the grid is at its
  // right edge.
  async scrollGridRightLikeUser() {
    const state = () => this.grid.evaluate((el) => ({
      left: el.scrollLeft, max: el.scrollWidth - el.clientWidth,
      bar: el.offsetHeight - el.clientHeight, // native horizontal scrollbar thickness
    }));
    const s0 = await state();
    if (s0.left >= s0.max - 1) return false;
    const box = await this.grid.boundingBox();
    if (box && s0.bar > 2) {
      const y = box.y + box.height - s0.bar / 2;
      await this.page.mouse.move(box.x + 30, y);
      await this.page.mouse.down();
      await this.page.mouse.move(box.x + box.width - 20, y, { steps: 10 });
      await this.page.mouse.up();
      await this.page.waitForTimeout(400);
      if ((await state()).left !== s0.left) return true;
    }
    if (box) await this.page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height / 2, 120));
    await this.page.mouse.wheel(600, 0);
    await this.page.waitForTimeout(400);
    if ((await state()).left !== s0.left) {
      console.log('  [observe] SCROLL_WHEEL: scrollbar drag did not move the grid — used the wheel');
      return true;
    }
    console.log('  [observe] SCROLL_FALLBACK: neither scrollbar nor wheel moved the grid — code-level scroll');
    await this.grid.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
    await this.page.waitForTimeout(400);
    return false;
  }


  // MOBILE CARD OPEN, SELF-HEALING ON PILE-UP (2026-12-15). Found live on
  // PDS19's NC flow matrix: once CI's "Pending with me" queue grew past ~38
  // cards, a single reviewBtn.click() started failing with "element was
  // detached from the DOM, retrying" for the FULL 30s default actionability
  // timeout and then throwing — the mobile card list's virtualizer re-mounts
  // rows out from under a long-running click once the list is this big, so
  // Playwright's own built-in retry (which keeps re-checking the SAME
  // locator instance against a DOM that keeps mutating) never gets a stable
  // moment inside one click() call.
  //
  // THE FIX IS TO RETRY AT THE SPEC LEVEL, NOT WAIT LONGER: each attempt
  // re-resolves card/container/button FROM SCRATCH (so it cannot be holding
  // a stale handle) and uses a SHORT per-step timeout, so a detach fails
  // fast and the next attempt gets a fresh shot rather than one attempt
  // burning the whole budget. This makes the open independent of how many
  // records are piled up — it keeps re-trying until the list holds still
  // for one attempt, rather than assuming a fixed queue size.
  //
  // A card already expanded by an earlier failed attempt is detected (the
  // Review button already visible) and left alone — clicking an expanded
  // card again TOGGLES it back shut, which would undo a step that actually
  // worked.
  async openCardAndReview(code, { maxAttempts = 5, stepTimeout = 8000 } = {}) {
    let lastErr;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        // Scroll first — the list is virtualized, so a card further down does
        // not exist in the DOM until it is scrolled into range.
        const card = await this.scrollToCardByCode(code);
        await card.waitFor({ state: 'visible', timeout: stepTimeout });

        // Scope the Review button to THIS card. `div[data-index]` is the card
        // root — verified to contain both the code and the button — so
        // filtering it by the code gives exactly one card, rather than
        // relying on generic ancestor-nesting order.
        const container = this.page
          .locator('div[data-index]')
          .filter({ has: this.cardByCode(code) })
          .first();
        // getByRole is deliberate here rather than a CSS text match: it
        // ignores the still-hidden copy, so this check genuinely gates on
        // the expand having happened instead of resolving to a 0x0 element.
        const reviewBtn = container.getByRole('button', { name: /^\s*review\s*$/i }).first();

        const alreadyExpanded = await reviewBtn.isVisible({ timeout: 500 }).catch(() => false);
        if (!alreadyExpanded) {
          await card.scrollIntoViewIfNeeded().catch(() => {});
          await card.click({ timeout: stepTimeout });
          await reviewBtn.waitFor({ state: 'visible', timeout: stepTimeout });
        }
        await reviewBtn.click({ timeout: stepTimeout });

        // BOUNDED networkidle, deliberately. On this PWA a bare
        // waitForLoadState('networkidle') can fail to settle at all — a
        // service worker plus polling keeps the network busy — and an
        // unbounded one has already caused a multi-hour hang in this suite
        // once (see the CI-login fix). The .catch() alone is NOT enough
        // protection: it swallows the rejection but only AFTER the wait has
        // run its course. The URL assertion below is the real confirmation
        // that the click worked, so this wait is a courtesy and must be
        // cheap.
        await this.page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});

        // Confirm we actually left the list. Without this a UI change that
        // stops the button navigating would surface far away — the caller
        // would parse the LIST page and report nulls or, worse, another
        // card's values.
        await this.page.waitForURL(/\/my-tasks\/nc\/[a-f0-9-]{8,}/i, { timeout: stepTimeout });
        if (attempt > 1) {
          console.log(`  [observe] CARD_OPEN_RECOVERED ${code}: succeeded on attempt ${attempt}/${maxAttempts}`);
        }
        return;
      } catch (err) {
        lastErr = err;
        console.log(`  [observe] CARD_OPEN_RETRY ${code}: attempt ${attempt}/${maxAttempts} failed (${String(err.message).split('\n')[0]})`);
      }
    }
    throw lastErr;
  }

  // Finds the row by its visible code — scrolling down first, since newly
  // touched rows sort to the bottom (see scrollToRowByCode) — then scrolls
  // the grid right until the Actions column renders for THIS row (re-found
  // by aria-rowindex each scroll step), then clicks its eye icon to open
  // the NC — the UI-click equivalent of a direct page.goto to
  // /my-tasks/nc/<id>.
  async openRowByCode(code) {
    // MOBILE: no grid, no Actions column, no eye icon (confirmed: no
    // `lucide-eye` anywhere in the DOM). Each card is a `<div data-index="N">`
    // containing the code in a plain <p> and a "Review" button.
    //
    // THE CARD MUST BE EXPANDED FIRST, and the DOM is actively misleading about
    // this. The Review button IS in the markup of a collapsed card — grepping
    // the HTML finds all four — but it sits inside an ancestor div with
    // `display:none`, so it has a 0x0 rect and is absent from the accessibility
    // tree. Measured on the captured DOM 2026-09-03:
    //
    //   locator('button:has-text("Review")')          -> 4   (CSS ignores visibility)
    //   getByRole('button', { name: 'Review' })       -> 0   (hidden, so not in a11y tree)
    //   ancestor check                                -> DIV.display:none, rect 0x0
    //
    // An earlier version of this method read "the button is in the HTML" as "no
    // expand step needed" and waited on a permanently hidden element until it
    // timed out. Presence in the DOM is not visibility. Clicking the code
    // expands the card in place, which is the same behaviour RFIListPage
    // documents for RFI's mobile card.
    if ((await this.layoutFor(code)) === 'cards') {
      await this.openCardAndReview(code);
      return;
    }

    const row = await this.scrollToRowByCode(code);
    await this.widenIdColumnIfTruncated();
    await row.waitFor({ state: 'visible', timeout: 15000 });
    const rowIndex = await row.getAttribute('aria-rowindex');

    let eyeButton = this.getRowByAriaIndex(rowIndex).locator('[role="gridcell"]').last()
      .locator('button:has(svg.lucide-eye)').first();
    // SCROLL LIKE A USER (app owner, 2026-09-26): drag the grid's horizontal
    // scrollbar step by step until THIS row's eye icon shows — see
    // scrollGridRightLikeUser. (Writing scrollLeft in code is what made listed
    // records intermittently 'not openable' in the matrices — not an app bug.)
    for (let i = 0; i < 20; i++) {
      if (await eyeButton.isVisible({ timeout: 500 }).catch(() => false)) break;
      if (!(await this.scrollGridRightLikeUser())) break;
    }
    // Last attempt with a real timeout so a genuine failure throws for
    // real, rather than silently clicking nothing.
    await eyeButton.waitFor({ state: 'visible', timeout: 10000 });
    await eyeButton.click();
    await this.page.waitForLoadState('networkidle');
  }

  // ---------------------------------------------------------------------
  // DRAFT ROWS — located by STATUS, because a draft has no code yet.
  //
  // Every lookup above finds a row by its NC code in column 1. A drafted NC
  // has no code at all (only a real submission gets one — the same trait
  // already documented for drafted RFIs in RFIListPage.openDraftRow), so
  // those are structurally unusable for it and this status-based pair
  // exists alongside them.
  //
  // Deliberately duplicated from RFIListPage rather than shared or imported:
  // the app owner's standing rule is that NC files stay 100% separate from
  // RFI ones, so NC's list page owns its own copy. The scroll-and-poll
  // technique itself is the same proven one used by scrollToRowByCode
  // directly above.
  // ---------------------------------------------------------------------
  getRowByStatus(statusText) {
    return this.grid.locator('.rdg-row[role="row"]').filter({ hasText: statusText });
  }

  async scrollToRowByStatus(statusText) {
    const row = this.getRowByStatus(statusText);
    for (let i = 0; i < 30; i++) {
      if (await row.count() > 0) break;
      const atEnd = await this.grid.evaluate(el => {
        const before = el.scrollTop;
        el.scrollTop = el.scrollHeight;
        return el.scrollTop === before;
      });
      await this.page.waitForTimeout(400);
      if (atEnd) break;
    }
    return row;
  }

  // Opens the "In-Draft" NC row via its Actions-column eye icon. Mirrors
  // openRowByCode's horizontal scroll-and-poll (the Actions column is far
  // right and virtualizes in only once scrolled to), just anchored on the
  // status text instead of a code.
  //
  // NOT LIVE-VERIFIED for NC. Drafted-RFI rows are confirmed to carry a
  // working eye icon (app owner, 2026-08-19); whether a drafted NC row
  // renders the same Actions affordance has not been observed. Throws a
  // specific, named error rather than a bare timeout if it does not, so a
  // live run says which assumption broke instead of just "element not
  // visible".
  async openDraftRow() {
    const row = await this.scrollToRowByStatus('In-Draft');
    if (await row.count() === 0) {
      throw new Error(
        'NC_DRAFT_ROW_NOT_FOUND: no row with status "In-Draft" appeared in the NC grid after ' +
        'scrolling to the bottom. Either the NC create form does not autosave a draft on ' +
        'navigate-away (unlike the RFI form, which is confirmed to), or a drafted NC surfaces ' +
        'with different status text than "In-Draft".'
      );
    }
    await row.first().waitFor({ state: 'visible', timeout: 15000 });
    const rowIndex = await row.first().getAttribute('aria-rowindex');

    const eyeButton = this.getRowByAriaIndex(rowIndex).locator('[role="gridcell"]').last()
      .locator('button:has(svg.lucide-eye)').first();
    for (let i = 0; i < 20; i++) {
      if (await eyeButton.isVisible({ timeout: 500 }).catch(() => false)) break;
      const atEnd = await this.grid.evaluate(el => {
        const before = el.scrollLeft;
        el.scrollLeft = el.scrollWidth;
        return el.scrollLeft === before;
      });
      await this.page.waitForTimeout(400);
      if (atEnd) break;
    }
    if (!(await eyeButton.isVisible({ timeout: 2000 }).catch(() => false))) {
      throw new Error(
        'NC_DRAFT_ROW_NO_EYE_ICON: found the "In-Draft" NC row, but its Actions column never ' +
        'rendered an eye icon even after scrolling the grid fully right. A drafted NC row may ' +
        'not be resumable from the grid the way a drafted RFI row is — try resuming via the ' +
        '"Create NC" button instead (the app re-opens an existing local draft on that path).'
      );
    }
    await eyeButton.click();
    await this.page.waitForLoadState('networkidle');
  }
}

module.exports = NCListPage;
