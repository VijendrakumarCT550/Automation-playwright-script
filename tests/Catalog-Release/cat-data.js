// Fixed ground plan for the Catalog-Release suite - Package Configurator
// Release 1 & 2 automation, scoped against
// `PULSE_Release_1_2_Master_QA_Test_Pack.xlsx` (279 TCs across R1/R2;
// Release 3 - new Inspection Checkpoint, archive/delete, Min Unit, UoM, move
// to a new main version - is explicitly out of scope).
//
// GROUND DESIGN (app owner, 2026-12-15), one fresh run per full build:
//   - Site "Catalog-<NN>" under this cluster, NOT found-or-created: a new run
//     always continues the counter (Catalog-01, Catalog-02, ...) because the
//     feature under test (version lock / override / sub-version creation)
//     mutates catalog state irreversibly - a run can't safely reuse a prior
//     run's site. cat-state.js's `runs` array keeps every run on record.
//   - TWO catalogs built on this site, both from the same v1 content, same
//     PC/PE/QC/QE node format: an ALL-SITE catalog, and a SEPARATE
//     site-specific catalog (a copy of the same all-site v1). They version
//     independently (R1-04: a sub-version on one never touches the other).
//   - ONE project, 16 Work Areas (WA01-16), mapped per `workAreaCatalogMap`
//     below.
//
// WORK AREA PURPOSE (ties directly to the sampled TC families):
//   WA01-04  All-Sites(01-02)/site-specific(03-04) catalog, RFI+NC ground at
//            mixed statuses (draft/pending/approved/rejected) - UNTOUCHED
//            after setup: the regression/unaffected-by-changes control group.
//   WA05-08  Exact replica of WA01-04 (same catalog mapping, same record
//            statuses) - these DO get exercised after a catalog change, to
//            verify existing records keep their original rule (OP-05:
//            confirmed - a record keeps the rule live when it was created)
//            and that completing their flow (approve/resubmit) after the
//            change still works; also where a NEW RFI/NC is raised on the
//            same Work Area post-change, to confirm it picks up the latest
//            mapped rule (R1-MIG-16/17).
//   WA09-10  All-Sites(09)/site-specific(10), NO existing records - proves a
//            fresh main-version/sub-version auto-applies with nothing to
//            migrate (R1-MIG-09).
//   WA11-12  NO catalog mapped at all - visibility-without-auto-apply check;
//            not an explicit TC family, a deliberate extra edge case.
//   WA13-16  DEDICATED to "Manual Work Area override" (R2-OVR, 37 TCs - the
//            single largest bucket): WA13 all-site MAIN version override,
//            WA14 all-site SUB-version override, WA15 site-specific MAIN
//            version override, WA16 site-specific SUB-version override.
//            Exact move-target/behavior per TC decided when those specs are
//            built (app owner, 2026-12-15: "exact behaviour of this we will
//            decide later").
//
// DECIDED OPEN POINTS so far (app owner, 2026-12-15 - see docs sampling of
// Open Points sheet OP-01..OP-18 for the rest, still genuinely open):
//   OP-04  A MANUALLY-overridden Work Area does NOT auto-migrate when a
//          later version locks. (confirmed answer, not an assumption)
//   OP-05  An already-created record keeps the rule live at the time it was
//          created; a NEW request follows the latest mapped rule. Renaming
//          applies to every kind of request (no sub-version gate) - EXCEPT
//          one still-open sub-question: if a rename is bundled with a change
//          that itself creates a new sub-version, does the rename still
//          reach every request, or only requests on that sub-version? Verify
//          the real app behavior when building that spec, then decide.
//   OP-10  We will not assert on which sub-version a Work Area displays;
//          focus only on whether the CHANGE is applied when a request is
//          created (i.e., test through request creation, not a version
//          readout).
//   OP-01  ("Base record preparation", 6 TCs, six project types) - EXCLUDED
//          from this ground entirely, left unconsidered for now.
//   "Move catalog item to another parent" (R2-MOV, 31 TCs) - deferred to
//          later; noted that moving an item creates a sub-version, and a
//          move can be same-level (sideways) or cross-level (reparenting) -
//          design decided when those specs are built.
//
// PARALLEL-SAFE BY DESIGN: own project name (`catalog-release` in
// playwright.config.js), own testMatch folder, own report/output subfolder
// (SUITE_REPORT_SUBDIR), own state key (cat-state.js), own fixtures file,
// own DRS site/project/users - nothing here is shared with pulse-smoke or
// pulse-drs-smoke, so all three can run in separate terminals at once.
module.exports = {
  cluster: 'Rajasthan',
  siteNamePrefix: 'Catalog',

  // "Catalog-07" -> 7; a name that doesn't match the pattern is ignored.
  siteCounter(name) {
    const m = /^Catalog-(\d+)$/.exec(name || '');
    return m ? parseInt(m[1], 10) : null;
  },

  // Given every site name currently under the cluster, picks the next free
  // "Catalog-NN" (2-digit, zero-padded; NN grows past 99 unpadded rather than
  // ever colliding).
  nextSiteName(existingNames) {
    const nums = existingNames
      .map((n) => module.exports.siteCounter(n))
      .filter((n) => n !== null);
    const next = nums.length ? Math.max(...nums) + 1 : 1;
    return `Catalog-${String(next).padStart(2, '0')}`;
  },

  // Work Area -> which catalog it's mapped to ('all-site' | 'site' | null).
  // WA13-16 start unmapped here too; the override specs map/move them
  // explicitly as part of what they're testing.
  workAreaCatalogMap: {
    WA01: 'all-site', WA02: 'all-site', WA03: 'site', WA04: 'site',
    WA05: 'all-site', WA06: 'all-site', WA07: 'site', WA08: 'site',
    WA09: 'all-site', WA10: 'site',
    WA11: null, WA12: null,
    WA13: null, WA14: null, WA15: null, WA16: null,
  },

  // The record-status ground to build on WA01-08 (identical plan on both
  // halves - WA05-08 is a literal replica of WA01-04, app owner, 2026-12-15).
  // Built in two batches per Work Area (all RFI first, across every WA, then
  // all NC) to save setup time, not interleaved WA-by-WA.
  recordStatusPlan: ['draft', 'pending', 'approved', 'rejected'],

  // Full role ladder for visibility checks (app owner: "all users starting
  // from CI/EE/QI/CM till Cluster admin"), same shape/placeLevel semantics as
  // tests/fixtures/pulse-smoke/roles.js's own proven 11-role set - ADM/CAD/
  // SAD/PAD fill the "up to Cluster Admin" tiers the app owner asked for,
  // on top of the CI/EE/QI/CM/PM/EL/QL roster already settled for PDS19.
  // ONE user per role (app owner left session count to us; one set first,
  // matching how every other suite here was built incrementally - 2x2 is a
  // later option if setup speed ever becomes the bottleneck).
  //
  // placeLevel 'workLocation' roles get NO `only` narrowing here (unlike
  // Pulse+DRS_Smoke's per-Work-Area CI model) - this ground's whole point is
  // one CI/EE/QI/etc able to act across every one of WA01-08, so the RFI/NC
  // batches can be driven by a single session per role.
  userRoster: {
    ADM: { prefix: 'CATADM', role: 'Admin', userType: 'AGEL', placeLevel: 'none' },
    CAD: { prefix: 'CATCAD', role: 'Cluster Admin', userType: 'AGEL', placeLevel: 'cluster' },
    SAD: { prefix: 'CATSAD', role: 'Site Admin', userType: 'AGEL', placeLevel: 'site' },
    PAD: { prefix: 'CATPAD', role: 'Plot Admin', userType: 'AGEL', placeLevel: 'workLocation' },
    PM: { prefix: 'CATPM', role: 'Project Manager', userType: 'AGEL', placeLevel: 'workLocation' },
    EL: { prefix: 'CATEL', role: 'Execution Lead', userType: 'AGEL', placeLevel: 'workLocation' },
    QL: { prefix: 'CATQL', role: 'Quality Lead', userType: 'AGEL', placeLevel: 'workLocation' },
    EE: { prefix: 'CATEE', role: 'Execution Engineer', userType: 'AGEL', placeLevel: 'workLocation' },
    QI: { prefix: 'CATQI', role: 'Quality Inspector', userType: 'AGEL', placeLevel: 'workLocation' },
    CI: { prefix: 'CATCI', role: 'Contractor Incharge', userType: 'VENDOR', vendorName: 'Catalog-Release Vendor 1', placeLevel: 'workLocation' },
    CM: { prefix: 'CATCM', role: 'Contractor Manager', userType: 'VENDOR', vendorName: 'Catalog-Release Vendor 1', placeLevel: 'workLocation' },
  },

  // Dedicated vendor for this suite (app owner, 2026-12-15: "why not you are
  // creating separate vendor and SO for this setup?" - CR-MVG Civil Vendor 1
  // was reused only out of convenience, inconsistent with the dedicated-
  // site/catalog isolation principle this suite otherwise follows). Found-
  // or-created once (a vendor has no edit/delete).
  vendor: { name: 'Catalog-Release Vendor 1', codePrefix: '97', gst: '24AABCA1005F1Z5' },
};
