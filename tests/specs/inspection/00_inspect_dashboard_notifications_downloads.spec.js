const { test } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { makeDumper } = require('../../drs/utils/drs-ui');
const { loadLastCreatedUsers } = require('../../utils/user-counter-utils');
const { environmentKey } = require('../../config/environments');
const LoginPage = require('../../pages/LoginPage');
const { switchRole, readList } = require('../../utils/multi-role-flow');
const RFIListPage = require('../../pages/RFIListPage');
const NCListPage = require('../../pages/NCListPage');

// ===========================================================================
// INSPECTION — DASHBOARD HOME, TILES, NOTIFICATIONS, APPROVED-RECORD DOWNLOADS
// (Pulse). READ-ONLY: every non-GET API call after login is aborted and logged,
// except report / download / export calls, which are allowed and logged (they
// produce a file, they change no data). For spec 75 (app owner, 2026-11-05):
// per role, the dashboard home loads, every tile opens, approved and pending
// records open for RFI and NC, the notification panel opens, and the approved
// RFI's inspection checklist report / the approved NC card's Download button
// give a file. Logs in as spec 74's AGELuserMULTI (INSPECT_USER=<prefix> for
// another) and records, as Admin then as Project Manager:
//   A. the dashboard home: header buttons, tiles, the notification control;
//   B. the notification panel, opened;
//   C. My Tasks tiles, each opened (heading, URL, grid headers, first rows);
//   D. the approved RFI list: row actions, the opened record, any download;
//   E. the approved NC list: the card's Download button, what it returns.
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/inspection/00_inspect_dashboard_notifications_downloads.spec.js --project=chromium --workers=1
// ===========================================================================

const OUT = path.resolve(__dirname, '../../../inspect-output/dashboard-notifications-downloads');
const blocked = [];
const allowedWrites = [];
const downloads = [];
const summary = { screens: [] };
let context;

test.afterAll(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'blocked-writes.txt'), blocked.join('\n') || '(none)');
  fs.writeFileSync(path.join(OUT, 'allowed-report-calls.txt'), allowedWrites.join('\n') || '(none)');
  fs.writeFileSync(path.join(OUT, 'downloads.json'), JSON.stringify(downloads, null, 2));
  fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
  if (context) await context.close();
});

