const fs = require('fs');
const path = require('path');
const { test, expect } = require('../config/test-base');
const { adminFreshLogin, loginFreshUserSession } = require('../utils/helpers');
const { pulseSmokeUser } = require('../utils/pulse-smoke-users');

// ===========================================================================
// Pulse-Smoke, stage 3 — LOGIN, all roles this suite needs.
//
// CI/EE/QI now come from the suite's own FIXED roster (PS01 creates it, PS02
// WAMs it — tests/fixtures/pulse-smoke/users.json) instead of .env, per the
// app owner's 2026-12-09 instruction to run this suite on its own
// permanently-created and mapped users rather than the shared .env CI/EE/QI
// every other suite in this repo still uses. This stage only PROVES every
// role this chain will drive later (Admin for SO mapping / WAM report,
// CI/EE/QI for the RFI/NC flow) can log in and reach its landing screen,
// before any later stage spends time assuming that works.
//
// Admin first: SO mapping (next stage) and the WAM report are both
// Admin-driven, so an Admin login failure should surface here, not three
// stages downstream. CI/EE/QI follow, in the order they take the RFI/NC flow
// later (CI creates, EE/QI review).
//
// Serial: one role's login per test, independent contexts, closed as it goes
// — this stage does not need them to stay open for later stages (each later
// stage logs in fresh for itself, per THE PULSE LOGIN RULE in helpers.js).
// ===========================================================================
test.describe.configure({ mode: 'serial' });

const OUT_DIR = path.join(__dirname, '..', '..', 'test-results', 'pulse-smoke');

test.describe('Pulse-Smoke stage 3 - Login, all roles', () => {
  test.beforeAll(() => {
    fs.mkdirSync(OUT_DIR, { recursive: true });
  });

  test('Admin can login and reach the dashboard', async ({ browser }) => {
    const { context, page, dashboard } = await adminFreshLogin(browser);
    try {
      await expect(page).not.toHaveURL(/.*\/login.*/i);
      await expect(dashboard.appReadyContent()).toBeVisible();
      await page.screenshot({ path: path.join(OUT_DIR, 'ps03_admin_dashboard.png'), fullPage: true });
    } finally {
      await context.close();
    }
  });

  for (const role of ['CI', 'EE', 'QI']) {
    test(`${role} can login and reach their landing screen`, async ({ browser }) => {
      const creds = pulseSmokeUser(role);
      expect(creds.email, `role ${role} should have an email recorded`).toBeTruthy();
      expect(creds.password, `role ${role} should have a password recorded`).toBeTruthy();

      const { context, page } = await loginFreshUserSession(browser, creds.email, creds.password);
      try {
        await expect(page).not.toHaveURL(/.*\/login.*/i);
        const appContent = page.locator('text=RFI Distribution')
          .or(page.locator('text=Create RFI'))
          .or(page.locator('text=Pending with me'));
        await expect(appContent.first()).toBeVisible();
        await page.screenshot({ path: path.join(OUT_DIR, `ps03_${role.toLowerCase()}_landing.png`), fullPage: true });
      } finally {
        await context.close();
      }
    });
  }
});
