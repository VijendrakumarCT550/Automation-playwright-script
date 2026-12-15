const { test } = require('@playwright/test');
const LoginPage = require('../../pages/LoginPage');

// ONE-OFF: does the freshly DRS-created CI user (CIDRScnjUser294, created on
// drs-dev, which pairs with pulse-qa/dev/test) log into a DIFFERENT paired
// Pulse env? Isolates "pulse-test specifically doesn't have this user synced"
// vs "this user genuinely can't log in anywhere yet".
test('inspect fresh DRS CI user login on a different paired env', async ({ page }) => {
  test.setTimeout(3 * 60 * 1000);
  const email = 'CIDRScnjUser294@adani.com';
  const password = process.env.BULK_USER_DEFAULT_PASSWORD;
  const login = new LoginPage(page);
  await login.goto();
  try {
    await login.login(email, password);
    console.log(`  SUCCESS - landed on: ${page.url()}`);
  } catch (e) {
    console.log(`  FAILED: ${e.message}`);
    await page.screenshot({ path: 'drs-explore/pulse-dev-login-freshuser-failed.png', fullPage: true });
  }
});
