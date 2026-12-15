/**
 * DOM INSPECTOR — NOT a test. ONE-OFF, diagnoses why 10_rfi_nc_matrix.spec.js's
 * 15-concurrent-session desktop run failed ALL 15 logins twice in a row
 * (2026-11-30, PULSE_ENV=dev) with the generic "Login failed - still on login
 * page" message.
 *
 * Control arm: .env EE (known-good account) vs two CR-MVG roster users -
 * M1CI (WAM-mapped ~35+ min before the failed runs) and M5QIE2 (WAM-mapped
 * seconds before). Single session each, driven sequentially (NOT concurrently)
 * so this run's own result isolates "account/WAM" from "15-concurrent-session
 * load" as the cause, matching the existing 00_inspect_login_failure.spec.js
 * pattern.
 *
 * Usage:
 *   npx cross-env PULSE_ENV=dev playwright test tests/specs/inspection/00_inspect_crmvg_login_control.spec.js --project=chromium --workers=1
 */
const { test } = require('@playwright/test');
const LoginPage = require('../../pages/LoginPage');
const { clearBrowserSession } = require('../../utils/helpers');

const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;

async function attemptLogin(page, label, email, password) {
  const report = { label, email, stages: {} };
  try {
    await clearBrowserSession(page.context(), page);
    const login = new LoginPage(page);
    await page.goto(process.env.BASE_URL);
    await page.waitForLoadState('networkidle').catch(() => {});
    await login.revealLoginFormIfLandingPage().catch((e) => {
      report.stages.revealError = String(e.message).split(/\r?\n/)[0];
    });
    report.stages.formVisible = await login.emailInput.isVisible().catch(() => false);
    if (!report.stages.formVisible) { report.stages.verdict = 'FORM NEVER APPEARED'; return report; }

    await login.typeInField(login.emailInput, email);
    await page.keyboard.press('Tab');
    await login.typeInField(login.passwordInput, password);
    await page.keyboard.press('Tab');
    await page.waitForTimeout(500);
    await login.loginButton.click({ force: true }).catch((e) => {
      report.stages.clickError = String(e.message).split(/\r?\n/)[0];
    });
    const left = await page.waitForURL((u) => !u.href.includes('/login'), { timeout: 45000 })
      .then(() => true).catch(() => false);
    report.stages.leftLoginPage = left;
    report.finalUrl = page.url();
    report.toast = ((await page
      .locator('[data-scope="toast"], [role="alert"], [class*="error"]')
      .first().innerText().catch(() => '')) || '').replace(/\s+/g, ' ').trim() || null;
    report.stages.verdict = left ? 'LOGIN SUCCEEDED' : 'STUCK ON /login - credentials refused or form stuck';
  } catch (err) {
    report.stages.threw = String(err.message).split(/\r?\n/)[0];
  }
  return report;
}

test('CR-MVG login control: .env EE vs M1CI (old WAM) vs M5QIE2 (fresh WAM) - single session each', async ({ page }) => {
  test.setTimeout(10 * 60 * 1000);
  const attempts = [
    { label: 'CONTROL .env EE', email: process.env.EE_EMAIL, password: process.env.EE_PASSWORD },
    { label: 'M1CI (mapped ~35min ago)', email: 'M1CIwrqUser75994@adani.com', password: PASSWORD },
    { label: 'M5QIE2 (mapped seconds before failure)', email: 'M5QIE2pytUser75994@adani.com', password: PASSWORD },
  ];
  const reports = [];
  for (const a of attempts) {
    console.log(`\n=== ${a.label} — ${a.email} ===`);
    const r = await attemptLogin(page, a.label, a.email, a.password);
    reports.push(r);
    console.log(`  verdict: ${r.stages.verdict || r.stages.threw}`);
    console.log(`  finalUrl: ${r.finalUrl}`);
    console.log(`  toast: ${JSON.stringify(r.toast)}`);
  }
  console.log('\n--- SUMMARY ---');
  for (const r of reports) console.log(`  ${r.label}: ${r.stages.verdict || r.stages.threw}`);
});
