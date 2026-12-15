const { test } = require('@playwright/test');
const { drsEnv, drsSuperAdmin } = require('../../config/drs-environments');
const UserAssignmentsPage = require('../../drs/pages/UserAssignmentsPage');

const ENV = drsEnv();

test('DIAG: Management User (MURPT) - what actually happens removing the bare "Gujarat" entry', async ({ browser }) => {
  test.setTimeout(3 * 60 * 1000);
  const context = await browser.newContext();
  const page = await context.newPage();
  page.on('requestfinished', async (req) => {
    if (req.method() !== 'GET') {
      console.log(`  [network] ${req.method()} ${req.url()}`);
      const res = await req.response().catch(() => null);
      if (res) console.log(`    -> ${res.status()}`);
    }
  });

  const ua = new UserAssignmentsPage(page, ENV.userManagementUrl);
  await ua.login(drsSuperAdmin());

  const email = process.env.REPORT_USER_ROLE_MU_EMAIL;
  await ua.openUser(email);
  const label = await ua.openHeldPlace('Management User', { cluster: 'Gujarat' });
  console.log('openHeldPlace returned label:', label);

  await page.screenshot({ path: 'test-results/mu_diag_before_remove.png', fullPage: true });

  const removeBtn = ua.modal.getByRole('button', { name: 'Remove from this place' }).first();
  const visible = await removeBtn.isVisible({ timeout: 5000 }).catch(() => false);
  console.log('Remove from this place button visible:', visible);

  if (visible) {
    await removeBtn.click({ timeout: 15000 });
    await page.waitForTimeout(500);
    const allDialogs = page.getByRole('dialog');
    const dialogCount = await allDialogs.count();
    console.log('Total role=dialog elements on page:', dialogCount);
    for (let i = 0; i < dialogCount; i += 1) {
      const text = await allDialogs.nth(i).innerText().catch(() => '(unreadable)');
      console.log(`  dialog[${i}] text (first 80 chars): ${text.slice(0, 80).replace(/\n/g, ' ')}`);
    }
    const confirmBtn = allDialogs.last().getByRole('button', { name: /^\s*(yes|remove|confirm)\s*$/i }).first();
    const confirmVisible = await confirmBtn.isVisible({ timeout: 3000 }).catch(() => false);
    console.log('Confirm button (last dialog) visible:', confirmVisible);
    if (confirmVisible) {
      await page.screenshot({ path: 'test-results/mu_diag_confirm_dialog.png', fullPage: true });
      await confirmBtn.click();
      await page.waitForTimeout(1500);
    }
  }

  await page.screenshot({ path: 'test-results/mu_diag_after_remove.png', fullPage: true });
  await ua.closeModal();

  await ua.openUser(email);
  const heldAfter = await ua.readRolesHeld();
  console.log('Roles held AFTER attempted removal:', JSON.stringify(heldAfter));

  await context.close();
});
