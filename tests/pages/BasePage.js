const { expect } = require('@playwright/test');

class BasePage {
  constructor(page) {
    this.page = page;
  }

  async navigate(url) {
    await this.page.goto(url);
  }

  async getTitle() {
    return await this.page.title();
  }

  async waitForElement(selector, timeout = 30000) {
    await this.page.waitForSelector(selector, { timeout });
  }

  async click(selector) {
    await this.page.click(selector);
  }

  async fill(selector, value) {
    await this.page.fill(selector, value);
  }

  // React controlled inputs ignore standard fill() because React's synthetic
  // onChange never fires. This uses the native HTMLInputElement setter to
  // dispatch the events React actually listens for.
  async reactFill(locator, value) {
    await locator.waitFor({ state: 'visible' });
    await locator.click();
    await locator.evaluate((el, val) => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, value);
  }

  async getText(selector) {
    return await this.page.textContent(selector);
  }

  async isVisible(selector) {
    return await this.page.isVisible(selector);
  }

  async takeScreenshot(name) {
    await this.page.screenshot({ path: `test-results/${name}.png`, fullPage: true });
  }

  // Ark UI Select structure (see RFICreatePage): the listbox positioner sits at
  // y=-100vh until Ark sets data-state="open", so we must wait for that state
  // rather than plain visibility before clicking an option.
  async openDropdown(trigger) {
    await trigger.waitFor({ state: 'visible' });
    await trigger.click();

    const listbox = this.page.locator('[role="listbox"][data-state="open"]');
    if (!(await listbox.isVisible({ timeout: 2000 }).catch(() => false))) {
      await trigger.press('Space');
    }
    await listbox.waitFor({ state: 'visible', timeout: 8000 });
    return listbox;
  }

  async selectDropdownOption(dropdown, optionText) {
    const listbox = await this.openDropdown(dropdown);
    const option = listbox.locator('[role="option"]').filter({ hasText: optionText }).first();
    // Confirmed live (single-session-login-fix-for-passes branch, NC's
    // Work Location dropdown): under concurrent-session load this can take
    // longer than 5000ms to render even though the listbox itself already
    // opened fine — same class of fix as RFICreatePage's own
    // _openDropdown timeout bump. Widened to 15000ms.
    await option.waitFor({ state: 'visible', timeout: 15000 });

    // A SINGLE-select field that already has this exact option selected
    // (e.g. SO Mapping's Cluster field pre-filled for a scoped role, same
    // class of thing WAMPage's own-scope view fields showed for Plot Admin)
    // can make that option become non-interactive/hidden moments after the
    // listbox opens — clicking it then races Playwright's own actionability
    // retry against that and times out, even though there was nothing left
    // to actually do. Confirmed live (Plot Admin / pulse-dev, SO Mapping's
    // Cluster field): "element is not visible" repeated for the full 30s on
    // an option whose own data-state was already "checked". Skip the click
    // when it's already the selected option — this can only ever turn a
    // hang into a no-op; a genuinely unselected option is unaffected. NOT
    // safe to apply to a MULTI-select field (clicking an already-checked
    // option there TOGGLES IT OFF) — this method is documented/used for
    // single-select only (see selectMultiAware for the multi-select case).
    const alreadyChecked =
      (await option.getAttribute('data-state').catch(() => null)) === 'checked' ||
      (await option.getAttribute('aria-selected').catch(() => null)) === 'true';
    if (alreadyChecked) {
      // MUST check the listbox is actually still open before pressing Escape —
      // this used to press it unconditionally, which is the same
      // Escape-bubbling defect already found and fixed locally in
      // WAMPage.addAssigneeToRow (its `stillOpen` check), just never fixed HERE
      // in the shared method every page object calls through.
      //
      // Confirmed live 2026-09-04 on UserManagementPage's Add User dialog:
      // selectUserType('AGEL') hit this branch (AGEL was already the selected
      // User Type), the listbox had ALREADY auto-closed on its own (Ark UI
      // single-select comboboxes do this — same trait already documented for
      // WAM's Project Manager row), so there was nothing open for Escape to
      // consume and it bubbled up and closed the whole "Add User" dialog. The
      // very next call (selectUserRole) then timed out waiting on a combobox
      // inside a dialog that no longer existed, with a page snapshot showing a
      // bare Users list and the PREVIOUS user's name still sitting in the
      // search box.
      //
      // Only press Escape when there is genuinely something open to close —
      // this can only ever turn an unsafe blind press into a safe no-op; the
      // case this branch was originally written for (listbox still open, needs
      // closing) is completely unaffected.
      if (await listbox.isVisible({ timeout: 500 }).catch(() => false)) {
        await this.page.keyboard.press('Escape').catch(() => {});
        await listbox.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
      }
      return;
    }

    await option.click();
    await this.page.waitForTimeout(150);
  }

