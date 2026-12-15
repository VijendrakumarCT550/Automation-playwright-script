const { expect } = require('@playwright/test');
const UserManagementVendorPage = require('./UserManagementVendorPage');

// PULSE -> USER ASSIGNMENTS in the USER MANAGEMENT app (auth-mgmt-<env>): where
// a Pulse role is granted to a user at a place, since the CR set of 2026-10-27
// (docs/cr-drs-user-management-and-assignment-model.md, CR2-CR4). Same host and
// login as Vendors/Users, so this extends UserManagementVendorPage for login().
//
// REWORKED 2026-11-23 (round 34 inspection, drs-dev): the screen moved from
// Role | Place | Users columns to a per-USER list + modal:
//   * /pulse/user-assignments: stat cards (Total/Active/Inactive/With a
//     role/No role), a Name/Email search box, and a table Name | Email | Type |
//     Roles | Places | Status. Clicking a row opens a dialog for THAT user:
//       - "ROLES HELD": "No Pulse role yet", or one block per role held, each a
//         <p> role name followed by one button per place it is held at (text
//         "Cluster › Site › Work location", joined with " › "). Clicking a
//         place button loads it into "Assign a role" below, pre-filled, to
//         edit its exclusions or remove it.
//       - "Assign a role": a Role combobox. The role options are filtered by
//         the TARGET user's type/vendor category (AGEL: every role except
//         Contractor Incharge/Contractor Manager; a vendor: only the roles its
//         vendor's category allows - Service Contractor: CI/CM; Third-Party
//         Inspection Agency: EE/EL/QI/QL; Testing Agency: QI only), AND by
//         what the logged-in account itself may grant (round 34: even the
//         User Management "Admin" login was never offered Admin/Super Admin
//         for an AGEL target - see docs/cr-drs-user-management-and-assignment-
//         model.md, kept as a documented failing case, not worked around).
//         Picking a role reveals the place cascade the role needs (Cluster
//         Admin: Cluster; Site Admin/Site Head: + Site; Plot Admin/Project
//         Manager/CI/CM/EE/EL/QI/QL: + Work location; Management User: + Work
//         area). Once the deepest level is filled, a place CARD appears
//         (heading = that level's bare value, e.g. "A-06c", NOT the full
//         path), with an "Added" badge, a per-package "Exclude work areas"
//         combobox (package roles only) and "Remove from this place". Save is
//         enabled as soon as the chain is complete, even with nothing
//         excluded - the per-role-per-place Save commits just that card. A
//         second role/place can be staged in the SAME session ("Pick another
//         place to add it below").
//
//         TWO DIFFERENT THINGS live under that one "stage more before Save"
//         door, and only one of them is safe:
//           * a SECOND ROLE staged alongside an incomplete one - the app
//             owner's reported bug (an incomplete second role/place can still
//             be Saved and the API then fails), a client-side validation gap.
//             This page object never does that: addPlace()'s own
//             open -> pick role -> fill one place -> Save -> close shape is
//             still how a role is granted on its own.
//           * SEVERAL COMPLETE PLACES under the ONE role just picked, sharing
//             everything above the level that varies (confirmed live
//             2026-11-26: Work Location takes multiple selections and stages
//             one card per value, nothing ever left incomplete) - this IS
//             safe, and addPlacesBatch()/selectMultipleOptions() below do
//             exactly that, for a real speed-up over one Save per place.
//   * Comboboxes open from their "Toggle suggestions" trigger button, same
//     Ark/Zag combobox family as before. getByRole('option'/'listbox') does
//     not resolve inside the open dialog (it hides the rest of the page from
//     the accessibility tree, and the listbox is portalled outside it), so
//     every option is matched by CSS ([role="option"]:visible).
class UserAssignmentsPage extends UserManagementVendorPage {
  async goto() {
    await this.page.goto(this.url('/pulse/user-assignments'));
    await this.page.getByRole('columnheader', { name: 'Email', exact: true }).waitFor({ state: 'visible', timeout: 60000 });
  }

