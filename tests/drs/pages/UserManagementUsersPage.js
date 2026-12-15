const { expect } = require('@playwright/test');
const UserManagementVendorPage = require('./UserManagementVendorPage');

// USERS in the USER MANAGEMENT app (auth-mgmt-<env>) - where every Pulse user
// is created since the CR set of 2026-10-27 (docs/cr-drs-user-management-and-
// assignment-model.md, CR1). Same host, login and session as Vendors, so this
// extends UserManagementVendorPage for its login().
//
// Measured on auth-mgmt-dev, 2026-10-31 (inspection rounds 30 + 31):
//   * Route /appSettings/users - "Users" tab; "Search..." box, "Add User"
//     button, grid No. | Name | Email | Phone | Manager Email | Status | Action.
//   * "Add User" dialog: User Type* (Vendor | AGEL), Vendor* (only for Vendor),
//     Name*, Email*, Phone*, Sap Id, Manager Email, Status* (Active | Inactive).
//     NO role field - roles are granted later, per place, in Pulse -> User
//     Assignments.
//   * Comboboxes open ONLY from their "Toggle suggestions" button (a click on
//     the input times out).
//   * A Save with a required field empty does NOTHING - no message, no
//     request - so a closed dialog alone proves nothing; createUser() waits
//     for the create response and the spec then finds the user in the list.
//
// Users are always created Active: an Inactive user is not offered for
// mapping (app owner, 2026-10-31).
class UserManagementUsersPage extends UserManagementVendorPage {
  get usersSearchBox() { return this.page.getByRole('textbox', { name: 'Search...' }); }

  async gotoUsers() {
    await this.page.goto(this.url('/appSettings/users'));
    await this.usersSearchBox.waitFor({ state: 'visible', timeout: 60000 });
    await this.page.getByRole('grid').waitFor({ state: 'visible', timeout: 60000 });
  }

  async pick(dialog, label, option) {
    // Anchored to the label: the User Type group's VALUE reads "Vendor" too.
    const group = dialog.getByRole('group').filter({ hasText: new RegExp(`^\\s*${label}`) });
    await group.getByRole('button', { name: 'Toggle suggestions' }).click();
    // Long lists (343 vendors) filter as you type.
    await group.getByRole('combobox').fill(option).catch(() => {});
    await this.page.getByRole('option', { name: option, exact: true }).first().click({ timeout: 15000 });
  }

  // { userType: 'AGEL' | 'VENDOR', vendor?, name, email, phone, status? } -> { status, url }
  // `status` defaults to Active; only spec 71 (an Inactive user is not offered
  // for mapping) passes 'Inactive'.
  async createUser({ userType, vendor, name, email, phone, status = 'Active' }) {
    await this.gotoUsers();
    await this.page.getByRole('button', { name: 'Add User' }).click();
    const dialog = this.page.getByRole('dialog', { name: 'Add User' });
    await dialog.waitFor({ state: 'visible', timeout: 30000 });

    await this.pick(dialog, 'User Type', userType === 'VENDOR' ? 'Vendor' : 'AGEL');
    if (userType === 'VENDOR') await this.pick(dialog, 'Vendor', vendor);
    await dialog.getByRole('textbox', { name: 'Name*' }).fill(name);
    await dialog.getByRole('textbox', { name: 'Email*' }).fill(email);
    await dialog.getByRole('textbox', { name: 'Phone*' }).fill(phone);
    await this.pick(dialog, 'Status', status);

    // The create request's URL is not pinned yet: any write on this host that
    // is not a login or a read-shaped /query/ call.
    const response = this.page.waitForResponse((r) => {
      const req = r.request();
      return req.method() !== 'GET' && r.url().startsWith(this.baseUrl)
        && !/\/(auth|login|query)\//i.test(r.url());
    }, { timeout: 60000 });
    await dialog.getByRole('button', { name: 'Save' }).click();
    const res = await response;
    await dialog.waitFor({ state: 'hidden', timeout: 30000 });
    return { status: res.status(), url: `${res.request().method()} ${res.url()}` };
  }

  // The Users list shows ACTIVE users only by default (app owner, 2026-11-04).
  // Its "Filter" funnel opens a popover of checkboxes - All / Active /
  // Inactive, Active ticked - so an Inactive user is found only once All (or
  // Inactive) is ticked. `status` is the checkbox wanted; 'Active' leaves the
  // default alone.
  async setStatusFilter(status) {
    if (status === 'Active') return;
    const trigger = this.page.locator('button[data-scope="popover"][data-part="trigger"]:has(svg.lucide-funnel)').first();
    await trigger.click();
    const popover = this.page.locator(`[id="${await trigger.getAttribute('aria-controls')}"]`);
    await popover.waitFor({ state: 'visible', timeout: 10000 });
    const box = popover.getByText(status, { exact: true }).first()
      .locator('xpath=ancestor-or-self::label[@data-scope="checkbox"][1]');
    if ((await box.getAttribute('data-state')) !== 'checked') await box.click();
    await expect(box, `Users filter "${status}" should be ticked`).toHaveAttribute('data-state', 'checked', { timeout: 10000 });
    await this.page.keyboard.press('Escape');
    await popover.waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {});
  }

  // The grid row for this email after a search, as { name, email, phone, status }, or null.
  // status: 'Active' (the list's default) | 'All' | 'Inactive' - see setStatusFilter.
  async findUser(email, { status = 'Active' } = {}) {
    await this.gotoUsers();
    await this.setStatusFilter(status);
    await this.usersSearchBox.fill(email);
    const row = this.page.getByRole('row').filter({ hasText: email }).first();
    if (!(await row.waitFor({ state: 'visible', timeout: 20000 }).then(() => true).catch(() => false))) return null;
    // The row can show before its cells are filled (spec 74, 2026-11-04: Status
    // read "" while the page showed "Active"), so wait for the Status text.
    let cells = [];
    for (let i = 0; i < 20; i += 1) {
      cells = (await row.getByRole('gridcell').allInnerTexts()).map((t) => t.trim());
      if (cells[5]) break;
      await this.page.waitForTimeout(500);
    }
    return { name: cells[1], email: cells[2], phone: cells[3], status: cells[5] };
  }
}

module.exports = UserManagementUsersPage;
