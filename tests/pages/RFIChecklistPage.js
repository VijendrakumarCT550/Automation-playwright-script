const { BasePage } = require('./BasePage');

class RFIChecklistPage extends BasePage {
  constructor(page) {
    super(page);
    this.submitButton    = page.locator('button:has-text("Submit")').first();
    this.saveDraftButton = page.locator('button:has-text("Draft")').first();

    // Popup: <p>Are you sure you want to submit RFI?</p>
    //   Confirm: <button type="submit" form="rfi-form">Submit</button>
    //   Cancel:  <button type="button" class="...destructive...">Cancel</button>
    this.confirmPopup     = page.locator('[role="dialog"], [data-scope="dialog"][data-part="content"]')
      .filter({ hasText: /submit RFI/i }).first();
    // MUST be scoped to confirmPopup, not a bare page-level selector —
    // user-confirmed live: the underlying RFI create/checklist page has
    // its OWN "Submit" button at the bottom of the form (the one that
    // opens this very dialog), and `button[type="submit"][form="rfi-form"]`
    // unscoped can resolve to THAT button instead of the dialog's — it's
    // now covered by the dialog's own overlay and never becomes
    // clickable, so .click() silently retried against it for the full 30s
    // actionTimeout, timing out every time even with the real, clickable
    // "Submit" button sitting right there in the dialog. Role-based
    // (accessible name "Submit"), scoped to the dialog, is also more
    // robust than depending on the exact type/form attributes holding.
    this.confirmYesButton = this.confirmPopup.getByRole('button', { name: 'Submit' });
    this.confirmNoButton  = this.confirmPopup.getByRole('button', { name: 'Cancel' });

    // PDMS Link (app owner, 2026-12-09): new optional field, ONLY on this
    // (checklist/submit) page, not Page 1 - confirmed live via DOM inspection
    // (tests/specs/inspection/00_inspect_rfi_remark_pdms_link.spec.js). An
    // <input type="url">, placeholder "https://pdms.adani.com/…". Validation
    // TODAY is adani.com-domain-only (app owner correction, 2026-12-09) - an
    // https-only restriction is a planned FUTURE change, not yet shipped, so
    // callers must not assert on scheme, only on the domain.
    this.pdmsLinkInput = page.getByPlaceholder('https://pdms.adani.com/…');
  }

  // Fills the PDMS Link field. Does not submit or validate - callers decide
  // what to do next (Proceed/Submit and read whatever validation message
  // appears, or just carry a valid link through to submission).
  async fillPdmsLink(value) {
    await this.pdmsLinkInput.waitFor({ state: 'visible' });
    await this.pdmsLinkInput.click({ clickCount: 3 });
    await this.pdmsLinkInput.pressSequentially(value, { delay: 40 });
    await this.page.keyboard.press('Tab');
    await this.page.waitForTimeout(200);
  }

  // Any validation message currently shown for the PDMS Link field (its own
  // helper-text/error slot, or a toast) - '' if none found within the short
  // timeout. Read-only; never asserted to a specific wording here since the
  // exact copy is not yet confirmed live.
  async pdmsLinkValidationMessage() {
    const helperText = this.page.locator('[id$=":helper-text"], [data-part="error-text"]').filter({ hasText: /./ });
    const text = await helperText.first().innerText({ timeout: 3000 }).catch(() => '');
    if (text) return text.trim();
    const toast = await this.page.locator('[data-scope="toast"], [role="alert"]').first().innerText({ timeout: 2000 }).catch(() => '');
    return toast.trim();
  }

  // ---------------------------------------------------------------------
  // PER-ITEM PHOTO ATTACHMENTS (gap G-14)
  // ---------------------------------------------------------------------
  // Every RFI checklist item carries its own "Capture Photo" box, exactly like
  // NC's — the same `Use Camera` affordance BasePage.capturePhoto() drives, and
  // the same one RFIReviewPage.approve()'s error path already counts.
  //
  // CRUCIALLY, AND UNLIKE NC, THESE ARE OPTIONAL. RFIReviewPage records the
  // evidence: the app owner approved a checklist manually with "No photos
  // added" on every item, disproving an earlier inference that Submit was
  // no-oping because a photo was missing. So a spec here must never treat an
  // unfilled box as a failure — the point is what happens when a photo IS
  // attached, and whether it survives to the reviewers.
  //
  // HOW AN ATTACH IS OBSERVED — corrected 2026-09-11 from a live screenshot.
  //
  // The first version of this counted "Use Camera" boxes and expected the count
  // to DROP by one, reasoning that a filled item stops offering the control.
  // That is wrong, and the failure screenshot showed it plainly: after
  // capturing, item 1 rendered the thumbnail (with its own `x` remove button)
  // ALONGSIDE a still-present "Use Camera" box. The box persists because an item
  // accepts MORE THAN ONE photo — 16 boxes for 16 checklist items, before and
  // after.
  //
  // So the real signal is the IMAGE COUNT GOING UP. Box count is still read and
  // reported, because "16 boxes" is what proves the feature exists on this
  // checklist at all, but it is no longer the pass/fail signal.
  async countPhotoBoxes() {
    return this.page.getByText('Use Camera', { exact: false }).count().catch(() => 0);
  }

