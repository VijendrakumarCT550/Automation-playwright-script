const { test } = require('@playwright/test');
const LoginPage = require('../../pages/LoginPage');

// THROWAWAY: debug why adminFreshLogin bounces back to the collapsed
// "AGEL / Partner login" landing page on pulse-qa. Does NOT hardcode
// credentials — reads the same ADMIN_EMAIL/ADMIN_PASSWORD already used
// elsewhere in this suite, and screenshots before/after each step.
test('probe: does the login form actually get filled on pulse-qa', async ({ page }) => {
  test.setTimeout(5 * 60 * 1000);
  console.log(`  ADMIN_EMAIL set: ${!!process.env.ADMIN_EMAIL}, length: ${(process.env.ADMIN_EMAIL || '').length}`);
  console.log(`  ADMIN_PASSWORD set: ${!!process.env.ADMIN_PASSWORD}, length: ${(process.env.ADMIN_PASSWORD || '').length}`);

  const login = new LoginPage(page);
  await login.goto();
  await page.screenshot({ path: 'inspect-output/round2/login-probe-1-after-goto.png' }).catch(() => {});
  console.log(`  after goto(): url=${page.url()}`);
  console.log(`  emailInput visible: ${await login.emailInput.isVisible().catch(() => false)}`);

  await login.typeInField(login.emailInput, process.env.ADMIN_EMAIL);
  await page.screenshot({ path: 'inspect-output/round2/login-probe-2-after-email-fill.png' }).catch(() => {});
  const emailVal = await login.emailInput.inputValue().catch(() => '<error reading>');
  console.log(`  emailInput.inputValue() after fill: "${emailVal}"`);

  await page.keyboard.press('Tab');
  await login.typeInField(login.passwordInput, process.env.ADMIN_PASSWORD);
  await page.screenshot({ path: 'inspect-output/round2/login-probe-3-after-password-fill.png' }).catch(() => {});
  const pwVal = await login.passwordInput.inputValue().catch(() => '<error reading>');
  console.log(`  passwordInput.inputValue() after fill: length=${pwVal.length}`);

  await page.keyboard.press('Tab');
  const isDisabled = await login.loginButton.isDisabled().catch(() => 'error');
  console.log(`  submit button disabled? ${isDisabled}`);
  await page.screenshot({ path: 'inspect-output/round2/login-probe-4-before-submit.png' }).catch(() => {});

  await login.loginButton.click();
  await page.waitForTimeout(5000);
  await page.screenshot({ path: 'inspect-output/round2/login-probe-5-after-submit.png' }).catch(() => {});
  console.log(`  url 5s after submit click: ${page.url()}`);
  const toastText = await page.locator('[data-scope="toast"], [role="alert"], [class*="error"]').first().textContent().catch(() => '<none>');
  console.log(`  toast/error text: ${toastText}`);

  await page.waitForTimeout(15000);
  await page.screenshot({ path: 'inspect-output/round2/login-probe-6-after-20s.png' }).catch(() => {});
  console.log(`  url 20s after submit click: ${page.url()}`);
});
