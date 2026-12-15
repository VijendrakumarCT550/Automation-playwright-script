const { test, expect } = require('@playwright/test');
const { drsEnv, loginSuperAdmin } = require('../drs/utils/drs-ui');
const PackagesConfiguratorPage = require('../drs-setting/PackagesConfiguratorPage');
const { expectedNames } = require('../drs-setting/pc-data');
const counter = require('../drs-setting/pc-counter');
const catState = require('./cat-state');

// ===========================================================================
// Catalog-Release — 01. ALL-SITE CATALOG.
//
// Builds a fresh version on the REAL, shared, env-wide "All sites" chain
// (app owner, 2026-12-15 - explicitly authorized after being told this is
// irreversible and visible to every site/project on drs-dev that has no
// catalog of its own pinned: "Real All-Sites chain (as literally planned)").
//
// SOURCED EXPLICITLY FROM "All sites v1" (app owner, 2026-12-15 - "make root
// section should be your all site v1 so we get root set of catalog no
// PCQC,PEQE format it will be easy to handle otherwise will get confuse"),
// NOT from catalog_site_versions.spec.js's own chain-stepper (which assumed
// it had the full picture of the "All sites" chain and would have drafted
// from whatever it last recorded - it had only recorded through "All sites
// v2", but the live chain already held v1.1/v2.0/v3.0 locked by other
// work). A first attempt this way DID draft from the wrong source ("All
// sites v2") and was caught and discarded before building anything (round
// 37 inspection) - this spec picks the source version explicitly every time
// so that mistake can't repeat.
//
// Builds its own fresh Civil + Electrical codes (next free counter, same
// shared tests/fixtures/drs/catalog-counter.json every Packages Configurator
// build draws from - nothing to do with "01" specifically), no checklists
// (CHECKLIST_AUTHORING_DISABLED is still a live concern elsewhere, and this
// ground doesn't need them). Records the result on the CURRENT Catalog-
// Release run (cat-state.js) as `allSiteCatalog`, not in the shared
// drs-setup.json `catalogs["All sites"]` array catalog_site_versions.spec.js
// owns - this is a one-off root build, not a step in that script's own chain.
//
// Run:
//   npx cross-env DRS_ENV=dev playwright test --project=catalog-release tests/Catalog-Release/CAT01_all_site_catalog.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const SITE = 'All sites';
const SOURCE_LABEL = 'All sites v1';
const PACKAGES = ['Civil', 'Electrical'];

test('CAT01. a fresh version is drafted from All sites v1, built (Civil + Electrical), and locked', async ({ browser }) => {
  test.setTimeout(40 * 60 * 1000);
  const context = await browser.newContext({ viewport: { width: 1700, height: 1100 } });
  const page = await context.newPage();
  try {
    await loginSuperAdmin(page, ENV);
    const pc = new PackagesConfiguratorPage(page, ENV.baseUrl);

    const run = catState.currentRun(ENV);
    if (!run) throw new Error('no Catalog-Release run recorded - run CAT00_site_setup first');

    // ---- resume if a prior attempt already got this far ----
    if (run.allSiteCatalog && run.allSiteCatalog.status === 'locked') {
      console.log(`  all-site catalog already locked: ${run.allSiteCatalog.label} ${JSON.stringify(run.allSiteCatalog.codes)}`);
      return;
    }

    await pc.goto();
    await pc.selectProjectTypeAndSite(SITE);

    let label = run.allSiteCatalog && run.allSiteCatalog.label;
    if (!label) {
      await pc.chooseVersion(SOURCE_LABEL);
      const created = await pc.newDraftFrom(SITE, SOURCE_LABEL);
      label = created.label;
      console.log(`  New draft from "${SOURCE_LABEL}" -> "${label}" (HTTP ${created.status})`);
      catState.patchCurrentRun(ENV, {
        allSiteCatalog: { label, source: SOURCE_LABEL, status: 'drafted', draftedAt: new Date().toISOString() },
      });
    } else {
      await pc.openDraft(label);
      console.log(`  resuming draft ${label}`);
    }

    // ---- codes: reserved once, before any node is created ----
    let codes = run.allSiteCatalog && run.allSiteCatalog.codes;
    if (!codes) {
      codes = {};
      for (const pkg of PACKAGES) {
        const r = counter.reserve(ENV.key, pkg, await pc.usedLetters(pkg));
        codes[pkg] = r.codes;
      }
      catState.patchCurrentRun(ENV, {
        allSiteCatalog: { ...catState.currentRun(ENV).allSiteCatalog, codes },
      });
      console.log(`  reserved codes: ${JSON.stringify(codes)}`);
    }

    // ---- build ----
    for (const pkg of PACKAGES) {
      for (const L of codes[pkg]) {
        await pc.buildLetter(L, pkg);
        console.log(`  ${pkg} / ${L}: built`);
      }
    }

    // ---- verify ----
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
      allSiteCatalog: { ...catState.currentRun(ENV).allSiteCatalog, status: 'built' },
    });

    // ---- lock (permanent) ----
    const lock = await pc.lockVersion(label, `Catalog-Release ${run.site}: root All-Sites build (${JSON.stringify(codes)})`);
    console.log(`  lock -> HTTP ${lock.status}`);
    expect(lock.status, `lock of ${label} answered ${lock.status}: ${lock.body.slice(0, 400)}`).toBeLessThan(300);

    await pc.goto();
    await pc.selectProjectTypeAndSite(SITE);
    const offered = await pc.optionLabels('Catalog version');
    const lockedRe = new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\.\\d+)?\\s+—\\s+locked$`, 'i');
    expect(offered.some((l) => lockedRe.test(l)), `${label} not listed as locked (offered: ${JSON.stringify(offered)})`).toBe(true);
    const lockedLabel = offered.find((l) => lockedRe.test(l));

    catState.patchCurrentRun(ENV, {
      allSiteCatalog: { ...catState.currentRun(ENV).allSiteCatalog, status: 'locked', lockedLabel, lockedAt: new Date().toISOString() },
    });
    console.log(`  all-site catalog locked: ${label} (${lockedLabel}) codes ${JSON.stringify(codes)}`);
  } finally {
    await context.close();
  }
});