  get searchBox() { return this.page.getByRole('textbox', { name: /search/i }); }

  get modal() { return this.page.getByRole('dialog').first(); }

  // The table row for `email` (after a search), as { name, email, type, roles,
  // places, status }, or null. `roles`/`places` are the table's own summary
  // text (e.g. "Cluster Admin\nExecution Lead\n+1") - readRolesHeld() is the
  // exact source once the modal is open.
  async findRow(email) {
    await this.goto();
    await this.searchBox.fill(email);
    await this.page.waitForTimeout(1200);
    const row = this.page.getByRole('row').filter({ hasText: email }).first();
    if (!(await row.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false))) return null;
    const cells = (await row.getByRole('gridcell').allInnerTexts()).map((t) => t.trim());
    return { name: cells[0], email: cells[1], type: cells[2], roles: cells[3], places: cells[4], status: cells[5] };
  }

  // Opens the user's own modal (search + click their row). Throws if the row
  // never appears (not listed, or filtered out - e.g. Inactive, spec 71).
  async openUser(email) {
    await this.goto();
    await this.searchBox.fill(email);
    await this.page.waitForTimeout(1200);
    const row = this.page.getByRole('row').filter({ hasText: email }).first();
    if (!(await row.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false))) {
      throw new Error(`${email} is not listed in User Assignments (not found by search)`);
    }
    await row.click();
    await this.modal.waitFor({ state: 'visible', timeout: 15000 });
    return this.modal;
  }

  async closeModal() {
    const modal = this.modal;
    if (!(await modal.isVisible().catch(() => false))) return;
    await this.page.keyboard.press('Escape').catch(() => {});
    await modal.getByRole('button', { name: 'Close' }).click({ timeout: 5000 }).catch(() => {});
    await modal.waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {});
  }

  // ---- ROLES HELD -------------------------------------------------------
  // { [roleName]: ['Gujarat', 'Rajasthan › Baiya › Baiya-600 MW', ...] }; {}
  // when the modal says "No Pulse role yet".
  async readRolesHeld() {
    await expect(this.modal, 'a user modal should be open before reading Roles held - call openUser() first').toBeVisible({ timeout: 10000 });
    const label = this.modal.getByText('Roles held', { exact: true }).first();
    const section = label.locator('xpath=..');
    if (await section.getByText('No Pulse role yet', { exact: true }).isVisible().catch(() => false)) return {};
    return section.evaluate((el) => {
      const out = {};
      el.querySelectorAll(':scope > div > div').forEach((block) => {
        const p = block.querySelector('p');
        if (!p) return;
        out[p.textContent.trim()] = [...block.querySelectorAll('button')].map((b) => b.textContent.trim());
      });
      return out;
    });
  }

  // Clicks the Nth place button under `role`'s block (for building up a
  // {role: [place,...]} click target); used internally by openHeldPlace.
  async clickHeldPlace(role, index) {
    const roleBlock = this.modal.locator(`xpath=.//p[normalize-space(.)="${role}"]/parent::div`).first();
    await roleBlock.getByRole('button').nth(index).click({ timeout: 10000 });
    await this.page.waitForTimeout(800);
  }

  // Loads an ALREADY-HELD role+place into "Assign a role" (to edit its
  // exclusions or remove it). `place` is the usual {cluster, site,
  // workLocation} object. Returns the card's bare leaf label (e.g. "A-06c"),
  // the same label a freshly staged card uses. Throws if not currently held.
  async openHeldPlace(role, place) {
    const held = await this.readRolesHeld();
    const wanted = formatPlace(place);
    const list = held[role] || [];
    const index = list.findIndex((p) => placeMatches(p, place));
    if (index === -1) {
      throw new Error(`${role} does not currently hold "${wanted || '(full access)'}" (holds: ${list.join(', ') || 'nothing'})`);
    }
    await this.clickHeldPlace(role, index);
    return leafOf(list[index]);
  }

  // ---- ASSIGN A ROLE: picking a role, filling the place chain -----------

  roleInput() { return this.modal.locator('input[placeholder="Select role"]'); }

  async openRoleDropdown() {
    const input = this.roleInput();
    if ((await input.getAttribute('aria-expanded')) !== 'true') {
      await input.locator('xpath=ancestor::button[@data-part="trigger"][1]').click({ timeout: 10000 });
    }
    await expect(input, 'the Role list should open').toHaveAttribute('aria-expanded', 'true', { timeout: 10000 });
  }

  // Opens the Role dropdown and returns its visible options, WITHOUT picking
  // one (leaves it open).
  async roleOptions() {
    await this.openRoleDropdown();
    return (await this.page.locator('[role="option"]:visible').allInnerTexts()).map((t) => t.trim()).filter(Boolean);
  }

  // Picks `role`. Throws (err.notOffered = true) if it is not in the list -
  // either the target user's type doesn't allow it, or (Admin / Super Admin,
  // round 34) this login may not grant it at all.
  async pickRole(role) {
    const offered = await this.roleOptions();
    const escaped = role.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const option = this.page.locator('[role="option"]:visible').filter({ hasText: new RegExp(`^\\s*${escaped}\\s*$`) }).first();
    if (!(await option.waitFor({ state: 'visible', timeout: 8000 }).then(() => true).catch(() => false))) {
      await this.page.keyboard.press('Escape').catch(() => {});
      const err = new Error(`"${role}" is not offered in the Role dropdown (offers: ${offered.join(', ') || 'nothing'})`);
      err.notOffered = true;
      throw err;
    }
    await option.click();
    await this.page.waitForTimeout(800);
  }

  // Fills whichever of Cluster / Site / Work location / Work area the
  // currently-picked role shows, stopping once a value is missing or a field
  // doesn't exist (the role's own depth - see the class comment).
  async fillPlaceChain({ cluster, site, workLocation, workArea } = {}) {
    for (const [placeholder, value] of [
      ['Select cluster', cluster], ['Select site', site], ['Select work location', workLocation], ['Select work area', workArea],
    ]) {
      if (!value) break;
      const input = this.modal.locator(`input[placeholder="${placeholder}"]`).first();
      if (!(await input.count())) break; // this role's place doesn't go this deep
      await expect(input, `"${placeholder}" should be enabled`).toBeEnabled({ timeout: 10000 });
      await input.locator('xpath=ancestor::button[@data-part="trigger"][1]').click({ timeout: 10000 });
      const escaped = String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const option = this.page.locator('[role="option"]:visible').filter({ hasText: new RegExp(`^\\s*${escaped}\\s*$`) }).first();
      if (!(await option.waitFor({ state: 'visible', timeout: 10000 }).then(() => true).catch(() => false))) {
        await this.page.keyboard.press('Escape').catch(() => {});
        throw new Error(`${placeholder.replace('Select ', '')} has no option "${value}"`);
      }
      await option.click();
      await this.page.waitForTimeout(800);
    }
  }

  // The staged/opened place-card, found by its bare leaf label (the heading a
  // fresh stage OR an opened held place both render - round 34, finding E1).
  placeCard(label) {
    const escaped = String(label).replace(/"/g, '\\"');
    return this.modal.locator(`xpath=.//p[normalize-space(.)="${escaped}"]/following-sibling::div[1]`).first();
  }

  // The DIV that directly contains a <p> named `pkg` inside `card` (ported
  // from the pre-2026-11-23 page object - same DOM shape, just rescoped).
  cardPackage(card, pkg) {
    return card.locator(`xpath=.//div[p[normalize-space(.)="${pkg}"]]`).first();
  }

  cardChips(card, pkg) {
    return this.cardPackage(card, pkg).locator('[data-part="root"] div:has(> svg.lucide-x)');
  }

  // Every option of `list`, scrolled to its end (long lists render lazily).
  async listOptionTexts(list) {
    const options = list.locator('[role="option"]');
    await options.first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
    const seen = new Set();
    for (let i = 0; i < 40; i += 1) {
      for (const t of await options.allInnerTexts()) {
        const text = t.replace(/\s*✓\s*$/, '').trim();
        if (text && !/^Select All\b/i.test(text)) seen.add(text);
      }
      const atEnd = await options.first().evaluate((el) => {
        let box = el.parentElement;
        while (box && !(box.scrollHeight > box.clientHeight + 2)) box = box.parentElement;
        if (!box) return true;
        const before = box.scrollTop;
        box.scrollTop = box.scrollHeight;
        return box.scrollTop === before;
      }).catch(() => true);
      if (atEnd) break;
      await this.page.waitForTimeout(300);
    }
    return [...seen];
  }

  // Opens `pkg`'s list on the card and returns THAT list.
  async openCardList(card, pkg) {
    const input = this.cardPackage(card, pkg).locator('input[data-part="input"]');
    if ((await input.getAttribute('aria-expanded')) !== 'true') {
      await this.cardPackage(card, pkg).locator('button[data-part="trigger"]').click({ timeout: 15000 });
    }
    await expect(input, `${pkg} list should open`).toHaveAttribute('aria-expanded', 'true', { timeout: 10000 });
    const list = this.page.locator(`[id="${await input.getAttribute('aria-controls')}"]`);
    await list.locator('[role="option"]').first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
    return list;
  }

  // { all, excluded } for `pkg` on the card at `label`. The chip list can
  // still be populating right after a place card opens (found live
  // 2026-11-24: a chip read immediately after openHeldPlace() came back
  // short, computing a toChange that then couldn't find its own chip to
  // click) - read twice, 400ms apart, and keep the later read once it agrees
  // with itself (count stops changing), up to 3 tries.
  async readExclusions(label, pkg) {
    const card = this.placeCard(label);
    await expect(this.cardPackage(card, pkg), `${label} should show a ${pkg} section`).toBeVisible({ timeout: 15000 });
    let excluded = (await this.cardChips(card, pkg).allInnerTexts()).map((t) => t.trim()).filter(Boolean);
    for (let i = 0; i < 3; i += 1) {
      await this.page.waitForTimeout(400);
      const again = (await this.cardChips(card, pkg).allInnerTexts()).map((t) => t.trim()).filter(Boolean);
      if (again.length === excluded.length) { excluded = again; break; }
      excluded = again;
    }
    const offered = await this.listOptionTexts(await this.openCardList(card, pkg));
    await this.page.keyboard.press('Escape').catch(() => {});
    return { all: [...new Set([...excluded, ...offered])], excluded };
  }

  // Makes each of `areas` excluded (want=true) or included again (want=false)
  // on the card at `label`. areas='ALL' means every Work Area of the package.
  // Returns the areas changed; the caller calls save().
  async setExclusions(label, pkg, areas, want) {
    const card = this.placeCard(label);
    const before = await this.readExclusions(label, pkg);
    const target = areas === 'ALL' ? before.all : areas;
    const missing = target.filter((a) => !before.all.includes(a));
    if (missing.length) throw new Error(`${label}'s ${pkg} exclude list offers no ${missing.join(', ')} (offers ${before.all.length})`);
    const toChange = target.filter((a) => before.excluded.includes(a) !== want);
    if (areas === 'ALL' && want && toChange.length) {
      const list = await this.openCardList(card, pkg);
      await list.locator('[role="button"]').filter({ hasText: /^\s*Select All\s*\(\d+\)\s*$/ }).first().click({ timeout: 10000 });
      await this.page.waitForTimeout(500);
      await this.page.keyboard.press('Escape').catch(() => {});
      return toChange;
    }
    let listboxOpened = false;
    for (const area of toChange) {
      if (want) {
        const list = await this.openCardList(card, pkg);
        listboxOpened = true;
        await this.cardPackage(card, pkg).locator('input[data-part="input"]').fill(area);
        const option = list.locator('[role="option"]').filter({ hasText: new RegExp(`^\\s*${area}\\W*$`) }).first();
        await option.waitFor({ state: 'visible', timeout: 10000 });
        await option.click({ timeout: 10000 });
      } else {
        // Un-excluding removes a chip directly - no dropdown is ever opened,
        // so there is nothing for a trailing Escape (below) to close. Pressing
        // it anyway lands on the modal itself and closes the WHOLE dialog
        // (found live, reproducibly, 2026-11-24: every want=false batch lost
        // its staged changes and crashed the next Save click on a detached
        // button). listboxOpened tracks whether Escape is actually needed.
        // Re-locating on each retry (rather than one .click({timeout}) call)
        // survives the chip list re-rendering mid-removal, which a stale
        // handle from before the re-render cannot.
        const chipX = () => this.cardChips(card, pkg).filter({ hasText: new RegExp(`^\\s*${area}\\s*$`) }).first().locator('svg.lucide-x');
        let removed = false;
        let lastErr;
        for (let attempt = 0; attempt < 3 && !removed; attempt += 1) {
          try {
            await chipX().click({ timeout: 8000 });
            removed = true;
          } catch (e) {
            lastErr = e;
            await this.page.waitForTimeout(500);
          }
        }
        if (!removed) throw lastErr;
      }
      await this.page.waitForTimeout(300);
    }
    if (listboxOpened) await this.page.keyboard.press('Escape').catch(() => {});
    return toChange;
  }

  // Selects EVERY value in `values` on the deepest-varying field (Work
  // Location, for every place shape the current plan uses) before closing -
  // app owner confirmed live (2026-11-26) this field takes multiple
  // selections and stages one place CARD per value, all committed by a
  // single Save. Does not pick a role or fill Cluster/Site - fillPlaceChain
  // (or the caller) does that first; this only fills the one field that
  // varies across a batch of places sharing everything above it.
  async selectMultipleOptions(placeholder, values) {
    const input = this.modal.locator(`input[placeholder="${placeholder}"]`).first();
    await expect(input, `"${placeholder}" should be enabled`).toBeEnabled({ timeout: 10000 });
    const trigger = input.locator('xpath=ancestor::button[@data-part="trigger"][1]');
    await trigger.click({ timeout: 10000 });
    for (const value of values) {
      const escaped = String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const option = this.page.locator('[role="option"]:visible').filter({ hasText: new RegExp(`^\\s*${escaped}\\s*$`) }).first();
      if (!(await option.waitFor({ state: 'visible', timeout: 10000 }).then(() => true).catch(() => false))) {
        await this.page.keyboard.press('Escape').catch(() => {});
        throw new Error(`${placeholder.replace('Select ', '')} has no option "${value}"`);
      }
      const already = (await option.getAttribute('data-state').catch(() => null)) === 'checked'
        || (await option.getAttribute('aria-selected').catch(() => null)) === 'true';
      if (!already) {
        // Selecting a value here can fire its own backend call. Wait for
        // that response, not just a fixed timeout, falling back to the
        // timeout if nothing fires (some selections are client-side only).
        const response = this.page.waitForResponse((r) => r.request().method() !== 'GET'
          && r.url().startsWith(this.baseUrl) && !/\/(auth|login|query)\//i.test(r.url()), { timeout: 5000 }).catch(() => null);
        await option.click();
        await Promise.race([response, this.page.waitForTimeout(1500)]);
      }
      await this.page.waitForTimeout(400);
      // Reopen if this picker auto-closes after each selection (covers both
      // a true multi-select that stays open and one that doesn't).
      if ((await input.getAttribute('aria-expanded')) !== 'true') await trigger.click({ timeout: 10000 });
    }
    // Only press Escape if the picker is STILL open (round 36, live:
    // reproduced on CICR/CMCR at random positions in a longer batch, with the
    // whole User Assignments modal gone by the time the place card's own
    // wait timed out). An unconditional Escape here is the exact bug
    // setExclusions's own comment already documents for the un-exclude path
    // (2026-11-24): once the picker has auto-closed on its own, Escape has
    // nothing left to close but the dialog itself, silently discarding every
    // staged place. `already` tracks whether the LAST value even needed a
    // click (a redundant re-select of an already-checked value never reopens
    // the picker), so this checks the live DOM state instead of assuming.
    if ((await input.getAttribute('aria-expanded').catch(() => null)) === 'true') {
      await this.page.keyboard.press('Escape').catch(() => {});
    }
    await this.page.waitForTimeout(300);
  }

  // Stages MULTIPLE places under the currently-picked role in ONE session,
  // for places that share Cluster/Site and differ only by Work Location (the
  // shape every current plan entry uses) - confirmed live 2026-11-26 that
  // Work Location takes multiple selections, producing one card per value,
  // and a SINGLE Save commits all of them. This is a different, SAFE thing
  // from the "second role staged in one session" bug addPlace()'s own
  // comment documents below: that was about an INCOMPLETE second role/place
  // passing client-side validation it shouldn't; this stages several
  // COMPLETE places under the one role already picked, with nothing left
  // incomplete at any point. Throws if the places don't actually share
  // Cluster/Site or any of them goes to Work Area depth (batch those with
  // addPlace() instead - one at a time, as before). Returns [{ place, label
  // }] in the same order as `places`. Does not Save - the caller does that
  // once, for the whole batch.
  async addPlacesBatch(places) {
    const [first, ...rest] = places;
    for (const p of rest) {
      if (p.cluster !== first.cluster || p.site !== first.site || p.workArea || first.workArea) {
        throw new Error('addPlacesBatch: every place must share Cluster/Site and have no Work Area - batch those individually with addPlace()');
      }
    }
    await this.fillPlaceChain({ cluster: first.cluster, site: first.site });
    const workLocations = places.map((p) => p.workLocation).filter(Boolean);
    if (workLocations.length) await this.selectMultipleOptions('Select work location', workLocations);
    // Every place in this batch shares Cluster/Site, so there is at most ONE possible stray
    // ancestor pair to clean (the bare Cluster and Cluster+Site levels) — same bug as addPlace()
    // documents on its own removeStrayAncestorCards() call, just computed once for the whole
    // shared prefix instead of per place.
    if (workLocations.length) await this.removeStrayAncestorCards([first.cluster, first.site, workLocations[0]]);
    else await this.removeStrayAncestorCards([first.cluster, first.site]);
    // Closing the picker (selectMultipleOptions's own Escape/blur) and the
    // cards actually rendering are two separate renders - round 36, live:
    // one card missing at a RANDOM role/position in an otherwise-clean batch
    // run, never the same one twice, which is a render race rather than a
    // logic bug. A short settle here, plus a longer per-card wait below,
    // covers it without masking a genuine failure (nothing here assumes
    // success - a card that never appears still times out and fails).
    await this.page.waitForTimeout(600);

    const out = [];
    for (const place of places) {
      const label = place.workLocation || place.site || place.cluster;
      const card = this.placeCard(label);
      await expect(card, `a place card for "${label}" should appear`).toBeVisible({ timeout: 20000 });
      await expect(card.getByText('Added', { exact: true }), `${label} should be staged with "Added"`).toBeVisible({ timeout: 10000 });

      let toExclude = place.exclude || {};
      if (place.only) {
        toExclude = {};
        for (const pkg of ['Civil', 'Electrical', 'Mechanical']) {
          if (!(await this.cardPackage(card, pkg).isVisible().catch(() => false))) continue;
          const keep = new Set(place.only[pkg] || []);
          const { all } = await this.readExclusions(label, pkg);
          const missing = [...keep].filter((a) => !all.includes(a));
          if (missing.length) throw new Error(`${pkg} has no Work Area ${missing.join(', ')} at ${label} (offers ${all.length})`);
          toExclude[pkg] = all.filter((a) => !keep.has(a));
        }
      }
      for (const [pkg, areas] of Object.entries(toExclude)) {
        if (areas && areas.length) await this.setExclusions(label, pkg, areas, true);
      }
      out.push({ place, label });
    }
    return out;
  }

  // Removes any STAGED (not yet saved) card for an intermediate cascade level — confirmed live,
  // 2026-12-02 (docs/bug-report-drs-wam-multi-level-staging.md): filling a multi-level chain
  // (e.g. Cluster then Site) can leave the SHALLOWER level(s) staged as their own independent
  // "Added" cards alongside the intended, deepest one, and a single Save then commits all of
  // them — silently granting broader access than intended. `chainValues` is the full ordered
  // chain actually filled (e.g. [cluster, site]); every value except the LAST (the intended,
  // deepest one) is a candidate stray — each level's own staged card heading is that level's
  // bare value, same as a real one, so this must run BEFORE the caller decides the final label
  // is the only thing staged. Safe to call even when nothing stray is there: each check is a
  // short, non-throwing visibility probe.
  async removeStrayAncestorCards(chainValues) {
    for (const label of chainValues.slice(0, -1)) {
      const removeBtn = this.placeCard(label).getByRole('button', { name: 'Remove from this place' }).first();
      if (await removeBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await removeBtn.click({ timeout: 10000 });
        const confirm = this.page.getByRole('dialog').getByRole('button', { name: /^\s*(yes|remove|confirm)\s*$/i }).first();
        if (await confirm.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false)) await confirm.click();
        await this.page.waitForTimeout(500);
      }
    }
  }

  // Stages ONE place under the currently-picked role (fillPlaceChain, then
  // per-package exclude/only if the role has packages). Returns the card's
  // bare leaf label, or null if this role's depth has no place at all.
  async addPlace({ cluster, site, workLocation, workArea, exclude = {}, only = null } = {}) {
    await this.fillPlaceChain({ cluster, site, workLocation, workArea });
    await this.removeStrayAncestorCards([cluster, site, workLocation, workArea].filter(Boolean));
    const label = workArea || workLocation || site || cluster;
    if (!label) {
      // Admin / Super Admin: "Full access - no place to pick". A first-ever
      // grant auto-adds it ("Added" shows immediately), but once it has been
      // removed and is being re-added, the app no longer auto-adds it - an
      // explicit "Add to this place" button appears and must be clicked.
      const addBtn = this.modal.getByRole('button', { name: 'Add to this place' });
      if (await addBtn.isVisible({ timeout: 2000 }).catch(() => false)) await addBtn.click();
      await expect(this.modal.getByText('Added', { exact: true }).first(),
        'the full-access place should be staged with "Added"').toBeVisible({ timeout: 10000 });
      return null;
    }
    const card = this.placeCard(label);
    await expect(card, `a place card for "${label}" should appear`).toBeVisible({ timeout: 10000 });
    await expect(card.getByText('Added', { exact: true }), `${label} should be staged with "Added"`).toBeVisible({ timeout: 10000 });

    if (!workLocation) return label; // Cluster Admin / Site Admin / Site Head: no packages
    let toExclude = exclude;
    if (only) {
      toExclude = {};
      for (const pkg of ['Civil', 'Electrical', 'Mechanical']) {
        if (!(await this.cardPackage(card, pkg).isVisible().catch(() => false))) continue;
        const keep = new Set(only[pkg] || []);
        const { all } = await this.readExclusions(label, pkg);
        const missing = [...keep].filter((a) => !all.includes(a));
        if (missing.length) throw new Error(`${pkg} has no Work Area ${missing.join(', ')} at ${label} (offers ${all.length})`);
        toExclude[pkg] = all.filter((a) => !keep.has(a));
      }
    }
    for (const [pkg, areas] of Object.entries(toExclude)) {
      if (areas && areas.length) await this.setExclusions(label, pkg, areas, true);
    }
    return label;
  }

  // STAGES the removal only (same shape as addPlace() staging an addition) — confirmed live,
  // 2026-12-02: there is no separate nested confirm dialog at all here (only one role=dialog
  // element exists on the page, the outer user modal itself), so this method's own optional
  // confirm-popup click below is a no-op in practice. The ESTABLISHED, proven pattern (every
  // real caller — drs-wam.js's ensureNotMapped, specs 59/64) always calls `await ua.save()`
  // right after this, which is what actually commits the removal. A caller that skips save()
  // sees the "removed" place still held — not a bug in this method, just a step it was never
  // meant to include on its own.
  async removeFromPlace() {
    const confirmBtn = this.modal.getByRole('button', { name: 'Remove from this place' }).first();
    await confirmBtn.click({ timeout: 15000 });
    const confirm = this.page.getByRole('dialog').getByRole('button', { name: /^\s*(yes|remove|confirm)\s*$/i }).first();
    if (await confirm.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false)) await confirm.click();
    await this.page.waitForTimeout(500);
  }

  // Commits whatever is staged in the OPEN modal. The page refuses an
  // incomplete chain and keeps Save disabled, with the reason in a "Some
  // changes cannot be saved yet: ..." line (the app owner's reported bug:
  // on a SECOND role staged in one session the chain can look complete but
  // isn't - this page object never stages a second role, see the class
  // comment, so that path is never exercised here).
  async save() {
    const save = this.modal.getByRole('button', { name: 'Save', exact: true });
    const blocker = this.modal.getByText(/cannot be saved/i).first();
    await Promise.race([
      save.and(this.page.locator(':enabled')).waitFor({ timeout: 15000 }),
      blocker.waitFor({ timeout: 15000 }),
    ]).catch(() => {});
    if (await blocker.isVisible().catch(() => false)) {
      throw new Error(`Not saved - the page says: ${(await blocker.innerText()).trim()}`);
    }
    const response = this.page.waitForResponse((r) => r.request().method() !== 'GET'
      && r.url().startsWith(this.baseUrl) && !/\/(auth|login|query)\//i.test(r.url()), { timeout: 60000 });
    await save.click();
    const res = await response;
    await this.page.waitForTimeout(500);
    return { status: res.status(), url: `${res.request().method()} ${res.url()}`, body: await res.text().catch(() => '') };
  }

  // The roles `targetEmail` can be granted, among `candidates` (spec 67,
  // hierarchy): opens their modal under THIS login's session and reads the
  // Role dropdown. Role availability is filtered by BOTH the target's own
  // type/vendor category and whatever this login itself may grant (round 34:
  // Admin / Super Admin were absent even under the User Management Admin
  // login - kept as a documented gap, not worked around).
  async offeredRoles(candidates, targetEmail) {
    await this.openUser(targetEmail);
    const offered = await this.roleOptions();
    await this.page.keyboard.press('Escape').catch(() => {});
    await this.closeModal();
    return candidates.filter((r) => offered.includes(r));
  }
}