  // Reads every option currently offered WITHOUT picking one, then closes
  // the listbox again — the read-only counterpart to selectDropdownOption,
  // for jurisdiction/role-restriction checks (e.g. "does this dropdown only
  // offer the roles/locations this user is scoped to") where the point is
  // the option LIST itself, not making a selection. Ark UI appends a
  // checkmark to the currently-selected option's own text (confirmed
  // elsewhere in this suite, e.g. WAMPage._stripSelectedMarker) — stripped
  // here so callers get plain option text to compare against.
  async getDropdownOptions(dropdown) {
    const listbox = await this.openDropdown(dropdown);
    const raw = await listbox.locator('[role="option"]').allInnerTexts();
    await this.page.keyboard.press('Escape').catch(() => {});
    await listbox.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
    return raw.map(t => t.replace(/\s*✓\s*$/, '').trim()).filter(Boolean);
  }

  async selectFirstDropdownOption(dropdown) {
    const listbox = await this.openDropdown(dropdown);
    const first = listbox.locator('[role="option"]').first();
    await first.waitFor({ state: 'visible', timeout: 15000 });
    await first.click();
    await this.page.waitForTimeout(150);
  }

  // Some fields' available options vary by deployment/data state (e.g. WAM's
  // Cluster field showing "Gujarat" on one load and "KHAVDA" on another for
  // the same underlying location) — try each candidate in order and select
  // whichever is actually present.
  async selectDropdownOptionAny(dropdown, candidates) {
    const listbox = await this.openDropdown(dropdown);
    for (const candidate of candidates) {
      const option = listbox.locator('[role="option"]').filter({ hasText: candidate }).first();
      if (await option.isVisible({ timeout: 1500 }).catch(() => false)) {
        // Same already-checked guard as selectDropdownOption above — a
        // pre-filled single-select field can make its own checked option
        // become non-interactive right as the listbox opens.
        const alreadyChecked =
          (await option.getAttribute('data-state').catch(() => null)) === 'checked' ||
          (await option.getAttribute('aria-selected').catch(() => null)) === 'true';
        if (alreadyChecked) {
          // Same open-check as selectDropdownOption's fix, 2026-09-04, and for
          // the identical reason: pressing Escape with nothing open bubbles into
          // the parent dialog and closes it.
          if (await listbox.isVisible({ timeout: 500 }).catch(() => false)) {
            await this.page.keyboard.press('Escape').catch(() => {});
            await listbox.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
          }
          return candidate;
        }
        await option.click();
        await this.page.waitForTimeout(150);
        return candidate;
      }
    }
    throw new Error(`None of the candidate options [${candidates.join(', ')}] were found in this dropdown`);
  }

