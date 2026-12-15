const { BasePage } = require('./BasePage');

// Covers EE/QI's review of an NC on /my-tasks/nc/<uuid> — same URL as
// NCResponsePage (see its header comment). Unlike RFI, NC has only ONE
// reject mechanism (confirmed live by the app owner: "in NC we dont have
// multiple page rejection its only one page rejection") — a single "Select
// Inspection Status: OK / Not Ok" toggle, then a "Review" button (not
// "Submit" — that label is CI's, on the response page). QI's review page
// is confirmed identical in mechanics to EE's; both use this one class.
//
// Per app change: Capture Photo and an "I confirm that the check has been
// conducted for the entire Work Area" acknowledgement checkbox are now
// BOTH mandatory on every review — approve or reject alike. Remarks stay
// reject-only (unchanged).
class NCReviewPage extends BasePage {
  constructor(page) {
    super(page);

    this.okRadio    = page.getByRole('radio', { name: 'OK', exact: true });
    this.notOkRadio = page.getByRole('radio', { name: 'Not Ok' });
    // Same placeholder already confirmed for RFI's reject-remarks field —
    // a shared component reused app-wide, not guessed independently for NC.
    this.remarksInput  = page.getByPlaceholder('Type your comments here').first();
    // Newly mandatory (per app change), on BOTH approve and reject — "I
    // confirm that the check has been conducted for the entire Work Area."
    // BUG FOUND LIVE (user caught it via screenshots — see
    // project_nc_ack_checkbox_bug memory): force-clicking the native
    // <input type="checkbox"> directly (the getByRole('checkbox') target,
    // same approach that works for the OK/Not-Ok radios) did NOT actually
    // toggle it — the box stayed visually unchecked and Review submission
    // was silently blocked by client-side validation, while
    // _waitForReviewToComplete's swallowed timeout let the caller think it
    // succeeded anyway. This app's checkbox anatomy (Zag.js) is root(a
    // <label for="...">) > control (visible box) + hiddenInput as
    // SIBLINGS — clicking the ROOT LABEL is what actually works (confirmed
    // live: input.checked false->true, data-state unchecked->checked), and
    // needs no force since the label itself is genuinely visible/clickable,
    // unlike the radios' bare hidden input.
    this.acknowledgeCheckbox = page.locator('[data-scope="checkbox"][data-part="root"]')
      .filter({ hasText: /entire Work Area/i });
    this.reviewButton  = page.getByRole('button', { name: 'Review' }).first();
  }

  async goto(ncId) {
    await this.page.goto(`${process.env.BASE_URL}/my-tasks/nc/${ncId}`);
    await this.page.waitForLoadState('networkidle');
  }

  // Clicks the acknowledgement checkbox and verifies it actually toggled
  // (via the root's data-state attribute) before returning — so a future
  // regression of the bug documented above fails loudly right here, not
  // silently 20s later at _waitForReviewToComplete.
  async checkAcknowledgement() {
    await this.acknowledgeCheckbox.click();
    const state = await this.acknowledgeCheckbox.getAttribute('data-state').catch(() => null);
    if (state !== 'checked') {
      throw new Error(`Acknowledgement checkbox did not toggle to checked (data-state="${state}")`);
    }
  }

  async confirmIfPopup() {
    const popup = this.page.getByRole('dialog').filter({ hasText: /sure/i }).first();
    if (await popup.isVisible({ timeout: 5000 }).catch(() => false)) {
      await popup.getByRole('button', { name: /review|submit|yes|confirm/i }).first().click();
    }
  }

  // BUG FOUND LIVE: this used to swallow the "Review button never hides"
  // timeout with a bare .catch(() => {}), treating a BLOCKED submission
  // (client-side validation error, e.g. the ack-checkbox bug above) as
  // silent success — the caller (nc-flow-turns.js) would then advance the
  // tracker past this step even though the record was never actually
  // reviewed. Now throws for real when the button never hides, so a
  // genuine failure surfaces as a failed TC with a diagnosable reason
  // instead of corrupting tracker state.
  async _waitForReviewToComplete() {
    const submitted = await this.reviewButton.waitFor({ state: 'hidden', timeout: 20000 })
      .then(() => true).catch(() => false);
    if (!submitted) {
      const errorText = await this.page.locator('text=/required|error/i').first().innerText().catch(() => null);
      throw new Error(
        `NC review did not submit — Review button still visible 20s after clicking.`
        + (errorText ? ` Possible cause: "${errorText}"` : '')
      );
    }
    await this.page.waitForLoadState('networkidle');
    await this.page.waitForTimeout(3000);
  }

