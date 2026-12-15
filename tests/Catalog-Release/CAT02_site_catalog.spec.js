const { test, expect } = require('@playwright/test');
const { drsEnv, loginSuperAdmin } = require('../drs/utils/drs-ui');
const PackagesConfiguratorPage = require('../drs-setting/PackagesConfiguratorPage');
const { expectedNames } = require('../drs-setting/pc-data');
const counter = require('../drs-setting/pc-counter');
const catState = require('./cat-state');

// ===========================================================================
// Catalog-Release — 02. SITE-SPECIFIC CATALOG.
//
// Builds "<Catalog-Release site> v1" as its OWN chain, a copy of "All sites
// v1" (app owner, 2026-12-15: same explicit-v1-source instruction as CAT01 -
// "also same for site specific" - and per docs/drs-catalog-versions-and-so-
// lines.md §Live 2026-10-15: "with All sites v1 selected, New draft for
// [site] produced [site] v1 as a copy of All sites v1" - this is the
// documented, confirmed mechanism, not a guess).
//
// RUNS IN PARALLEL WITH CAT01 (app owner, 2026-12-15 - "we can have parallel
// worker for catalog creation ... it will save time"): this spec only ever
// touches the "<site>" chain, CAT01 only the "All sites" chain - two
// different chains, each a separate browser context/session, so there is no
// shared mutable UI state between them (the Packages Configurator's "one
// open draft per chain" rule is per-chain, not global). Safe to run both at
// once, each in its own terminal / background task.
//
// Same build options as CAT01: no checklists, Civil + Electrical, next free
// counter codes (the shared counter file serializes CAT01 and CAT02's
// reservations against each other even when both run at once - pc-counter.js
// takes a file lock per reserve()).
//
// Run:
//   npx cross-env DRS_ENV=dev playwright test --project=catalog-release tests/Catalog-Release/CAT02_site_catalog.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const SOURCE_LABEL = 'All sites v1';
const PACKAGES = ['Civil', 'Electrical'];

test('CAT02. the Catalog-Release site version is drafted from All sites v1, built (Civil + Electrical), and locked', async ({ browser }) => {
  test.setTimeout(40 * 60 * 1000);
  const context = await browser.newContext({ viewport: { width: 1700, height: 1100 } });
  const page = await context.newPage();
  try {
    await loginSuperAdmin(page, ENV);
    const pc = new PackagesConfiguratorPage(page, ENV.baseUrl);

    const run = catState.currentRun(ENV);
    if (!run) throw new Error('no Catalog-Release run recorded - run CAT00_site_setup first');
    const SITE = run.site;

    if (run.siteCatalog && run.siteCatalog.status === 'locked') {
      console.log(`  site catalog already locked: ${run.siteCatalog.label} ${JSON.stringify(run.siteCatalog.codes)}`);
      return;
    }

    await pc.goto();
    await pc.selectProjectTypeAndSite(SITE);

    let label = run.siteCatalog && run.siteCatalog.label;
    if (!label) {
      await pc.chooseVersion(SOURCE_LABEL);
      const created = await pc.newDraftFrom(SITE, SOURCE_LABEL);
      label = created.label;
      console.log(`  New draft from "${SOURCE_LABEL}" -> "${label}" (HTTP ${created.status})`);
      catState.patchCurrentRun(ENV, {
        siteCatalog: { label, source: SOURCE_LABEL, status: 'drafted', draftedAt: new Date().toISOString() },
      });
    } else {
      await pc.openDraft(label);
      console.log(`  resuming draft ${label}`);
    }

    let codes = run.siteCatalog && run.siteCatalog.codes;
    if (!codes) {
      codes = {};
      for (const pkg of PACKAGES) {
        const r = counter.reserve(ENV.key, pkg, await pc.usedLetters(pkg));
        codes[pkg] = r.codes;
      }
      catState.patchCurrentRun(ENV, {
        siteCatalog: { ...catState.currentRun(ENV).siteCatalog, codes },
      });
      console.log(`  reserved codes: ${JSON.stringify(codes)}`);
    }

    for (const pkg of PACKAGES) {
      for (const L of codes[pkg]) {
        await pc.buildLetter(L, pkg);
        console.log(`  ${pkg} / ${L}: built`);
      }
    }

    for (const pkg of PACKAGES) {
      for (const L of codes[pkg]) {
        const { missing, wrongChecklist, missingDependency } = await pc.verifyLetter(L, pkg);
        const total = expectedNames(L).length;
        console.log(`  ${label} / ${pkg} / ${L}: ${total - missing.length}/${total} nodes`);
        expect(missing, `${label}: ${pkg} / ${L} nodes missing`).toEqual([]);
        expect(wrongChecklist, `${label}: ${pkg} / ${L} checkpoints without their checklist`).toEqual([]);
        expect(missingDependency, `${label}: ${pkg} / ${L} checkpoints without their dependency`).toEqual([]);
      }
    }
    catState.patchCurrentRun(ENV, {
      siteCatalog: { ...catState.currentRun(ENV).siteCatalog, status: 'built' },
    });

    const lock = await pc.lockVersion(label, `Catalog-Release ${SITE}: site build from All sites v1 (${JSON.stringify(codes)})`);
    console.log(`  lock -> HTTP ${lock.status}`);
    expect(lock.status, `lock of ${label} answered ${lock.status}: ${lock.body.slice(0, 400)}`).toBeLessThan(300);

    await pc.goto();
    await pc.selectProjectTypeAndSite(SITE);
    const offered = await pc.optionLabels('Catalog version');
    const lockedRe = new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\.\\d+)?\\s+—\\s+locked$`, 'i');
    expect(offered.some((l) => lockedRe.test(l)), `${label} not listed as locked (offered: ${JSON.stringify(offered)})`).toBe(true);
    const lockedLabel = offered.find((l) => lockedRe.test(l));

    catState.patchCurrentRun(ENV, {
      siteCatalog: { ...catState.currentRun(ENV).siteCatalog, status: 'locked', lockedLabel, lockedAt: new Date().toISOString() },
    });
    console.log(`  site catalog locked: ${label} (${lockedLabel}) codes ${JSON.stringify(codes)}`);
  } finally {
    await context.close();
  }
});