// "Gujarat > Khavda > A-06c" (this suite's own join) from a {cluster, site,
// workLocation, workArea} object - matches drs-wam.js's `where()`.
function formatPlace(place = {}) {
  return [place.cluster, place.site, place.workLocation, place.workArea].filter(Boolean).join(' > ');
}

// The UI joins with " › "; this suite joins with " > ". Comparable form.
function normalizePlace(label) {
  return String(label || '').split(/[>›]/).map((s) => s.trim()).filter(Boolean).join('|');
}

// Does a "Roles held" button's label `held` represent `place`? For a normal
// place this is an exact match; for Admin / Super Admin ("full access, no
// place to pick") `place` is {} and formatPlace(place) is "", so there is no
// label text to compare against - the button there shows the user's OWN name
// instead of a place, which is still the one and only entry that role can
// ever hold. Any held entry for that role counts as "this place" then.
function placeMatches(held, place) {
  const wanted = normalizePlace(formatPlace(place));
  return wanted ? normalizePlace(held) === wanted : true;
}

// The deepest segment of a UI place label ("Rajasthan › Baiya › X" -> "X"),
// which is what a staged OR re-opened place card's own heading shows.
function leafOf(label) {
  const parts = String(label || '').split('›').map((s) => s.trim()).filter(Boolean);
  return parts[parts.length - 1] || label;
}

module.exports = UserAssignmentsPage;
module.exports.formatPlace = formatPlace;
module.exports.normalizePlace = normalizePlace;
module.exports.placeMatches = placeMatches;