  // Captures the review's mandatory photo AND VERIFIES IT ATTACHED.
  //
  // BasePage.capturePhoto() returns as soon as the camera modal closes, which
  // is not the same as a photo having been attached — its own comments record
  // that the Capture click can silently no-op on a stream that has not started
  // rendering frames. When that happens here the failure surfaces 20s later as
  // "_waitForReviewToComplete: Review button still visible", with the app's
  // unhelpful "(* Required fields)" as the only clue.
  //
  // CAUGHT LIVE 2026-09-15 on QI's approval of a linked NC. An image COUNT
  // delta is the check rather than a scoped thumbnail lookup, because this page
  // renders the reviewer's own box alongside the propagated "View Attachments"
  // gallery and a page-level delta is unambiguous either way.
  async _capturePhotoVerified({ attempts = 3 } = {}) {
    let lastError = null;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const before = await this.page.locator('img').count().catch(() => 0);
      await this.capturePhoto().catch((err) => { lastError = err; });
      await this.page.waitForTimeout(500);
      const after = await this.page.locator('img').count().catch(() => 0);
      if (after > before) return;
    }
    throw new Error(
      `NC review: the mandatory Capture Photo never attached after ${attempts} attempts ` +
      `(the page's image count did not increase). Review would be silently blocked and ` +
      `report only "(* Required fields)".` +
      (lastError ? ` Last camera error: ${String(lastError.message).split(/\r?\n/)[0]}` : '')
    );
  }

  // Selects an OK / Not Ok radio and verifies it took.
  //
  // App change 2026-09-24: QI's NC review now opens with OK ALREADY CHECKED,
  // and its hidden <input> then refuses even a force-click ("Element is not
  // visible"). So: skip when already checked; otherwise try the force-click
  // (the long-standing path, the real <input> is covered by a styled sibling),
  // and fall back to clicking the visible element the input's aria-labelledby
  // names.
  async _selectRadio(radio) {
    if (await radio.isChecked().catch(() => false)) return;

    const clicked = await radio.click({ force: true, timeout: 5000 })
      .then(() => true).catch(() => false);
    if (!clicked) {
      const labelledBy = await radio.getAttribute('aria-labelledby').catch(() => null);
      const id = labelledBy && labelledBy.split(/\s+/)[0];
      if (!id) throw new Error('NC review radio could not be clicked and has no aria-labelledby to fall back to');
      await this.page.locator(`[id="${id}"]`).click();
    }

    if (!(await radio.isChecked().catch(() => false))) {
      throw new Error('NC review radio did not become checked after clicking');
    }
  }

  async approve() {
    // OK may already be pre-selected — see _selectRadio.
    await this._selectRadio(this.okRadio);
    // Capture Photo + the acknowledgement checkbox are both newly
    // mandatory on approve, not just reject.
    await this._capturePhotoVerified();
    await this.checkAcknowledgement();
    await this.reviewButton.click();
    await this.confirmIfPopup();
    await this._waitForReviewToComplete();
  }

  async reject(remarks) {
    await this._selectRadio(this.notOkRadio);
    await this.remarksInput.waitFor({ state: 'visible', timeout: 5000 });
    await this.remarksInput.fill(remarks);
    // Capture Photo + acknowledgement checkbox are mandatory here too —
    // same as approve() (see there for the "not yet live-confirmed"
    // caveat on acknowledgeCheckbox's selector), and verified for the same
    // reason (see _capturePhotoVerified).
    await this._capturePhotoVerified();
    await this.checkAcknowledgement();
    await this.reviewButton.click();
    await this.confirmIfPopup();
    await this._waitForReviewToComplete();
  }

  // NC PRIOR-HISTORY (app owner, confirmed live 2026-12-01): ONLY the CI's
  // Root Cause / Corrective Action responses carry history — NC's own form
  // fields (Work Location/Area/Package/Defect Type/...) can never change
  // after creation, so there is nothing to track there. A rejected-then-
  // responded-again NC shows a "View all responses (n)" link below the
  // current EE/QI verdict cards; expanding it lists older responses newest
  // first, each tagged "V<n> · Rejected by <role>" with its timestamp, root
  // cause, corrective actions and photos.
  responseHistoryLink() {
    return this.page.getByText(/view all responses|hide responses/i).first();
  }

  async openResponseHistory() {
    const link = this.responseHistoryLink();
    await link.waitFor({ state: 'visible', timeout: 15000 });
    await link.click();
    await this.page.waitForTimeout(500);
    return (await this.page.locator('body').innerText()).trim();
  }
}

module.exports = NCReviewPage;
