const { expect } = require('@playwright/test');
const LoginPage     = require('../pages/LoginPage');
const DashboardPage = require('../pages/DashboardPage');

// ===========================================================================
// THE PULSE LOGIN RULE (app owner, 2026-09-01):
//   BEFORE ANY NEW LOGIN, CLEAR THE BROWSER SESSION FIRST.
//
// Every login path in this suite MUST go through clearBrowserSession() below.
// Do not hand-roll a login that skips it, and do not "just clear cookies".
// ===========================================================================
//
// WHY clearCookies() ALONE IS NOT ENOUGH — this is the part that kept costing
// real time. context.clearCookies() does NOT touch localStorage, and PULSE
// keeps state there that outlives the cookie clear:
//
//   * The AUTOSAVED RFI DRAFT. Opening the Create-RFI form and selecting a
//     Work Section autosaves a draft locally, and that draft keeps HOLDING the
//     Work Section it selected. A "fresh" login that only cleared cookies still
//     finds the old draft, so the backend keeps answering
//     "Validation Error: An RFI already exists for the workSections: <x>" —
//     which is exactly why relogin-and-retry never fixed it, and why retrying
//     with `workSection: null` failed identically three times in a row (that
//     means "pick the first available", so it re-picked the same held section).
//     Documented at length in docs/rfi-activity-dependency-chain.md.
//
//   * Session/auth remnants, which can leave the app in a half-authenticated
//     state where the previous user's context bleeds into the next login.
//
// localStorage is per-ORIGIN and only reachable from a page already ON that
// origin — about:blank has no storage to clear — so this navigates to BASE_URL
// first when it has to.
//
// Deliberately best-effort per step (each clear is independently guarded): a
// context with no pages, a page mid-navigation, or a browser that refuses
// storage access must NOT turn "clear the session" into a hard test failure.
// The cookie clear is the one part that always runs.
async function clearBrowserSession(context, page = null) {
  const target = page || context.pages()[0] || null;

  if (target) {
    try {
      const origin = new URL(process.env.BASE_URL).origin;
      if (!target.url().startsWith(origin)) {
        await target.goto(origin, { waitUntil: 'domcontentloaded', timeout: 60000 });
      }
      await target.evaluate(() => {
        try { window.localStorage.clear(); } catch (e) { /* blocked */ }
        try { window.sessionStorage.clear(); } catch (e) { /* blocked */ }
      });

      // LEAVE THE PAGE ON A QUIET URL BEFORE RETURNING — do not skip this.
      //
      // CONFIRMED LIVE: omitting it broke EVERY login with
      // "page.goto: net::ERR_ABORTED at <BASE_URL>". PULSE keeps navigating
      // after domcontentloaded resolves (SPA redirect plus service-worker
      // registration), and the caller's very next action is LoginPage.goto() to
      // the SAME url — which Chromium aborts as a duplicate in-flight
      // navigation. about:blank parks the page so that goto starts clean.
      await target.goto('about:blank', { waitUntil: 'load', timeout: 30000 });
    } catch (e) {
      // Never fatal — see above.
    }
  }

  // Cookies LAST, so anything the app wrote to them while loading above is
  // cleared too rather than surviving the very call meant to remove it.
  await context.clearCookies();
}

// Fresh session (new context, cleared cookies, geolocation pre-granted) logged
// in as Admin, landed on the dashboard. Admin is an "online"/cached account —
// no PWA install spinner wait needed, see DashboardPage.waitForContentOnly().
// Caller is responsible for closing the returned context when done.
async function adminFreshLogin(browser, contextOptions = {}) {
  const context = await browser.newContext({
    // 'camera' added alongside geolocation — see playwright.config.js's
    // `use.permissions` comment on why NC's mandatory Capture Photo flow
    // needs it granted up front.
    permissions: ['geolocation', 'camera'],
    geolocation: { latitude: 23.0225, longitude: 72.5714 },
    ...contextOptions,
  });
  // A BRAND-NEW context starts with no cookies and empty localStorage, so the
  // full clearBrowserSession() is unnecessary here — it would only add an extra
  // origin navigation. This clear is belt-and-braces. Any login that REUSES an
  // existing page must use clearBrowserSession() instead; see the rule at the
  // top of this file.
  await context.clearCookies();
  const page = await context.newPage();

  const login = new LoginPage(page);
  await login.goto();
  const admin = adminCredentials();
  await login.login(admin.email, admin.password);

  const dashboard = new DashboardPage(page);
  await dashboard.waitForContentOnly();

  return { context, page, dashboard };
}

