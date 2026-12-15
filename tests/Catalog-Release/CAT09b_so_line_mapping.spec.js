const { test, expect } = require('@playwright/test');
const { drsEnv, loginSuperAdmin, openCombobox } = require('../drs/utils/drs-ui');
const catState = require('./cat-state');

// ===========================================================================
// Catalog-Release — 09b. SO LINE MAPPING.
//
// Maps each of CAT09a's line shells to their planned pair of sub-activities
// - the second half of generating a WMC. Reuses Pulse+DRS_Smoke's PDS07
// (itself ported from tests/drs/setup/D06_so_line_mapping.spec.js) exact,
// proven interaction pattern byte for byte: the Sub Activity picker is a
// multi-select that stays open; a chip reads
// "<UOM> - <name> — <type> · <version> —".
//
// Needs CAT09a_so_lines. Run:
//   npx cross-env DRS_ENV=dev playwright test --project=catalog-release tests/Catalog-Release/CAT09b_so_line_mapping.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const tagOf = (version) => `· ${version} —`;
const isSub = (text, name, version) => new RegExp(` - ${esc(name)} — .*${esc(tagOf(version))}`).test(text);

let context, page, run;

async function openLineMapping(soNumber) {
  await page.goto(`${ENV.baseUrl}/projects/${run.project.id}/configuration?step=so_line_mapping`);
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
  run = catState.currentRun(ENV);
  expect(run, 'no Catalog-Release run recorded - run CAT00 first').toBeTruthy();
  expect(run.soLines && run.soLines.linesAdded, 'no SO lines recorded - run CAT09a_so_lines first').toBe(true);
  expect(run.serviceOrder, 'no SO recorded - run CAT08 first').toBeTruthy();

  context = await browser.newContext({ viewport: { width: 1700, height: 1100 } });
  page = await context.newPage();
  await loginSuperAdmin(page, ENV);
});

test.afterAll(async () => {
  if (context) await context.close();
});

test('CAT09b. every SO line holds its planned pair of sub-activities', async () => {
  test.setTimeout(30 * 60 * 1000);
  const soNumber = run.serviceOrder.number;
  const lines = run.soLines.lines;
  console.log(`\n  SO ${soNumber}: ${lines.length} line(s)`);
  await openLineMapping(soNumber);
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
      expect(t, `line ${key}: "${n}" of ${line.version} not offered - mapped in SO Configuration (CAT09)? ` +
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
  console.log(`  SO ${soNumber}: sub-activities added ${added}`);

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
    await openLineMapping(soNumber);
  }

  for (const line of lines) {
    const key = `${line.lineNumber}-${line.serviceItemNo}`;
    const after = await mappedSubs(lineCard(line));
    expect(after.length, `line ${key} holds ${after.length} sub-activities, planned ${line.subActivities.length}: ${JSON.stringify(after)}`)
      .toBe(line.subActivities.length);
    for (const n of line.subActivities) {
      expect(after.some((m) => isSub(m, n, line.version)), `line ${key}: "${n}" missing after save`).toBe(true);
    }
  }

  catState.patchCurrentRun(ENV, {
    soLines: { ...catState.currentRun(ENV).soLines, mapped: true, mappedAt: new Date().toISOString() },
  });
});