  // Images rendered inside the checklist region. Deliberately scoped to the
  // form, not the whole page: a bare `img` count picks up the header avatar,
  // the logo and the notification icon, which is the mistake
  // BasePage.getAttachmentCount()'s comment already calls out for NC.
  async countChecklistImages() {
    const scope = this.page.locator('form, [role="main"], main').first();
    const target = (await scope.count()) ? scope : this.page.locator('body');
    return target.locator('img:not([alt*="logo" i])').count().catch(() => 0);
  }

  // Attaches a photo to the FIRST checklist item offering a photo box.
  //
  // Returns both measurements so the caller can report the full picture and
  // assert on the one that actually means something:
  //   boxesBefore/boxesAfter   expected to be EQUAL — the box persists
  //   imagesBefore/imagesAfter expected to INCREASE — this is the real signal
  async attachPhotoToFirstItem() {
    const boxesBefore = await this.countPhotoBoxes();
    const imagesBefore = await this.countChecklistImages();
    if (!boxesBefore) {
      return { boxesBefore, boxesAfter: boxesBefore, imagesBefore, imagesAfter: imagesBefore, attached: false };
    }

    await this.capturePhoto();
    // The thumbnail mounts client-side a beat after the camera modal closes —
    // same re-render lag getAttachmentCount() polls for on the NC side.
    let imagesAfter = imagesBefore;
    for (let i = 0; i < 10 && imagesAfter <= imagesBefore; i++) {
      await this.page.waitForTimeout(500);
      imagesAfter = await this.countChecklistImages();
    }

    const boxesAfter = await this.countPhotoBoxes();
    return { boxesBefore, boxesAfter, imagesBefore, imagesAfter, attached: imagesAfter > imagesBefore };
  }

  // "Upload Documents *" (pulse-qa, 2026-11-03): some checklists - first seen on
  // "Canopy Erection with Sheeting after grouting" (IDT Civil - HT / LT Platform)
  // - require at least one document ("At least one document is required"), and
  // Submit silently does nothing without it. Mostly a PDF (app owner), so this
  // attaches tests/fixtures/sample-document.pdf. Only acts when the field is on
  // the page; returns whether it attached. The field's file input is the one
  // nearest the "Upload Documents" label (the photo boxes further down have
  // their own); without one it clicks the box and answers the file chooser.
  async attachRequiredDocument(filePath = require('path').resolve(__dirname, '../fixtures/sample-document.pdf')) {
    const label = this.page.getByText(/^\s*Upload Documents/i).first();
    if (!(await label.isVisible({ timeout: 1500 }).catch(() => false))) return false;
    const required = this.page.getByText(/at least one document is required/i).first();

    const input = label.locator('xpath=ancestor::*[.//input[@type="file"]][1]//input[@type="file"]').first();
    if (await input.count()) {
      await input.setInputFiles(filePath);
    } else {
      const box = label.locator('xpath=following::*[1]');
      const [chooser] = await Promise.all([
        this.page.waitForEvent('filechooser', { timeout: 10000 }),
        box.click(),
      ]);
      await chooser.setFiles(filePath);
    }
    await required.waitFor({ state: 'hidden', timeout: 15000 }).catch(() => {});
    if (await required.isVisible().catch(() => false)) {
      throw new Error('Attached the document but "At least one document is required" is still shown');
    }
    console.log(`  [checklist] attached ${require('path').basename(filePath)} to "Upload Documents"`);
    return true;
  }