// Read at LOGIN time, not at module load (2026-09-26). Same variables, same
// values for every existing caller — but a DRS integration wrapper
// (tests/integration/IN1x_*) can now point CI_/EE_/QI_EMAIL at the DRS
// project's users for the length of one spec, which a copy taken when this
// file first loaded could never see.
//
// CI / EE / QI always come from .env - on the new assignment model too (app
// owner, 2026-11-02: the CR batch's users are set there, the old ones commented
// out). Admin and the hierarchy roles of spec 31 v2 come from `roleUsers` in
// tests/fixtures/pulse-create-data.json on an environment that names them.
function newModelUser(map, role) {
  // Lazy: create-data -> rfi-dependency-flow -> this file.
  const { createData, resolveUser } = require('./create-data');
  const ref = ((createData() || {})[map] || {})[role];
  return ref ? resolveUser(ref) : null;
}
const newModelRoleUser = (role) => newModelUser('roleUsers', role);
const roleCredentials = (role) => ({
  get email() { return process.env[`${role}_EMAIL`]; },
  get password() { return process.env[`${role}_PASSWORD`]; },
});

// The Admin login: roleUsers.ADMIN on a new-model environment, else .env.
function adminCredentials() {
  const user = newModelRoleUser('ADMIN');
  return user
    ? { email: user.email, password: process.env.BULK_USER_DEFAULT_PASSWORD }
    : { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD };
}
const ROLE_CREDENTIALS = {
  CI: roleCredentials('CI'),
  EE: roleCredentials('EE'),
  QI: roleCredentials('QI'),
};

// { email, password } for CI / EE / QI as loginAsRole would use them - for a
// spec that drives LoginPage itself (01 v2, 02 v2) instead of loginAsRole.
function roleCredentialsFor(role) {
  const creds = ROLE_CREDENTIALS[role];
  if (!creds) throw new Error(`Unknown role: ${role}`);
  return { email: creds.email, password: creds.password };
}

// Same shape as adminFreshLogin, but for CI/EE/QI — its own independent
// context/page, logged in once, landed on My Tasks. Built for the
// single-session flow spec (21_rfi_flow_single_session.spec.js): instead of
// each role's turn re-logging in via loginAsRole(page, role) on the shared
// `page` fixture (the pass-chain specs' model — one login PER PASS, up to 9
// logins for a full 9-TC/3-round regression), this opens all three roles'
// sessions ONCE up front and keeps them alive for the whole regression.
// Confirmed no app-side idle-session timeout blocks this (user-confirmed
// live) — otherwise a long-idle EE/QI session would need a keep-alive
// heartbeat while waiting its turn, which this does NOT implement.
// Caller is responsible for closing the returned context when done.
async function loginFreshRoleSession(browser, role, contextOptions = {}) {
  const creds = ROLE_CREDENTIALS[role];
  if (!creds) throw new Error(`Unknown role: ${role}`);

  const context = await browser.newContext({
    permissions: ['geolocation', 'camera'],
    geolocation: { latitude: 23.0225, longitude: 72.5714 },
    ...contextOptions,
  });

  // If anything below throws (a slow/broken login), close the context THIS
  // call just opened before rethrowing — otherwise it leaks regardless of
  // what the caller does, since the caller never gets a handle to it (the
  // throw happens before this function returns anything).
  try {
    // A BRAND-NEW context starts with no cookies and empty localStorage, so the
    // full clearBrowserSession() is unnecessary here — it would only add an extra
    // origin navigation. This clear is belt-and-braces. Any login that REUSES an
    // existing page must use clearBrowserSession() instead; see the rule at the
    // top of this file.
    await context.clearCookies();
    const page = await context.newPage();

    const login = new LoginPage(page);
    await login.goto();
    await login.login(creds.email, creds.password);

    const dashboard = new DashboardPage(page);
    await dashboard.waitForLoad();
    // CI/EE/QI are this app's OFFLINE/PWA accounts (unlike Admin/hierarchy
    // roles, which are "online") — occasionally show a "data didn't finish
    // downloading" banner after login (user-confirmed live via screenshot).
    // See DashboardPage.resolveIncompleteDownloadBanner()'s header comment.
    await dashboard.resolveIncompleteDownloadBanner();
    await dashboard.goToMyTasks();

    return { context, page };
  } catch (err) {
    await context.close().catch(() => {});
    throw err;
  }
}

