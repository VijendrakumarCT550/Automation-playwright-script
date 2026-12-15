const { test } = require('@playwright/test');
const { adminFreshLogin } = require('../../utils/helpers');
const DashboardPage = require('../../pages/DashboardPage');
const DashboardFilterPage = require('../../pages/DashboardFilterPage');

// THROWAWAY, READ-ONLY recon for six new feature items (see
// docs/app-owner-decisions-and-conventions.md for the durable write-up once
// these land). Admin login only (fast/online) — the app owner's own
// screenshots were taken as Admin, and Admin's Dashboard > Detail Records
// table can open any record read-only regardless of who is on its turn.
//
// Env: run with PULSE_ENV=test (set in .env or via cross-env) — the example
// codes below are reportedly on pulse-test. Falls back to logging a miss so
// the real env can be tried next if pulse-test doesn't have them.

const EXAMPLES = {
  rfiHistoryIcon: 'RFI-BESS_PSS-12-BL07-CIV-867',
  rfiChecklistHistory: 'RFI-S05b-BL01-CIV-28',
  ncHistory: 'NC-BESS_PSS-12-BL03-CIV-12',
};

async function openDetailRecordRow(page, dashboard, filter, code, kind) {
  await dashboard.detailRecordsTab.click().catch(() => {});
  if (kind === 'NC') await filter.switchToNC(); else await filter.switchToRFI();
  await page.waitForTimeout(1000);
  const rowCount = await filter.getDataRowCount().catch(() => -1);
  const suffix = code.split('-').slice(-2).join('-'); // e.g. "CIV-867"
  const html0 = await page.content();
  console.log(`    [diag] ${kind} grid rowCount=${rowCount}, page html includes "${suffix}": ${html0.includes(suffix)}, includes full code: ${html0.includes(code)}`);

  // Try the filter drawer's free-text-ish fields first? No code field exists
  // in DashboardFilterPage — so just scan the grid for the code text,
  // scrolling if needed (react-data-grid virtualizes rows).
  const codeCell = page.locator('[role="gridcell"]', { hasText: code });
  let found = false;
  for (let i = 0; i < 40; i++) {
    if (await codeCell.first().isVisible({ timeout: 300 }).catch(() => false)) { found = true; break; }
    const atEnd = await filter.gridRows.first().locator('xpath=ancestor::*[contains(@class,"rdg")]').first()
      .evaluate((el) => { const b = el.scrollTop; el.scrollTop = el.scrollHeight; return el.scrollTop === b; })
      .catch(() => true);
    await page.waitForTimeout(250);
    if (atEnd) break;
  }
  if (!found) return false;

  const row = codeCell.first().locator('xpath=ancestor::*[@role="row"]').first();
  const eye = row.locator('button:has(svg.lucide-eye)').first();
  if (await eye.isVisible({ timeout: 2000 }).catch(() => false)) {
    await eye.click();
  } else {
    // Fall back: the code itself may be a clickable link/cell.
    await codeCell.first().click({ force: true }).catch(() => {});
  }
  await page.waitForTimeout(2000);
  return true;
}

