const { test, expect } = require('@playwright/test');
const path = require('path');
const { drsEnv, loginSuperAdmin, makeDumper } = require('../utils/drs-ui');
const state = require('../utils/drs-state');
const DATA = require('../drs-data');
const { DrsProjectPage, buildLocationCsv, writeCsv } = require('../pages/DrsProjectPage');

// ===========================================================================
// E02 — GROW AN EXISTING PROJECT'S PLAIN BLxx GROUND (app owner, 2026-11-27).
//
// Some Pulse integration specs (e.g. IN07, the full negative-authorisation
// matrix - every hierarchy role needs its own untouched area) need more plain
// BL work areas than a project was first built with (D02's default is 2). The
// Locations CSV import is upsert-by-(parent, name) and never deletes, so this
// rebuilds the FULL desired location CSV - BL01..BL<DRS_WORK_AREAS>, the
// existing linear areas (Culvert-01/Drain-01/Road-01), AND every catalog-
// version Work Area the project already has, unchanged by name - and imports
// it in ONE pass: existing areas re-upsert as a no-op, only the new BL<nn>s
// are actually created.
//
// Version areas are NOT regenerated via drs-data.js's versionAreaNames (which
// numbers them to continue after the NEW plain count, e.g. BL14 AS-v2) -
// doing so would create DUPLICATES of the project's real version areas
// (BL03 AS-v2 etc.) under new names. Passed through by their recorded name and
// the fixed 60-section size every version area is built with (drs-data.js
// versionAreas), so they land on the exact same nodes.
//
// DRS_WORK_AREAS: the target total plain BL count (default 13, the full
// hierarchy-role ground IN07 / the smoke chain needs).
//
// Run:  $env:DRS_PROJECT_TAG="25112026-IFM"; $env:DRS_WORK_AREAS="13"
//       npx cross-env DRS_ENV=dev playwright test --project=drs tests/drs/extend/E02_add_plain_work_areas.spec.js --workers=1
//
// MUST BE FOLLOWED BY A D05 RE-RUN (found live 2026-11-30, project
// 30112026-DKS): this script only imports + pins the new BLxx areas to their
// catalog version - it does NOT touch SO Configuration. A Work Area with no
// SO Configuration cell is invisible in the Pulse RFI/NC Work Area picker
// even though it exists and is pinned in DRS, so a new area added here will
// silently fail to appear in Pulse until D05 is re-run on the same tag:
//   DRS_PROJECT_TAG=<tag> npx playwright test --project=drs tests/drs/setup/D05_so_configuration.spec.js --workers=1
// (D05 is itself resumable via DRS_PROJECT_TAG on an already-finished
// project, and idempotent - it only sets cells that are missing.)
// ===========================================================================

const ENV = drsEnv();
const OUT = path.resolve(__dirname, '../../../drs-explore/stage-e02');
const TARGET_WORK_AREAS = Number(process.env.DRS_WORK_AREAS || 13);
const VERSION_AREA_SECTIONS = 60; // drs-data.js versionAreas: every version area is built with 60 sections

// Sub-versions (2026-11-27, same tolerance as D03_pin_catalog_version.spec.js's
// own onMainVersion): the tree badge reads the resolved SUB-version
// ("All sites v1.1"), not the bare main-version label a pin is made with
// ("All sites v1") - never exact-string compare the two.
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const onMainVersion = (badge, label) => badge === label || new RegExp(`^${escapeRegExp(label)}\\.\\d+$`).test(badge);

test.describe.configure({ mode: 'serial' });
let context, page, dump, run;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(5 * 60 * 1000);
  expect(process.env.DRS_PROJECT_TAG, 'set DRS_PROJECT_TAG to the EXISTING project to extend').toBeTruthy();
  run = state.targetProject(ENV.key, 'D5');
  expect(run, `no project ${process.env.DRS_PROJECT_TAG} on ${ENV.key}`).toBeTruthy();
  expect(run.stagesDone, `${run.name}: finish D02 (D4/D5) on it first`).toContain('D5');
  context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  page = await context.newPage();
  await loginSuperAdmin(page, ENV);
  dump = makeDumper(page, OUT, { screens: [] });
});

test.afterAll(async () => { if (context) await context.close(); });