// Logs the test's own `page` fixture in as CI/EE/QI and lands on My Tasks.
// Unlike adminFreshLogin, this doesn't create its own context — the RFI flow
// specs (08/09/10) use the built-in `page` fixture directly, which already
// inherits geolocation/permissions from playwright.config.js's `use` block.
// Cookies are cleared first so no session/cookie state can carry over from
// a previous role's login within the same run.
// Like loginFreshRoleSession, but for a user whose credentials are passed in
// rather than read from .env's ROLE_CREDENTIALS. The E2E smoke chain logs in as
// users IT created (recorded in fixtures/last-created-users.json), so it can
// never use loginFreshRoleSession — that would silently authenticate as the
// solar regression's CI/EE/QI instead.
//
// contextOptions exists because a context created straight off `browser` does
// NOT inherit the Playwright project's `use` block. For the mobile smoke
// variants the caller must therefore pass the device descriptor explicitly
// (viewport / userAgent / isMobile / hasTouch / deviceScaleFactor), or three
// "mobile" sessions would quietly run at desktop size. adminFreshLogin takes the
// same parameter for the same reason.
async function loginFreshUserSession(browser, email, password, contextOptions = {}) {
  if (!email || !password) {
    throw new Error(
      `loginFreshUserSession needs both an email and a password (got email=${email ? 'set' : 'MISSING'}, ` +
      `password=${password ? 'set' : 'MISSING'}). Generated smoke users authenticate with ` +
      `BULK_USER_DEFAULT_PASSWORD from .env.`
    );
  }

  const context = await browser.newContext({
    permissions: ['geolocation', 'camera'],
    geolocation: { latitude: 23.0225, longitude: 72.5714 },
    ...contextOptions,
  });

  // Close the context THIS call opened if anything below throws — the caller
  // never gets a handle to it, so otherwise it leaks regardless of what they do.
  try {
    // A brand-new context has no cookies and empty localStorage, so the full
    // clearBrowserSession() is unnecessary here (it would only add an extra
    // origin navigation). Any login that REUSES a page must use
    // clearBrowserSession instead — see the rule at the top of this file.
    await context.clearCookies();
    const page = await context.newPage();

    const login = new LoginPage(page);
    await login.goto();
    await login.login(email, password);

    const dashboard = new DashboardPage(page);
    await dashboard.waitForLoad();
    // Freshly created CI/EE/QI users are PWA/offline accounts and can show the
    // "data didn't finish downloading" banner after login, exactly like the .env
    // ones. See DashboardPage.resolveIncompleteDownloadBanner().
    await dashboard.resolveIncompleteDownloadBanner();
    await dashboard.goToMyTasks();

    return { context, page, dashboard, email };
  } catch (err) {
    await context.close().catch(() => {});
    throw err;
  }
}

async function loginAsRole(page, role) {
  const creds = ROLE_CREDENTIALS[role];
  if (!creds) throw new Error(`Unknown role: ${role}`);

  // THE PULSE LOGIN RULE — clear the whole session, not just cookies.
  // This page is being REUSED across logins, so a stale autosaved RFI draft in
  // localStorage would survive a cookie-only clear and keep holding the Work
  // Section it had selected. See clearBrowserSession at the top of this file.
  await clearBrowserSession(page.context(), page);

  const login = new LoginPage(page);
  await login.goto();
  await login.login(creds.email, creds.password);

  const dashboard = new DashboardPage(page);
  await dashboard.waitForLoad();
  // CI/EE/QI are this app's OFFLINE/PWA accounts (unlike Admin/hierarchy
  // roles, which are "online") — occasionally show a "data didn't finish
  // downloading" banner after login (user-confirmed live via screenshot).
  // See DashboardPage.resolveIncompleteDownloadBanner()'s header comment.
  await dashboard.resolveIncompleteDownloadBanner();
  // Give the dashboard a moment to finish rendering before navigating away.
  await page.waitForTimeout(2000);
  await dashboard.goToMyTasks();
}