test('recon: history icons, checklist/NC history, step markers, uploads, Users tab', async ({ browser }) => {
  test.setTimeout(20 * 60 * 1000);
  // Root-caused separately (00_inspect_round2b_login_probe.spec.js): the
  // form DOES fill correctly and login DOES succeed — a standalone probe
  // reached /dashboard cleanly. Earlier back-to-back failures in this same
  // session look like transient load/rate flakiness from repeated logins in
  // a short window, not a script or credential bug. Single plain login here;
  // do not hammer it with retries.
  const { context, page, dashboard } = await adminFreshLogin(browser);
  const filter = new DashboardFilterPage(page);

  console.log(`\n=== ENV: ${process.env.BASE_URL} (PULSE_ENV=${process.env.PULSE_ENV || 'unset'}) ===`);

  // ---- Feature 6: Users tab new-tab behaviour ----
  console.log('\n--- Feature 6: Users nav ---');
  try {
    const [popup] = await Promise.all([
      context.waitForEvent('page', { timeout: 5000 }).catch(() => null),
      dashboard.navUsers.click(),
    ]);
    console.log(`  popup opened: ${!!popup}`);
    if (popup) {
      await popup.waitForLoadState('domcontentloaded').catch(() => {});
      console.log(`  popup URL: ${popup.url()}`);
      await popup.close();
    } else {
      console.log(`  same-tab URL after click: ${page.url()}`);
      await page.goBack().catch(() => {});
    }
  } catch (e) { console.log(`  Users nav probe failed: ${e.message}`); }

  // ---- Feature 1 + 2 + 4: known direct URL for RFI-S05b-BL01-CIV-28 ----
  console.log('\n--- Feature 1/2/4: RFI-S05b-BL01-CIV-28 via direct URL ---');
  const knownRfiUrl = `${process.env.BASE_URL}/my-tasks/rfi/4462fed3-5ab1-4652-89ee-dfc94de0b267/view`;
  await page.goto(knownRfiUrl, { waitUntil: 'networkidle', timeout: 30000 }).catch((e) => console.log(`  goto failed: ${e.message}`));
  await page.waitForTimeout(2000);
  await page.screenshot({ path: 'inspect-output/round2/rfi-s05b-bl01-civ-28-page1.png', fullPage: true }).catch(() => {});
  {
    const html = await page.content();
    console.log(`  reached URL: ${page.url()}`);
    console.log(`  has 'CIC'/'C.I.' step text: ${html.includes('CIC') || /C\.I\./.test(html)}`);
    console.log(`  history/clock icon count on page1: ${await page.locator('svg.lucide-history, svg.lucide-clock').count()}`);
    console.log(`  'Hide responses' present: ${html.includes('Hide responses')}`);
    console.log(`  'View all responses' present: ${html.includes('View all responses')}`);
  }

  // ---- Feature 4: RFI record with history (grid search fallback) ----
  console.log('\n--- Feature 1/2/4: RFI record (history icon), grid search ---');
  await dashboard.navDashboard.click().catch(() => {});
  await page.waitForTimeout(1500);
  let gotRfi1 = await openDetailRecordRow(page, dashboard, filter, EXAMPLES.rfiHistoryIcon, 'RFI');
  console.log(`  found ${EXAMPLES.rfiHistoryIcon} on this env: ${gotRfi1}`);
  if (gotRfi1) {
    await page.screenshot({ path: 'inspect-output/round2/rfi-history-icon-page1.png', fullPage: true }).catch(() => {});
    const html = await page.content();
    console.log(`  page has 'Rejected by': ${html.includes('Rejected by')}`);
    console.log(`  page has 'View all responses': ${html.includes('View all responses')}`);
    console.log(`  lucide-history/clock icon count: ${await page.locator('svg.lucide-history, svg.lucide-clock').count()}`);
    console.log(`  CIC/EE/QI step-box text present: ${html.includes('CIC') || html.includes('Contractor Incharge')}`);
  }

  console.log('\n--- Feature 1: RFI checklist history ---');
  await dashboard.navDashboard.click().catch(() => {});
  await page.waitForTimeout(1500);
  let gotRfi2 = await openDetailRecordRow(page, dashboard, filter, EXAMPLES.rfiChecklistHistory, 'RFI');
  console.log(`  found ${EXAMPLES.rfiChecklistHistory} on this env: ${gotRfi2}`);
  if (gotRfi2) {
    await page.screenshot({ path: 'inspect-output/round2/rfi-checklist-history-page1.png', fullPage: true }).catch(() => {});
    // Try to get to the checklist tab/page 2 if there is one.
    const page2 = page.getByText(/checklist/i).first();
    if (await page2.isVisible({ timeout: 2000 }).catch(() => false)) {
      await page2.click().catch(() => {});
      await page.waitForTimeout(1000);
    }
    await page.screenshot({ path: 'inspect-output/round2/rfi-checklist-history-page2.png', fullPage: true }).catch(() => {});
    const html = await page.content();
    console.log(`  page has 'View all responses': ${html.includes('View all responses')}`);
    console.log(`  page has 'Hide responses': ${html.includes('Hide responses')}`);
  }

  // ---- Feature 3 + 4: NC record with history ----
  console.log('\n--- Feature 3/4: NC record ---');
  await dashboard.navDashboard.click().catch(() => {});
  await page.waitForTimeout(1500);
  let gotNc = await openDetailRecordRow(page, dashboard, filter, EXAMPLES.ncHistory, 'NC');
  console.log(`  found ${EXAMPLES.ncHistory} on this env: ${gotNc}`);
  if (gotNc) {
    await page.screenshot({ path: 'inspect-output/round2/nc-history.png', fullPage: true }).catch(() => {});
    const html = await page.content();
    console.log(`  page has 'View all responses': ${html.includes('View all responses')}`);
    console.log(`  CIC/EE/QI step-box text present: ${html.includes('CIC') || html.includes('Contractor Incharge')}`);
  }

  // ---- Feature 5: photo capture label ----
  console.log('\n--- Feature 5: photo capture label ---');
  const useCameraEls = await page.getByText('Use Camera', { exact: false }).count().catch(() => 0);
  const uploadedFromDevice = await page.getByText('Uploaded from device', { exact: false }).count().catch(() => 0);
  console.log(`  'Use Camera' widgets visible on last page: ${useCameraEls}, 'Uploaded from device' text found: ${uploadedFromDevice}`);

  await context.close();
});