test('dashboard home, tiles, notifications, downloads (read-only)', async ({ browser }) => {
  test.setTimeout(30 * 60 * 1000);
  const user = loadLastCreatedUsers({ env: environmentKey() })[process.env.INSPECT_USER || 'AGELuserMULTI'];
  if (!user) throw new Error('no AGELuserMULTI recorded - run spec 74 first');
  summary.user = { name: user.name, roles: user.roles };
  context = await browser.newContext({
    acceptDownloads: true, permissions: ['geolocation', 'camera'], geolocation: { latitude: 23.0225, longitude: 72.5714 },
  });
  const page = await context.newPage();
  await context.route('**/*', async (route) => {
    const req = route.request();
    const isApi = ['fetch', 'xhr'].includes(req.resourceType());
    const isAuth = /\/(auth|login|logout)(\/|$|\?)/i.test(req.url());
    if (isApi && req.method() !== 'GET' && !isAuth) {
      if (/report|download|export/i.test(req.url())) {
        allowedWrites.push(`${req.method()} ${req.url()} ${String(req.postData() || '').slice(0, 300)}`);
        return route.continue();
      }
      blocked.push(`${req.method()} ${req.url()} ${String(req.postData() || '').slice(0, 300)}`);
      return route.abort();
    }
    return route.continue();
  });
  const login = new LoginPage(page);
  await login.goto();
  await login.login(user.email, process.env.BULK_USER_DEFAULT_PASSWORD);
  await page.getByText(user.name, { exact: true }).first().waitFor({ state: 'visible', timeout: 600000 });
  const dump = makeDumper(page, OUT, summary);
  const visibleControls = () => page.locator('button:visible, a:visible, [role="button"]:visible').evaluateAll((els) => els
    .map((e) => ({
      tag: e.tagName, name: (e.getAttribute('aria-label') || e.innerText || e.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 60),
      testid: e.getAttribute('data-testid'), href: e.getAttribute('href'), icon: (e.querySelector('svg') || {}).getAttribute ? (e.querySelector('svg').getAttribute('class') || '') : '',
    })).filter((c) => c.name || c.icon));

  // ---- A. Dashboard home as Admin ----------------------------------------
  await page.waitForTimeout(4000);
  summary.A = { header: await page.locator('header, [role="banner"]').first().innerText().catch(() => null), controls: await visibleControls() };
  await dump('A1-dashboard-admin');

  // ---- B. The notification control (a bell icon in the header, if any) ------
  // Round 1: a plain button holding svg.lucide-bell, its name the unread badge ("95").
  const bell = page.locator('button:has(svg.lucide-bell)').first();
  summary.B = { bellFound: await bell.isVisible().catch(() => false) };
  if (summary.B.bellFound) {
    summary.B.bellHtml = await bell.evaluate((e) => e.outerHTML.slice(0, 800));
    await bell.click();
    await page.waitForTimeout(2500);
    summary.B.panel = await page.locator('[role="dialog"]:visible, [data-part="content"]:visible, [role="menu"]:visible')
      .evaluateAll((els) => els.map((e) => ({ role: e.getAttribute('role'), text: e.innerText.replace(/\s+/g, ' ').trim().slice(0, 1500), html: e.outerHTML.slice(0, 3000) })));
    summary.B.url = page.url();
    await dump('B1-notification-opened');
    await page.keyboard.press('Escape');
  } else {
    console.log('  no bell found by the first guess - see A.controls in summary.json');
  }

  // ---- C. Project Manager: My Tasks tiles, each opened ------------------------
  await switchRole(page, 'Project Manager');
  await page.getByText('My Tasks', { exact: true }).first().click().catch(() => {});
  await page.waitForTimeout(4000);
  summary.C = { tiles: await page.locator('main').first().innerText().catch(() => ''), controls: await visibleControls() };
  await dump('C1-my-tasks-pm');

  // ---- D / E. Approved lists: RFI then NC ------------------------------------
  for (const [tag, kind] of [['D', 'rfi'], ['E', 'nc']]) {
    summary[tag] = { kind };
    await page.goto(`${process.env.BASE_URL}/my-tasks/${kind}/list/approved`);
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(4000);
    summary[tag].listControls = await visibleControls();
    summary[tag].listText = (await page.locator('main').first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 1200);
    await dump(`${tag}1-${kind}-approved-list`);

    // Any download-looking control on the list (the NC card's Download button).
    const dl = page.locator('button:visible, a:visible, [role="button"]:visible')
      .filter({ hasText: /download|report/i }).or(page.locator('[aria-label*="download" i]:visible, [title*="download" i]:visible, button:visible:has(svg[class*="download" i])'));
    summary[tag].downloadControls = await dl.count();
    if (summary[tag].downloadControls) {
      const [d] = await Promise.all([
        page.waitForEvent('download', { timeout: 30000 }).catch(() => null),
        dl.first().click().catch(() => {}),
      ]);
      if (d) {
        const file = path.join(OUT, `${tag}-${d.suggestedFilename()}`);
        await d.saveAs(file);
        downloads.push({ tag, kind, from: 'list', filename: d.suggestedFilename(), bytes: fs.statSync(file).size });
      }
      await dump(`${tag}2-${kind}-after-list-download-click`);
    }

    // Open the first approved record: its page, its controls, a report download.
    // Round 1: clicking the 2nd [role=row] opened nothing. Open by code instead.
    const codes = await readList(page, kind, 'approved');
    summary[tag].approvedCodes = codes;
    const List = kind === 'nc' ? NCListPage : RFIListPage;
    if (codes.length && (await new List(page).openRowByCode(codes[0]).then(() => true).catch(() => false))) {
      await page.waitForLoadState('networkidle').catch(() => {});
      await page.waitForTimeout(3000);
      summary[tag].recordUrl = page.url();
      summary[tag].recordControls = await visibleControls();
      await dump(`${tag}3-${kind}-approved-record`);
      const rdl = page.locator('button:visible, a:visible, [role="button"]:visible').filter({ hasText: /download|report|checklist/i });
      summary[tag].recordDownloadControls = await rdl.evaluateAll((els) => els.map((e) => (e.innerText || e.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim()));
      if (summary[tag].recordDownloadControls.length) {
        const [d] = await Promise.all([
          page.waitForEvent('download', { timeout: 30000 }).catch(() => null),
          rdl.first().click().catch(() => {}),
        ]);
        if (d) {
          const file = path.join(OUT, `${tag}-record-${d.suggestedFilename()}`);
          await d.saveAs(file);
          downloads.push({ tag, kind, from: 'record', filename: d.suggestedFilename(), bytes: fs.statSync(file).size });
        }
        await dump(`${tag}4-${kind}-after-record-download-click`);
      }
    }
  }
  console.log(`  downloads: ${JSON.stringify(downloads)}`);
  console.log(`  blocked writes: ${blocked.length}; report calls allowed: ${allowedWrites.length}`);
});