  // A single-select dropdown whose OPTION LIST IS COMPUTED BY THE APP from the
  // other fields already chosen on the same form, and which therefore also
  // carries its own in-listbox "Search..." box because the list can be long.
  //
  // NC's "Defect Type" is the case this was written for (app change seen
  // 2026-09-17 — it used to be a free-text input): the defects offered depend
  // on the Work Location / Work Area / Package / Activity chosen above it, so
  // NO FIXED LITERAL CAN BE GUARANTEED TO BE IN THE LIST. That is why this
  // method is preference-based rather than exact-match:
  //
  //   * `preferred` (a string, or candidates tried in order) is typed into the
  //     search box when there is one, then matched as a case-insensitive
  //     substring against the options actually offered;
  //   * if none of them is on offer, the FIRST available option is taken, so a
  //     data-dependent list can never fail a test over the label it happens to
  //     use — pass `allowFirstFallback: false` where the exact value matters;
  //   * the label ACTUALLY PICKED is returned, so a caller reports/asserts the
  //     real value instead of the one it asked for.
  //
  // Always returns a label or throws — it never reports a pick it did not make.
  async selectSearchableOption(dropdown, { preferred = [], allowFirstFallback = true } = {}) {
    const wanted = (Array.isArray(preferred) ? preferred : [preferred])
      .filter(v => v != null && v !== '' && v !== '__first__');

    const listbox = await this.openDropdown(dropdown);

    // The search box. Ark UI mounts the listbox content and its filter input
    // together, but which of them is the DOM ancestor is version-dependent —
    // so look inside the listbox first and fall back to whichever "Search..."
    // input is currently visible on the page (only an open listbox has one).
    //
    // The two patterns differ on purpose. Scoped to the listbox a loose prefix
    // match is safe. Page-wide it is NOT: this app has other search boxes
    // (UserManagementPage's "Search by name or email", the task-list filters),
    // and typing a defect name into one of those would filter a grid behind
    // the dropdown while the dropdown itself stayed untouched — a silent wrong
    // answer of exactly the kind this suite keeps finding. So the fallback
    // only accepts a placeholder that is nothing but "Search" plus dots.
    let search = listbox.getByPlaceholder(/^\s*search/i).first();
    if (!(await search.count().then(c => c > 0).catch(() => false))) {
      search = this.page.getByPlaceholder(/^\s*search[\s.…]*$/i).first();
    }
    const hasSearch = await search
      .waitFor({ state: 'visible', timeout: 2000 })
      .then(() => true)
      .catch(() => false);

    // NOTE: a filter box that is present but NOT typed into leaves the list
    // unfiltered, which is exactly what the first-option fallback wants.
    const typeSearch = async (text) => {
      if (!hasSearch) return;
      await search.fill('');
      if (text) await search.pressSequentially(String(text), { delay: 20 });
      // The list re-renders per keystroke; give it a beat before reading it.
      await this.page.waitForTimeout(400);
    };

    const labelOf = async (option) =>
      (await option.innerText()).replace(/\s*✓\s*$/, '').trim();

    // A single-select listbox closes itself on pick, but if this one does not
    // (or the pick was into a filtered list that re-rendered), the floating
    // positioner sits on top of the fields BELOW it and blocks every later
    // click in that area — the failure mode closeAnyOpenListbox was written
    // for. Guarded, never a blind Escape: pressing it with nothing open
    // bubbles up and closes the surrounding dialog (documented in
    // selectDropdownOption).
    const closeIfStillOpen = async () => {
      if (await listbox.isVisible().catch(() => false)) {
        await this.page.keyboard.press('Escape').catch(() => {});
        await listbox.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
      }
    };

    for (const candidate of wanted) {
      await typeSearch(candidate);
      const option = listbox.locator('[role="option"]').filter({ hasText: candidate }).first();
      const found = await option
        .waitFor({ state: 'visible', timeout: 3000 })
        .then(() => true)
        .catch(() => false);
      if (found) {
        const label = await labelOf(option);
        await option.click();
        await this.page.waitForTimeout(200);
        await closeIfStillOpen();
        return label;
      }
    }

    if (!allowFirstFallback) {
      await closeIfStillOpen();
      throw new Error(
        `None of [${wanted.join(', ')}] is offered by this dropdown, and the ` +
        `first-option fallback was disabled`
      );
    }

    // Clear the search so the FULL list is back before taking the first
    // option — otherwise "first" would mean "first match of the last
    // candidate typed", which for a candidate that matched nothing is nothing
    // at all.
    await typeSearch('');
    const first = listbox.locator('[role="option"]').first();
    await first.waitFor({ state: 'visible', timeout: 15000 });
    const label = await labelOf(first);
    await first.click();
    await this.page.waitForTimeout(200);
    await closeIfStillOpen();
    return label;
  }

  // Ark UI selects auto-close their listbox right after a pick when
  // single-select, but leave it open when multi-select (confirmed live on
  // the Add User dialog's Project Type/Work Locations fields) — that's the
  // only reliable signal for which behavior a given dropdown has, short of
  // reading its (not always present) aria-multiselectable attribute.
  //
  // `preferred` (optional) is a list of candidate substrings tried in
  // order — e.g. to pin specific Work Locations — before falling back to
  // whichever options are still unpicked, so a caller can require specific
  // values without needing to know in advance whether the field is
  // multi-select. Returns the option label texts actually picked, in the
  // order picked.
  async selectMultiAware(dropdown, { preferred = [], count = 1 } = {}) {
    const listbox = await this.openDropdown(dropdown);
    const picked = [];

    const clickOption = async (locator) => {
      if (!(await locator.isVisible({ timeout: 1500 }).catch(() => false))) return null;
      const label = (await locator.innerText()).trim();
      await locator.click();
      await this.page.waitForTimeout(150);
      return label;
    };

    for (const candidate of preferred) {
      if (picked.length >= count) break;
      const label = await clickOption(listbox.locator('[role="option"]').filter({ hasText: candidate }).first());
      if (label) picked.push(label);
    }

    if (picked.length === 0) {
      const label = await clickOption(listbox.locator('[role="option"]').first());
      if (label) picked.push(label);
    }

    const stillOpen = await listbox.isVisible({ timeout: 500 }).catch(() => false);
    if (stillOpen) {
      if (picked.length < count) {
        const options = listbox.locator('[role="option"]');
        const total = await options.count();
        for (let i = 0; i < total && picked.length < count; i++) {
          const opt = options.nth(i);
          // Skip already-picked options by data-state, NOT by comparing
          // text: once an option is checked, Ark UI's checkmark indicator
          // (hidden for unchecked options) becomes visible, so the SAME
          // option's innerText changes (e.g. "SOLAR" -> "SOLAR\n✓") —
          // confirmed live this made a naive text-based skip miss it and
          // click it again, which TOGGLES a multi-select option back off
          // instead of moving on, silently leaving a required field empty.
          const isChecked = await opt.getAttribute('data-state').catch(() => null) === 'checked'
            || await opt.getAttribute('aria-selected').catch(() => null) === 'true';
          if (isChecked) continue;
          const label = (await opt.innerText()).trim();
          await clickOption(opt);
          picked.push(label);
        }
      }
      // Multi-select popovers don't auto-close — close explicitly. Escape
      // is the PRIMARY mechanism (a keyboard event works even if some
      // unrelated element visually overlaps the trigger); re-clicking the
      // trigger is only a fallback. Confirmed live this matters: a
      // still-open multi-select popover's floating positioner can sit on
      // top of a LATER, unrelated field and silently intercept its clicks —
      // one such leak cascaded into 3 unrelated test failures downstream
      // before this existed (see UserManagementPage.js/goto()'s
      // closeAnyOpenListbox() call for the other half of this recovery).
      await this.page.keyboard.press('Escape').catch(() => {});
      const closed = await listbox.waitFor({ state: 'hidden', timeout: 3000 })
        .then(() => true).catch(() => false);
      if (!closed) {
        await dropdown.click().catch(() => {});
        await listbox.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
      }
    }

    return picked;
  }