  // ---------------------------------------------------------------------
  // "Inspection check not required" (DRS checkpoint Optional=ON; see
  // docs/rfi-checkpoint-types-and-review-scenarios.md). Confirmed live
  // (2026-12-11, pulse-test, "Canopy Erection with Sheeting after grouting"):
  // an Ark UI checkbox whose real <input type="checkbox"> is visually
  // hidden (1px clip-rect) — clicking it directly times out. Click the
  // [data-part="root"] label instead, same pattern RFIReviewPage's
  // raiseNcCheckbox() already uses. Only present when the checkpoint's
  // Optional setting is on; returns false (no-op) when it isn't on the page,
  // so a caller can call this unconditionally regardless of checkpoint type.
  // Ticking it DISABLES every Observation/question control on the page (they
  // stay rendered, not removed — confirmed live: the "Observation" count is
  // unchanged before/after, but the app owner's doc says "disabled").
  inspectionCheckNotRequiredCheckbox() {
    return this.page
      .locator('[data-scope="checkbox"][data-part="root"]')
      .filter({ hasText: /inspection check not required/i })
      .first();
  }

  async setInspectionCheckNotRequired(tick = true) {
    const box = this.inspectionCheckNotRequiredCheckbox();
    if (!(await box.isVisible({ timeout: 3000 }).catch(() => false))) return false;
    const state = await box.getAttribute('data-state').catch(() => null);
    const isChecked = state === 'checked';
    if (isChecked === tick) return true;
    await box.click({ timeout: 5000 });
    await this.page.waitForTimeout(300);
    return true;
  }

  async _dismissDialogIfOpen() {
    const dialog = this.page.locator('[data-scope="dialog"][data-state="open"]');
    if (await dialog.isVisible({ timeout: 1500 }).catch(() => false)) {
      await this.page.keyboard.press('Escape');
      await this.page.waitForTimeout(500);
    }
  }

  // Returns the number of observation inputs it filled, so a caller can assert
  // on it (or log it) rather than guessing. Third parameter is an options bag;
  // all 15 existing call sites pass only the two positional arguments, so their
  // behaviour is unchanged.
  async fillAllObservations(value = 'OK', incrementSuffix = false, { requireObservations = true } = {}) {
    // Dismiss any dialog that auto-opened on the checklist page
    await this._dismissDialogIfOpen();

    // Click the expand-all button (Lucide square-plus SVG icon, no text content)
    const plusBtn = this.page.locator('button:has(svg.lucide-square-plus)').first();
    if (await plusBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
      await plusBtn.click();
      await this.page.waitForTimeout(2000);
    } else {
      // Fallback: expand accordion items one by one.
      // Must use :not([data-disabled]) — disabled form-field dropdowns on page 2
      // also have data-state="closed" and would be clicked first otherwise.
      for (let attempt = 0; attempt < 30; attempt++) {
        const closed = this.page.locator('button[data-state="closed"]:not([data-disabled])').first();
        if (!await closed.isVisible({ timeout: 500 }).catch(() => false)) break;
        await closed.click();
        await this.page.waitForTimeout(300);
      }
    }

    // Observation inputs have label "Observation/Measured Value" with for/id linkage
    // (no placeholder attribute). getByLabel resolves the label→input association.
    const inputs = this.page.getByLabel('Observation/Measured Value');

    // `requireObservations: false` lets a checklist legitimately render ZERO
    // observation rows instead of failing on the 15s wait below.
    //
    // Added for WIND, where this is a live possibility rather than a
    // hypothetical: the Pre-Activity / Post-Activity bookend checkpoints (68 of
    // the 144 activity-master rows) offer only the checklist
    // "Documents and report information", and nothing has yet confirmed that it
    // has observation rows at all. Without this the wait would throw a bare
    // locator timeout, misattributing "this checklist has no inputs" as "the
    // page never loaded" — and the accordion expand-all above (located by
    // `svg.lucide-square-plus`, unverified against wind markup) would be
    // wrongly suspected first.
    //
    // Default stays true, so every existing caller keeps the strict behaviour
    // that a missing observation input is a real failure.
    if (requireObservations) {
      await inputs.first().waitFor({ state: 'visible', timeout: 15000 });
    } else {
      await inputs.first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
    }

    const count = await inputs.count();
    if (count === 0) {
      // Report it rather than passing silently — a checklist with no
      // observation rows is a fact the caller may want to assert on.
      console.log('  [RFIChecklistPage] this checklist rendered ZERO "Observation/Measured Value" inputs');
      return 0;
    }
    for (let i = 0; i < count; i++) {
      const input = inputs.nth(i);
      if (await input.isVisible().catch(() => false)) {
        await input.scrollIntoViewIfNeeded();
        const filledValue = incrementSuffix ? `${value} ${i + 1}` : value;
        // .fill() sets the whole value in one native operation (still fires
        // the input/change events React listens to) instead of simulating a
        // keystroke per character — same result, far faster across many
        // checkpoint questions. Also replaces the old text itself, so the
        // separate select-all click before it is no longer needed.
        await input.fill(filledValue);
        await this.page.keyboard.press('Tab');
      }
    }
    return count;
  }