test(`E02. grow ${process.env.DRS_PROJECT_TAG || '(project)'} to ${TARGET_WORK_AREAS} plain BL areas`, async () => {
  test.setTimeout(15 * 60 * 1000);
  const currentPlainCount = Math.max(0, ...run.workAreas
    .filter((wa) => /^BL\d+$/i.test(wa))
    .map((wa) => Number(wa.match(/^BL(\d+)$/i)[1])));
  if (currentPlainCount >= TARGET_WORK_AREAS) {
    console.log(`  ${run.name} already has ${currentPlainCount} plain BL area(s) - nothing to add`);
    return;
  }

  const versionAreas = run.workAreas
    .filter((wa) => DATA.isVersionArea(wa))
    .map((name) => ({ name, sections: VERSION_AREA_SECTIONS }));
  console.log(`  ${run.name}: ${currentPlainCount} -> ${TARGET_WORK_AREAS} plain BL area(s)` +
    `, preserving ${versionAreas.length} version area(s): ${versionAreas.map((a) => a.name).join(', ') || '(none)'}`);

  const csvPath = writeCsv(
    path.join(OUT, `extend-${run.tag}-to-${TARGET_WORK_AREAS}.csv`),
    buildLocationCsv({
      cluster: run.cluster, site: run.site, workLocation: run.workLocation,
      workAreas: TARGET_WORK_AREAS, extraAreas: versionAreas, linearAreas: true,
    }),
  );

  const projects = new DrsProjectPage(page, ENV.baseUrl);
  await projects.gotoLocationStep(run.id);
  await projects.chooseClusterSite(run.cluster, run.site);
  const res = await projects.importCsv(csvPath);
  console.log(`  import -> HTTP ${res.status}: ${res.body.slice(0, 200)}`);
  expect(res.status, `import answered ${res.status}: ${res.body.slice(0, 300)}`).toBeLessThan(300);

  await projects.gotoLocationStep(run.id);
  const wl = projects.treeItem(run.workLocation, 1);
  await wl.waitFor({ state: 'visible', timeout: 30000 });
  if ((await wl.getAttribute('aria-expanded')) !== 'true') { await wl.click(); await page.waitForTimeout(1500); }

  const newPlainAreas = Array.from({ length: TARGET_WORK_AREAS }, (_, i) => `BL${String(i + 1).padStart(2, '0')}`);
  for (const wa of newPlainAreas) {
    await expect(projects.treeItem(wa, 2), `${wa} not in the tree after import`).toBeVisible({ timeout: 30000 });
  }
  const workAreas = [...new Set([...run.workAreas, ...newPlainAreas])];
  run = state.upsertProject(ENV.key, run.tag, { workAreas });
  console.log(`  ${run.name}: now ${workAreas.length} Work Area(s) total`);
  await dump('tree-after-growth');
});

test('E02b. pin every new plain BL area to the default catalog version', async () => {
  test.setTimeout(15 * 60 * 1000);
  const label = DATA.catalogOptionLabel; // "All sites v1" - what every plain BL area is pinned to (D03)
  const projects = new DrsProjectPage(page, ENV.baseUrl);
  await projects.gotoLocationStep(run.id);
  const wl = projects.treeItem(run.workLocation, 1);
  await wl.waitFor({ state: 'visible', timeout: 30000 });
  if ((await wl.getAttribute('aria-expanded')) !== 'true') { await wl.click(); await page.waitForTimeout(1000); }

  const plainAreas = run.workAreas.filter((wa) => /^BL\d+$/i.test(wa));
  const pinned = { ...(run.pinned || {}) };
  let changed = 0;
  for (const wa of plainAreas) {
    const current = await projects.workAreaVersionBadge(wa, { label: true });
    if (onMainVersion(current, label)) {
      console.log(`  ${wa}: already ${current || label}`);
      pinned[wa] = current || label;
      continue;
    }
    expect(current, `${wa} is already pinned to "${current}", planned "${label}" - not changing a pin`).toBe('');
    const res = await projects.pinWorkAreaVersion(run.workLocation, wa, label.match(/v\d+$/)[0], label);
    console.log(`  ${wa}: ${res.method} -> HTTP ${res.status}`);
    expect(res.status, `pin for ${wa}: ${res.body.slice(0, 300)}`).toBeLessThan(300);
    changed += 1;
    await projects.collapseWorkArea(wa);
  }
  console.log(`  pinned ${changed} new Work Area(s)`);

  await projects.gotoLocationStep(run.id);
  const wl2 = projects.treeItem(run.workLocation, 1);
  await wl2.waitFor({ state: 'visible', timeout: 30000 });
  if ((await wl2.getAttribute('aria-expanded')) !== 'true') { await wl2.click(); await page.waitForTimeout(1500); }
  for (const wa of plainAreas) {
    const badge = await projects.workAreaVersionBadge(wa, { label: true });
    expect(onMainVersion(badge, label), `${wa}: tree shows "${badge}" after pinning ${label}`).toBe(true);
    pinned[wa] = badge;
  }
  run = state.upsertProject(ENV.key, run.tag, { pinned });
  await dump('tree-after-pinning');
});