  // Recovery helper: if some earlier interaction left an Ark UI listbox
  // open (its close attempt silently failed, or the surrounding action
  // threw before reaching its own close step), the floating positioner can
  // sit on top of unrelated later controls and block every click in that
  // screen area until dismissed — confirmed live (see selectMultiAware).
  // Safe to call speculatively even when nothing is open (no-ops quickly).
  async closeAnyOpenListbox() {
    const openListbox = this.page.locator('[role="listbox"][data-state="open"]').first();
    if (await openListbox.isVisible({ timeout: 1000 }).catch(() => false)) {
      await this.page.keyboard.press('Escape').catch(() => {});
      await openListbox.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
    }
  }

  // Same "leftover UI blocks later clicks" pattern as closeAnyOpenListbox
  // above, but for a modal DIALOG (Ark UI's `[data-scope="dialog"]` shape —
  // e.g. RFIReviewPage's "Are you sure you want to approve RFI?" confirm
  // popup). Confirmed live 2026-08-27 (RFI single-session flow, QI's final
  // approve turn): a confirm popup left open from an earlier
  // interrupted/retried attempt (withRetry re-runs a turn from scratch on
  // failure, starting again from the "My Tasks" nav click, WITHOUT
  // checking whether the previous attempt left a dialog open) sat on top
  // of the entire page and blocked even that nav click — Playwright's
  // actionability log reported `<html>...intercepts pointer events` as the
  // interceptor, i.e. the modal's backdrop, not the dialog content itself.
  // Same root shape as dismissToastIfPresent's toast case, just for a
  // dialog instead. Safe to call speculatively even when nothing is open.
  async closeAnyOpenDialog() {
    const openDialog = this.page.locator('[data-scope="dialog"][data-part="content"], [role="dialog"]').first();
    if (await openDialog.isVisible({ timeout: 1000 }).catch(() => false)) {
      await this.page.keyboard.press('Escape').catch(() => {});
      await openDialog.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
    }
  }