// Logs the test's own `page` fixture in with an arbitrary email/password —
// for roles with no fixed .env entry (e.g. the bulk-created hierarchy users
// in tests/fixtures/last-created-users.json). Unlike loginAsRole, does NOT
// navigate to My Tasks afterward — these roles (Cluster Admin, Project
// Manager, Execution Lead, etc.) don't necessarily have an RFI/NC My Tasks
// view; the caller navigates wherever it actually needs (e.g. WAM) itself.
// Returns the DashboardPage so the caller can do that navigation.
//
// Uses waitForContentOnly, NOT waitForLoad — confirmed live (user watched
// the browser directly): only CIC/EE/QI show the slow first-time PWA
// install spinner ("100%" text); Cluster Admin/Project Manager/Execution
// Lead/Quality Lead/Contractor Manager log in within about a minute with
// no spinner at all. waitForLoad's spinner wait would sit for up to 10
// minutes waiting for "100%" text that never appears for these roles,
// looking exactly like a hung page even though the dashboard was actually
// already fully loaded underneath.
async function loginAsUser(page, email, password) {
  // THE PULSE LOGIN RULE — clear the whole session, not just cookies.
  // This page is being REUSED across logins, so a stale autosaved RFI draft in
  // localStorage would survive a cookie-only clear and keep holding the Work
  // Section it had selected. See clearBrowserSession at the top of this file.
  await clearBrowserSession(page.context(), page);

  const login = new LoginPage(page);
  await login.goto();
  await login.login(email, password);

  const dashboard = new DashboardPage(page);
  await dashboard.waitForContentOnly();
  await page.waitForTimeout(2000);
  return dashboard;
}

// Logs in with EXPLICIT credentials and waits the way the flow roles need.
//
// Fills a real gap between the two existing helpers:
//   loginAsRole(page, role)          fixed .env credentials + waitForLoad
//   loginAsUser(page, email, pwd)    arbitrary credentials + waitForContentOnly
// The smoke chain needs arbitrary credentials WITH waitForLoad, because its
// users are generated (no .env entry) but ARE the spinner-showing kind:
// loginAsUser's header comment records that only CIC/EE/QI show the slow
// first-time PWA install spinner, and the smoke chain's Contractor Incharge /
// Execution Engineer / Quality Inspector are exactly those roles.
// waitForContentOnly would return before the PWA finished installing.
//
// Mirrors loginAsRole's body otherwise, including the
// "data didn't finish downloading" banner recovery those same offline/PWA
// accounts intermittently show.
//
// `navigateToMyTasks: false` stays on the dashboard — for callers that need a
// different destination.
async function loginAsFlowUser(page, email, password, { navigateToMyTasks = true } = {}) {
  if (!email || !password) {
    throw new Error(
      `loginAsFlowUser needs both an email and a password (got email=${email ? 'set' : 'MISSING'}, ` +
      `password=${password ? 'set' : 'MISSING'}). Generated smoke users authenticate with ` +
      `BULK_USER_DEFAULT_PASSWORD from .env.`
    );
  }

  // THE PULSE LOGIN RULE — clear the whole session, not just cookies.
  // This page is being REUSED across logins, so a stale autosaved RFI draft in
  // localStorage would survive a cookie-only clear and keep holding the Work
  // Section it had selected. See clearBrowserSession at the top of this file.
  await clearBrowserSession(page.context(), page);

  const login = new LoginPage(page);
  await login.goto();
  await login.login(email, password);

  // A user with NO Pulse role mapped anywhere (e.g. demapped from their only
  // WAM place) lands on /unauthorized-users ("You do not have access to this
  // application..."), not the dashboard. Without this check, waitForLoad()
  // below waits its full 10-minute timeout for content that will never
  // appear — caught live 2026-11-25 running 38_reassign_demap_hazard.spec.js:
  // the demapped CI's next login hung instead of failing fast.
  //
  // THE REDIRECT IS ASYNCHRONOUS. login() returns with the URL still showing
  // /dashboard — confirmed live with instrumentation: the app loads the
  // dashboard shell first, THEN client-side detects no role and redirects to
  // /unauthorized-users about 2s later. Checking page.url() immediately after
  // login() (as two earlier attempts here did) always missed it. Give the
  // redirect a window to happen before deciding either way.
  await page.waitForURL(/\/unauthorized-users/, { timeout: 8000 }).catch(() => {});
  if (page.url().includes('/unauthorized-users')) {
    throw new Error(
      `${email} has NO Pulse access (redirected to /unauthorized-users) — this user is not mapped ` +
      `to any role/place right now, so no flow-user action can be taken as them.`
    );
  }

  const dashboard = new DashboardPage(page);
  await dashboard.waitForLoad();
  await dashboard.resolveIncompleteDownloadBanner();
  await page.waitForTimeout(2000);
  if (navigateToMyTasks) await dashboard.goToMyTasks();
  return dashboard;
}