  // ---- Answers per question (2026-11-03) -----------------------------------
  // For checks that only SOME answers change on a resubmit (21 / 23 v2): read
  // every observation input's current value, and set one question's answer
  // (clear + type) without touching the others. Same inputs, same order, as
  // fillAllObservations() above (one "Observation/Measured Value" per question).
  async _expandAllQuestions() {
    await this._dismissDialogIfOpen();
    const plusBtn = this.page.locator('button:has(svg.lucide-square-plus)').first();
    if (await plusBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
      await plusBtn.click();
      await this.page.waitForTimeout(2000);
    }
    await this.page.getByLabel('Observation/Measured Value').first().waitFor({ state: 'visible', timeout: 15000 });
  }

  async readObservationInputs() {
    await this._expandAllQuestions();
    const inputs = this.page.getByLabel('Observation/Measured Value');
    const values = [];
    for (let i = 0; i < await inputs.count(); i += 1) values.push(await inputs.nth(i).inputValue());
    return values;
  }

  // q is 1-based. fill() clears the old text first.
  async setObservation(q, text) {
    await this._expandAllQuestions();
    const input = this.page.getByLabel('Observation/Measured Value').nth(q - 1);
    await input.scrollIntoViewIfNeeded();
    await input.fill(text);
    await this.page.keyboard.press('Tab');
  }

  async clickSubmit() {
    await this.submitButton.waitFor({ state: 'visible' });
    await this.submitButton.click();
  }

  async confirmSubmit() {
    await this.confirmPopup.waitFor({ state: 'visible', timeout: 10000 });
    await this.confirmYesButton.click();
    // networkidle alone isn't a reliable "submit actually finished" signal —
    // confirmed via screenshot that the confirm button can still show its
    // loading spinner (mid-submit) after networkidle already resolved, so
    // the URL hadn't moved on yet. Wait for that explicitly.
    //
    // Two bugs fixed here (user-confirmed live: this let a resubmit that
    // never actually went through get recorded as successful, with the
    // version badge silently unchanged):
    //  1. The old check was `!url.includes('/create')` — true for the
    //     RESUBMIT flow from the very first instant, since /re-submit never
    //     contains "/create" at all. It never actually waited for anything
    //     on resubmit. Checking for arrival at /view (the real post-submit
    //     destination for BOTH create and resubmit, confirmed by
    //     createNewRfi's own id-extraction regex) is the correct, positive
    //     signal for either flow.
    //  2. The wait was wrapped in .catch(() => {}), silently swallowing a
    //     genuine failure — the exact false-positive class of bug already
    //     called out in RFIReviewPage._waitForPopupToClose's comments, just
    //     not applied here. Let a real timeout throw for real: the caller
    //     (resubmitRfi/createNewRfi) must NOT read a version badge or record
    //     success after a submit that never actually completed.
    //
    // Timeout widened 30s -> 60s — confirmed live: a resubmit can actually
    // succeed server-side (new child record created, visible pending with
    // EE) while still taking longer than 30s for the browser to redirect,
    // which threw a false failure here even though the real problem was
    // just "not patient enough," not a broken submit.
    await this.page.waitForURL(/\/rfi\/[a-f0-9-]+\/view/i, { timeout: 60000 });
    await this.page.waitForLoadState('networkidle');
  }

  // getVisibleCode is INHERITED from BasePage rather than duplicated here.
  //
  // The identical breadcrumb implementation used to exist in BOTH classes, which
  // meant the mobile fallback had to be written twice or — as actually happened —
  // only helped whichever copy the caller happened to go through. BasePage's
  // version documents the breadcrumb mechanics and the mobile fallback (mobile
  // renders no breadcrumb at all, and shows the code CSS-truncated in the header).

  async cancelSubmit() {
    await this.confirmPopup.waitFor({ state: 'visible', timeout: 10000 });
    await this.confirmNoButton.click();
  }

  async submitRFI() {
    await this.clickSubmit();
    await this.confirmSubmit();
  }
}

module.exports = RFIChecklistPage;