  // Polls `check()` every `intervalMs`, capped at `timeoutMs` total, instead
  // of one single blocking wait/click with no explicit timeout — which
  // silently inherits playwright.config.js's global `actionTimeout`
  // (30000ms) underneath. Confirmed live: RFI's Work-Location-dependent
  // dropdowns (Work Area, Package, Activity, ...) can sit briefly
  // blocked/loading right after Work Location changes; a plain
  // trigger.click() + option.click() with no timeout, one after another,
  // each silently retrying against that 30s ceiling, is what made simple
  // Work Area selection feel like it was "waiting 30-60 seconds" even
  // though the real underlying wait needed was much shorter. Returns true
  // as soon as `check()` resolves truthy, false if the deadline passes
  // first — callers decide whether that's a real error.
  async pollUntil(check, { timeoutMs = 10000, intervalMs = 300 } = {}) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await check().catch(() => false)) return true;
      await this.page.waitForTimeout(intervalMs);
    }
    return false;
  }

  // Waits up to `timeoutMs` for a date input to be filled by the APP (e.g.
  // NC's Target Date for Closure, which the backend may derive from the
  // selected Defect Type). Returns the value it found, or '' if it stayed
  // empty — callers then fill it themselves.
  async waitForAutoFilledDate(input, timeoutMs = 5000) {
    let value = '';
    await this.pollUntil(async () => {
      value = (await input.inputValue()).trim();
      return value !== '';
    }, { timeoutMs });
    return value;
  }

  // Same "leftover UI blocks later clicks" pattern as closeAnyOpenListbox
  // above, but for a toast notification — confirmed live for NC: a toast
  // left open after an earlier action (e.g. CI's resubmit) can sit on top
  // of completely unrelated later elements (the NC tab, even the "My
  // Tasks" nav link) and "intercept pointer events," blocking every click
  // there until it's gone — Playwright's own actionability log showed the
  // target element itself was visible/enabled/stable throughout, with the
  // toast (or in one case the whole <html>, once its backdrop had grown)
  // reported as the actual interceptor. Ark UI toasts auto-dismiss on
  // their own after a timeout, but that can be longer than the gap between
  // one TC's submit and the next TC's navigation attempt. Safe to call
  // speculatively even when nothing is open (no-ops quickly).
  async dismissToastIfPresent() {
    const toast = this.page.locator('[data-scope="toast"][data-state="open"]').first();
    if (await toast.isVisible({ timeout: 1000 }).catch(() => false)) {
      const closeButton = toast.locator('button').first();
      if (await closeButton.isVisible({ timeout: 500 }).catch(() => false)) {
        await closeButton.click().catch(() => {});
      } else {
        await this.page.keyboard.press('Escape').catch(() => {});
      }
      await toast.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
    }
  }

  // Camera capture widget: a dashed "Use Camera" box (camera icon + label —
  // NOT a native file input) shared across NC's create/response/review
  // screens (and referenced, still-unautomated, in RFIReviewPage's own
  // header comment) — a generic app-wide component, hence living here
  // rather than duplicated per NC page object. Confirmed live via
  // tests/specs/inspection/00_inspect_nc_capture_photo.spec.js: clicking it opens a
  // real getUserMedia <video> preview with "Capture"/"Cancel" buttons (no
  // native file picker involved — playwright.config.js grants the 'camera'
  // permission and launches Chromium with
  // --use-fake-device-for-media-stream so this works headlessly/on CI
  // runners with no real webcam). Clicking "Capture" snapshots the video
  // straight into an attached thumbnail <img> with no separate
  // confirm/retake step — the video element itself disappears once
  // captured, which is what this waits on to know the attach landed.
  // `container` scopes the "Use Camera" lookup for pages that could have
  // more than one such widget (defaults to the whole page).
  async capturePhoto(container = this.page) {
    const useCameraTrigger = container.getByText('Use Camera', { exact: false }).first();
    await useCameraTrigger.waitFor({ state: 'visible', timeout: 10000 });
    await useCameraTrigger.click({ force: true });

    const video = this.page.locator('video').first();
    await video.waitFor({ state: 'visible', timeout: 10000 });
    // Confirmed live: clicking Capture the instant the <video> becomes
    // visible can silently no-op (the fake stream hasn't started rendering
    // frames yet) — the camera modal (and its full-viewport backdrop) then
    // stays open and blocks every later click on the page, surfacing much
    // later as a confusing "element intercepts pointer events" failure on
    // whatever's clicked next (e.g. Submit), not here. A short settle wait
    // avoids that in the common case.
    await this.page.waitForTimeout(1000);

    const captureButton = this.page.getByRole('button', { name: 'Capture', exact: true }).first();
    await captureButton.waitFor({ state: 'visible', timeout: 5000 });
    await captureButton.click();

    // One retry if the first click still didn't register (same failure
    // class as above), then a HARD wait — no swallowed .catch() — so a
    // genuinely stuck camera modal throws right here with a clear cause,
    // instead of a mystifying failure downstream.
    const closed = await video.waitFor({ state: 'hidden', timeout: 5000 }).then(() => true).catch(() => false);
    if (!closed) {
      await captureButton.click();
      await video.waitFor({ state: 'hidden', timeout: 10000 });
    }
    await this.page.waitForTimeout(300);
  }

  // "View Attachments" is the read-only gallery of photos captured by
  // EARLIER actors in the NC flow (e.g. QI's create-time photo, visible on
  // CI's response page; CI's response photo, visible on EE's review page).
  // Used to assert attachments actually propagate to the next responsible
  // person, not just that the capturing actor's own submit succeeded.
  // Scoped to the label's parent container (not a bare page-wide `img`
  // count) so it doesn't pick up unrelated chrome (header avatar, logo,
  // notification icon).
  async getAttachmentCount() {
    const label = this.page.getByText('View Attachments', { exact: false }).first();
    // NOT `label.isVisible({ timeout })` — confirmed live that isVisible()
    // does NOT poll despite accepting a timeout option; it's a single
    // immediate check. This label genuinely doesn't exist in the DOM yet
    // right when openFromPendingWithMe returns (a client-side SPA route
    // transition) — it renders in ~2s — so isVisible() at t=0 always read
    // false and this returned a false "0 attachments" even though the
    // photo was there and visible moments later. waitFor() is what
    // actually polls.
    // 25 s, not 10 (2026-10-21): with the onboarding suite's 3 parallel lanes the
    // review page renders slower, and a QI review read a false "0 attachments".
    const appeared = await label.waitFor({ state: 'visible', timeout: 25000 }).then(() => true).catch(() => false);
    if (!appeared) return 0;

    const container = label.locator('xpath=..');
    // Confirmed live: the attachment's blob-URL <img> can render a beat
    // after openRowByCode's networkidle wait already resolved (a
    // client-side SPA route transition, not a full page load) — a bare
    // one-shot count() read 0 even though the photo genuinely was there
    // and rendered correctly moments later. Poll briefly for the image
    // rather than counting once; a real "no attachment" case still
    // legitimately returns 0 after the timeout elapses.
    await container.locator('img').first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
    return await container.locator('img').count();
  }

  // RFI/NC version badge ("v1"/"v2"/"v3") shown in the header only once a
  // specific record is open (not on list/dashboard pages) — same badge on
  // both the review page (EE/QI) and the create/resubmit page (CI).
  // `expected` (optional) is the value the CALLER believes this should settle
  // on — when given, the badge is polled until it reads that, or the timeout
  // expires. It then returns whatever it ACTUALLY found either way.
  //
  // WHY, and why it cannot mask an app bug. This was a single read with no
  // retry, and it cost a failure on the first pulse-uat full chain
  // (2026-09-08): SM08's resubmit assertion got
  //
  //   version should bump on resubmit — Expected: "v2", Received: "v1"
  //
  // Two test-side causes are plausible and neither was excluded by a single
  // read: the badge simply had not re-rendered yet, or `.first()` resolved to
  // the PARENT RFI's own v1 badge while the child's was still mounting. The
  // comment on getVisibleCode() directly below describes that exact hazard —
  // "the deepest crumb can mount asynchronously slightly after the shallower
  // ones, so a position-based pick can resolve against a
  // temporarily-last-but-not-final element" — and the same reasoning applies to
  // a badge picked by position. It is also the same class of race already fixed
  // for the resubmit CODE assertion (framework doc §11: "reads once with no
  // retry. Now polls 3x").
  //
  // Polling toward an expected value is safe here precisely because the value
  // is still RETURNED rather than asserted: if the app genuinely never bumps
  // the version, this returns "v1" after the timeout and the caller's
  // expectation still fails. All it removes is the chance of failing on a badge
  // that was about to be right.
  async getVersionBadge({ expected = null, timeout = 15000 } = {}) {
    const badge = this.page.locator('text=/^v\\d+$/i').first();
    await badge.waitFor({ state: 'visible', timeout: 10000 });

    let value = (await badge.innerText()).trim();
    if (!expected) return value;

    const deadline = Date.now() + timeout;
    while (Date.now() < deadline && value.toLowerCase() !== String(expected).toLowerCase()) {
      await this.page.waitForTimeout(500);
      value = (await badge.innerText().catch(() => value)).trim();
    }
    return value;
  }

  // The record's UI-visible human-readable code (e.g.
  // "RFI-A-06c-BL01-CIV-528" / "NC-S-07b-300MW-BL02-CIV-22") — confirmed
  // live for RFI: it's the deepest breadcrumb crumb, alongside SEVERAL
  // other elements the app also marks aria-current="page" at shallower
  // breadcrumb levels ("My Tasks", "RFI"/"NC", "...Pending with
  // others/me") — an app rendering quirk, every ancestor crumb gets marked
  // current too, not just the deepest one.
  //
  // Matching by href EXACTLY EQUAL to the current page's path (not by
  // position via .first()/.last(), and not by a loose href substring) is
  // what actually works — confirmed live for RFI that BOTH .first() and
  // .last() are unreliable: the deepest crumb can mount asynchronously
  // slightly after the shallower ones, so a position-based pick can
  // resolve against a temporarily-last-but-not-final element while the DOM
  // is still settling. The current page's own path is unique and stable
  // the instant we're actually on it, sidestepping that race entirely.
  // MOBILE has no breadcrumb at all — the header renders a back chevron plus the
  // code instead (confirmed live 2026-09-01: a wind RFI created at a phone
  // viewport submitted fine and then died here, because
  // `a[aria-current="page"]` simply does not exist). So fall back to reading the
  // code out of the page itself.
  //
  // Read via textContent, NOT innerText: on mobile the header code is visually
  // TRUNCATED with a CSS ellipsis ("RFI-WTG-Khavda-KH 52-CIV-30…"). CSS
  // truncation does not change textContent, so the full string is still there —
  // but innerText is rendering-aware and can give back the clipped form.
  async getVisibleCode() {
    const path = new URL(this.page.url()).pathname;
    const crumb = this.page.locator(`a[aria-current="page"][href="${path}"]`);

    const gotCrumb = await crumb.waitFor({ state: 'visible', timeout: 10000 })
      .then(() => true).catch(() => false);
    if (gotCrumb) return (await crumb.innerText()).trim();

    const fromHeader = await this.page.evaluate(() => {
      // A record code looks like "RFI-<work location>-<work area>-<pkg>-<n>" or
      // "NC-...". Work locations contain hyphens and wind work areas contain a
      // SPACE, so the pattern has to allow both.
      const rx = /^(RFI|NC)-[A-Za-z0-9][A-Za-z0-9 ._/-]*\d$/;
      const seen = [];
      for (const el of document.querySelectorAll('h1,h2,h3,h4,p,span,div,a,button')) {
        if (el.children.length) continue;            // leaf nodes only
        const t = (el.textContent || '').trim();     // NOT innerText — see above
        if (t.length >= 10 && rx.test(t)) seen.push(t);
      }
      // Longest match wins: if any element does hold a clipped copy, the full
      // one is longer.
      seen.sort((a, b) => b.length - a.length);
      return seen[0] || null;
    });

    if (fromHeader) return fromHeader;

    throw new Error(
      `Could not read the record's visible code. No breadcrumb matched ` +
      `a[aria-current="page"][href="${path}"] (expected on mobile, which has no ` +
      `breadcrumb) and no element's textContent looked like an RFI/NC code either.`
    );
  }

  // ---- RFI checklist: images PER QUESTION (2026-11-02, pulse-qa) -------------
  // Measured (tests/specs/inspection/00_inspect_rfi_question_attachments): every
  // checklist question is its own collapsible block (data-scope=collapsible
  // data-part=root) holding exactly one "Use Camera" box - 16 on the Micro Pile
  // Checklist - on the CI's checklist AND on the EE / QI review screen. A
  // question takes several images; each thumbnail has its own "x" remove button
  // (no confirm popup). A resubmit KEEPS the images of the previous round until
  // they are removed. Reviewers see the same per-question images inline.
  //
  // Questions are found by that one-box rule and tagged data-auto-q="1..N" so a
  // caller can address question N; the tags are rewritten on every call, so they
  // never go stale after a re-render.
  async checklistImageCounts() {
    return this.page.evaluate(() => {
      const isBox = (n) => n.children.length === 0 && /use camera/i.test(n.textContent || '');
      const boxes = (el) => [...el.querySelectorAll('*')].filter(isBox).length;
      return [...document.querySelectorAll('body *')].filter(isBox).map((leaf, i) => {
        let q = leaf;
        while (q.parentElement && boxes(q.parentElement) === 1) q = q.parentElement;
        q.setAttribute('data-auto-q', String(i + 1));
        return q.querySelectorAll('img').length;
      });
    });
  }

  checklistQuestion(q) {
    return this.page.locator(`[data-auto-q="${q}"]`);
  }

  // Attaches `count` images to question q; returns its image count afterwards.
  async attachPhotosToQuestion(q, count) {
    for (let i = 0; i < count; i += 1) {
      const before = (await this.checklistImageCounts())[q - 1];
      await this.capturePhoto(this.checklistQuestion(q));
      // The thumbnail mounts a beat after the camera closes.
      for (let t = 0; t < 20 && (await this.checklistImageCounts())[q - 1] <= before; t += 1) {
        await this.page.waitForTimeout(500);
      }
    }
    return (await this.checklistImageCounts())[q - 1];
  }

  // Removes every image on question q with its thumbnail's "x"; returns what is left.
  async removePhotosFromQuestion(q) {
    for (let i = 0; i < 20 && (await this.checklistImageCounts())[q - 1] > 0; i += 1) {
      const before = (await this.checklistImageCounts())[q - 1];
      await this.checklistQuestion(q).locator('button:has(svg.lucide-x), [role="button"]:has(svg.lucide-x)').first()
        .click({ force: true });
      for (let t = 0; t < 10 && (await this.checklistImageCounts())[q - 1] >= before; t += 1) {
        await this.page.waitForTimeout(400);
      }
    }
    return (await this.checklistImageCounts())[q - 1];
  }

  // ---- RFI / NC create: the CR5 form (2026-11-02, pulse-qa) -----------------
  // docs/cr-drs-user-management-and-assignment-model.md §7. On the new model:
  //   * the cascade order is Work Location -> PACKAGE -> WORK AREA (it was
  //     Work Area -> Package), each list scoped by the creator's WAM;
  //   * then the creator PICKS the users in the flow - a creator who is part
  //     of the flow picks the other two (RFI as CI: EE + QI; NC as QI: CI + EE),
  //     anyone else picks all three (NC as PM: CI + EE + QI). The pickers stay
  //     disabled until Location / Package / Area are chosen, and offer the users
  //     WAM maps there, by NAME (short names like "2" exist - match exactly).
  // Both helpers adapt to the form they find, so the old-model environments
  // keep the old order and simply show no pickers.

  // True when Package renders above Work Area (the new order).
  async isPackageBeforeWorkArea(packageDropdown, workAreaDropdown) {
    await packageDropdown.waitFor({ state: 'visible', timeout: 15000 });
    const handle = await workAreaDropdown.elementHandle({ timeout: 15000 });
    return packageDropdown.evaluate((pkg, area) =>
      !!(pkg.compareDocumentPosition(area) & Node.DOCUMENT_POSITION_FOLLOWING), handle);
  }

  // assignees: { CI?, EE?, QI? } -> user names. Fills every picker the form
  // shows and returns what it picked; a picker the form shows with no name
  // given fails. The option is matched by its ACCESSIBLE NAME, exactly: its raw
  // text carries more than the shown name (2026-11-02 - an anchored hasText
  // regex on "CICRomdUser252" never matched the option showing just that).
  // `assignees: null` = leave the pickers alone on purpose (24 v2's draft
  // levels that stop before them). No existing caller passes null.
  // Reports whether the add-photo widget offers BOTH its camera capture
  // option and a device-upload option — confirmed live 2026-12-01 (app
  // owner): two buttons, "Use Camera" and "From Gallery", each with its own
  // icon, at every point in the app that accepts a photo (checklist item,
  // NC create/response, review). Scoped to `container` the same way
  // capturePhoto() is, so a caller can check one checklist question rather
  // than the whole page.
  async hasPhotoCaptureWidget(container = this.page) {
    const camera = await container.getByText('Use Camera', { exact: false }).first()
      .isVisible({ timeout: 10000 }).catch(() => false);
    const gallery = await container.getByText('From Gallery', { exact: false }).first()
      .isVisible({ timeout: 10000 }).catch(() => false);
    return { camera, gallery };
  }

  // The CIC -> EE -> QI step markers that replaced the old stage tiles
  // (app owner, confirmed live 2026-12-01, desktop AND mobile, RFI and NC
  // alike — see docs/app-owner-decisions-and-conventions.md §3.13). Three
  // boxes, one per role, each naming that step's assigned person. Reads
  // presence only (not per-box state/colour, which is cosmetic) — good
  // enough to prove the markers exist on a given screen.
  // NOT isVisible({timeout}) — confirmed elsewhere in this suite (and again
  // here, live) that it is a single immediate check despite accepting a
  // timeout, not a poll. The step-marker boxes can mount a beat after a
  // client-side route transition (openFromPendingWithMe), so a bare
  // isVisible() read `false` for a box that was genuinely there a moment
  // later. waitFor is what actually polls.
  async hasStepMarkers(container = this.page) {
    const check = async (locator) => locator.first().waitFor({ state: 'visible', timeout: 10000 }).then(() => true).catch(() => false);
    const cic = await check(container.getByText('CIC', { exact: false }));
    const ee = await check(container.getByText(/^\s*EE\s*$/));
    const qi = await check(container.getByText(/^\s*QI\s*$/));
    return { cic, ee, qi };
  }

  async selectAssignees(assignees = {}) {
    if (assignees === null) return {};
    const pickers = { CI: /^\s*Contractor Incharge/i, EE: /^\s*AGEL Execution Engineer/i, QI: /^\s*AGEL Quality Inspector/i };
    const picked = {};
    for (const [role, label] of Object.entries(pickers)) {
      const combo = this.page.getByRole('combobox', { name: label }).first();
      if (!(await combo.count())) continue;
      const name = assignees[role];
      if (!name) {
        throw new Error(`The form asks for a ${role} (${label.source}) but the data gives no assignees.${role}`);
      }
      await expect(combo, `${role} picker should enable once Location / Package / Area are chosen`).toBeEnabled({ timeout: 15000 });
      // RFICreatePage has its own (retrying) opener; the rest use BasePage's.
      const listbox = await (this._openDropdown ? this._openDropdown(combo) : this.openDropdown(combo));
      const option = listbox.getByRole('option', { name, exact: true }).first();
      await option.waitFor({ state: 'attached', timeout: 15000 })
        .catch(() => { throw new Error(`${role} picker does not offer "${name}" - is that user mapped (WAM) at this Location / Package / Area?`); });
      await option.scrollIntoViewIfNeeded().catch(() => {});
      await option.click();
      await this.page.waitForTimeout(300);
      const shown = await combo.evaluate((el) => el.value || el.innerText || '');
      if (!shown.includes(name)) throw new Error(`${role} picker shows "${shown}" after picking "${name}"`);
      picked[role] = name;
    }
    return picked;
  }
}

module.exports = { BasePage };
