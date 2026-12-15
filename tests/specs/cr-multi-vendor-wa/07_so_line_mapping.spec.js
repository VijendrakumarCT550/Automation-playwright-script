const { test, expect } = require('@playwright/test');
const { drsEnv, loginSuperAdmin, openCombobox } = require('../../drs/utils/drs-ui');
const state = require('../../drs/utils/drs-state');
const MVG = require('./cr-mvg-data');
const { stateKey, currentProject } = require('./cr-mvg-state');

// ===========================================================================
// CR MULTI-VENDOR WA GROUND — 07. SO LINE MAPPING.
// docs/cr-multi-vendor-wa-ground.md.
//
// Maps each SO's lines (06_so_lines) to their planned sub-activities
// (cr-mvg-data.js soLinePlan). Reuses tests/drs/setup/D06_so_line_mapping
// .spec.js's own proven interaction pattern (the Sub Activity picker is a
// multi-select that stays open; a chip reads "<UOM> - <name> — <type> ·
// <version> —"), just driven off this ground's own plan instead of D06's.
//
// Needs 06_so_lines. Run:
//   npx cross-env DRS_ENV=dev playwright test --project=chromium tests/specs/cr-multi-vendor-wa/07_so_line_mapping.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const STATE_KEY = stateKey(ENV);
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const tagOf = (version) => `· ${version} —`;
const isSub = (text, name, version) => new RegExp(` - ${esc(name)} — .*${esc(tagOf(version))}`).test(text);

let context, page, project;

async function openLineMapping(soNumber) {
  await page.goto(`${ENV.baseUrl}/projects/${project.id}/configuration?step=so_line_mapping`);
  const so = page.getByRole('combobox', { name: 'Select a service order' });
  await so.waitFor({ state: 'visible', timeout: 60000 });
  const current = (await so.inputValue().catch(() => '')).trim();
  if (!current.startsWith(soNumber)) {
    await openCombobox(page, so);
    await page.locator('[role="option"]:visible').filter({ hasText: soNumber }).first().click();
  }
  await expect(so).toHaveValue(new RegExp(`^${esc(soNumber)}`), { timeout: 15000 });
  await page.getByText(/S\.O\. Activity/).first().waitFor({ state: 'visible', timeout: 30000 });
  await page.waitForTimeout(1000);
}

function lineCard(line) {
  const caption = new RegExp(`^\\s*${line.lineNumber}-${line.serviceItemNo}\\s+S\\.O\\. Activity`);
  return page.getByText(caption).first().locator('xpath=ancestor::div[.//*[@role="combobox"]][1]');
}

async function mappedSubs(card) {
  const texts = await card.evaluate((root) => [...root.querySelectorAll('p, span, div')]
    .filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && /—\s*\w+\s*·/.test(n.textContent || '')))
    .filter((el) => !el.closest('[role="listbox"], [role="option"], [data-scope="combobox"][data-part="content"]'))
    .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; })
    .map((el) => el.textContent.trim()));
  return [...new Set(texts.filter((t) => t.length < 200))];
}

async function openPicker(card) {
  const picker = card.locator('[role="combobox"]').first();
  await picker.scrollIntoViewIfNeeded();
  await openCombobox(page, picker);
  return (await page.locator('[role="option"]:visible').allInnerTexts()).map((t) => t.trim()).filter(Boolean);
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  project = currentProject(ENV);
  expect(project, `no project recorded for ${STATE_KEY} - run 01_project_setup first`).toBeTruthy();
  context = await browser.newContext({ viewport: { width: 1700, height: 1100 } });
  page = await context.newPage();
  await loginSuperAdmin(page, ENV);
});

test.afterAll(async () => {
  if (context) await context.close();
});

// Scoped to THIS project, not the shared env record - see
// 02_vendors_and_service_orders.spec.js's comment on the 2026-11-30 bug.
// `project` is only assigned inside beforeAll, so this must stay a function
// (not a module-level const) to read it after that point.
const serviceOrders = () => project.serviceOrders || {};
const plan = MVG.soLinePlan();

for (const [soKey, lines] of Object.entries(plan)) {
  test(`07. ${soKey}: every line holds its planned sub-activities`, async () => {
    test.setTimeout(20 * 60 * 1000);
    const so = serviceOrders()[soKey];
    expect(so, `no recorded SO "${soKey}" - run 02/06 first`).toBeTruthy();
    console.log(`\n  SO ${so.number} (${soKey}): ${lines.length} line(s)`);
    await openLineMapping(so.number);
    let added = 0;

    for (const line of lines) {
      const key = `${line.lineNumber}-${line.serviceItemNo}`;
      const card = lineCard(line);
      await card.waitFor({ state: 'visible', timeout: 30000 });
      const before = await mappedSubs(card);
      const missing = line.subActivities.filter((n) => !before.some((m) => isSub(m, n, line.version)));
      if (!missing.length) {
        console.log(`    ${key} (${line.version}): already holds ${line.subActivities.join(' + ')}`);
        continue;
      }

      const offered = await openPicker(card);
      const pick = missing.map((n) => {
        const t = offered.find((o) => isSub(o, n, line.version));
        expect(t, `${soKey} line ${key}: "${n}" of ${line.version} not offered - mapped in SO Configuration (05)? ` +
          `Offered: ${JSON.stringify(offered.slice(0, 12))}`).toBeTruthy();
        return t;
      });
      console.log(`    ${key} (${line.version}): + ${pick.join(' | ')}`);

      for (const text of pick) {
        const opt = page.locator('[role="option"]:visible').filter({ hasText: text }).first();
        if (!(await opt.isVisible().catch(() => false))) {
          await openPicker(card);
          await opt.waitFor({ state: 'visible', timeout: 10000 });
        }
        await opt.click();
        await page.waitForTimeout(250);
        added += 1;
      }
      await page.keyboard.press('Escape').catch(() => {});
      await page.waitForTimeout(300);
    }
    console.log(`  SO ${so.number}: sub-activities added ${added}`);

    if (added) {
      const response = page.waitForResponse(
        (r) => ['POST', 'PUT', 'PATCH'].includes(r.request().method()) && /\/api\//.test(r.url())
          && !/\/api\/v1\/query\//.test(r.url()),
        { timeout: 90000 },
      );
      await page.getByRole('button', { name: 'Save' }).click();
      const res = await response;
      const body = await res.text().catch(() => '');
      console.log(`  save -> ${res.request().method()} HTTP ${res.status()} ${body.slice(0, 200)}`);
      expect(res.status(), `SO line mapping save answered ${res.status()}: ${body.slice(0, 300)}`).toBeLessThan(300);
      await openLineMapping(so.number);
    }

    for (const line of lines) {
      const key = `${line.lineNumber}-${line.serviceItemNo}`;
      const after = await mappedSubs(lineCard(line));
      expect(after.length, `${soKey} line ${key} holds ${after.length} sub-activities, planned ${line.subActivities.length}: ${JSON.stringify(after)}`)
        .toBe(line.subActivities.length);
      for (const n of line.subActivities) {
        expect(after.some((m) => isSub(m, n, line.version)), `${soKey} line ${key}: "${n}" missing after save`).toBe(true);
      }
    }
  });
}