// Brings the page back to PULSE after a navigation legitimately left the
// deployment — today that means only one thing: following PULSE's leftover
// "SO Mapping" nav entry, which hands off to DRS (app owner, 2026-09-06 —
// see isDrsUrl in tests/config/environments.js and SOMappingPage.DESTINATIONS).
//
// Two things have to be undone, and missing either one wedges whatever runs
// next rather than failing where the hand-off happened:
//
//   1. A hand-off that opened a NEW TAB leaves that tab as the context's
//      newest page. Nothing in this suite tracks tabs, so it is closed here.
//      (Whether DRS opens in-tab or in a new tab is not confirmed for every
//      role/viewport, so both are handled rather than assumed.)
//   2. A hand-off that navigated THIS tab leaves `page` on the DRS origin,
//      where every PULSE locator — the sidebar included — resolves to
//      nothing. A direct URL navigation is used rather than
//      DashboardPage.goToDashboard(), because that clicks PULSE nav which is
//      exactly what is not there.
//
// Returns true when it actually had to do something, false when the page was
// already on PULSE — so callers can log the hand-off as the notable event it
// is instead of silently absorbing it.
async function returnToPulse(page) {
  const origin = new URL(process.env.BASE_URL).origin;
  const context = page.context();
  let acted = false;

  // Close any OTHER tab that is no longer on PULSE. Never closes `page`
  // itself — the caller still needs it — and never closes a PULSE tab.
  for (const other of context.pages()) {
    if (other === page || other.isClosed()) continue;
    if (other.url().startsWith(origin)) continue;
    await other.close().catch(() => {});
    acted = true;
  }

  if (page.url().startsWith(origin)) return acted;

  await page.goto(`${origin}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  await page.waitForLoadState('networkidle').catch(() => {});
  return true;
}

// Strips the position prefix the WIND RFI form puts on Activity and
// Sub-Activity labels, so a label can be compared against the activity master
// (tests/fixtures/wind-activity-checklist.json) or against a profile value.
//
// The prefix format is NOT consistent, which is why this lives in one place.
// Confirmed live 2026-08-31, all from the same Work Location / Package:
//   "1. Crane Pad"                -> "Crane Pad"
//   "1.1 Pre-Activity Work"       -> "Pre-Activity Work"
//   "1.2 OGL"                     -> "OGL"
//   "1. 2 Stone Column Work"      -> "Stone Column Work"   <-- note the SPACE
//   "1. 3 Post-Activity Work"     -> "Post-Activity Work"  <-- inside the prefix
//   "11. Backfilling (After Mesh)"-> "Backfilling (After Mesh)"
//   "Re-Verification Audit"       -> "Re-Verification Audit" (no prefix at all)
//
// Stone Column's sub-activities render as "1. 2 ..."/"1. 3 ..." while Crane
// Pad's render as "1.1 ..."/"1.2 ...", so an expression that only handles
// "<n>.<n>" silently leaves a stray digit on the front ("2 Stone Column Work")
// and every name comparison then fails. Casing also differs from the activity
// master (live "Boulder laying" vs sheet "Boulder Laying"), so callers should
// compare case-insensitively too — see sameLabel below.
//
// Also worth knowing: the Sub-Activity dropdown is ordered LEXICOGRAPHICALLY by
// that prefix, not by chain order — "1. 2", "1. 3", then "1.1" — so never rely
// on dropdown position to mean sequence.
function stripLabelPrefix(text) {
  return String(text == null ? '' : text)
    .replace(/^\s*\d+(\s*\.\s*\d+)*\s*\.?\s*/, '')
    .trim();
}

// Prefix-insensitive, case-insensitive label comparison.
function sameLabel(a, b) {
  return stripLabelPrefix(a).toLowerCase() === stripLabelPrefix(b).toLowerCase();
}

async function waitAndClick(page, selector, timeout = 10000) {
  await page.waitForSelector(selector, { timeout });
  await page.click(selector);
}

async function waitAndFill(page, selector, value, timeout = 10000) {
  await page.waitForSelector(selector, { timeout });
  await page.fill(selector, value);
}

async function assertText(page, selector, expectedText) {
  const element = page.locator(selector);
  await expect(element).toContainText(expectedText);
}

async function assertVisible(page, selector) {
  const element = page.locator(selector);
  await expect(element).toBeVisible();
}

async function assertURL(page, expectedURL) {
  await expect(page).toHaveURL(expectedURL);
}

async function clearAndFill(page, selector, value) {
  await page.locator(selector).clear();
  await page.locator(selector).fill(value);
}

module.exports = {
  clearBrowserSession,
  waitAndClick,
  waitAndFill,
  assertText,
  assertVisible,
  assertURL,
  clearAndFill,
  adminFreshLogin,
  adminCredentials,
  roleCredentialsFor,
  newModelRoleUser,
  loginAsRole,
  loginAsUser,
  loginAsFlowUser,
  loginFreshRoleSession,
  loginFreshUserSession,
  returnToPulse,
  stripLabelPrefix,
  sameLabel,
};
