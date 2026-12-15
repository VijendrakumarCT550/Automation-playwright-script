// Fixed ground data for the CR multi-vendor WA ground (docs/cr-multi-vendor-wa-ground.md).
// Kept separate from tests/drs/drs-data.js (the shared D01-D06/integration-suite
// data) on purpose - this CR's vendors/SOs are its OWN pool, never reused by or
// mixed into the rest of the suite.

// 4 vendors, found-or-created once (vendors have no edit/delete in DRS - the
// name is the identity). Dummy but format-valid GSTINs (2-digit state code +
// 10-char PAN + entity digit + 'Z' + check character - DRS checks format only).
module.exports = {
  // The dedicated catalog version this ground's Work Areas pin to (2026-11-28,
  // app owner pivot: "All sites v1" can't be configured to our exact
  // requirement without fighting a huge dependency surface, and it would
  // conflate this ground with the production chain's own activities). Built by
  // catalog_site_versions.spec.js resuming/locking "Pulse-Site 06"'s existing
  // open S3 draft with CATALOG_SKIP_CHECKLISTS=1 (checklist authoring is
  // currently disabled app-side) - new codes PC04/QC04 (Civil) and PE04/QE04
  // (Electrical), 2 activities each. This PERMANENTLY forecloses v3 ever
  // getting the main pipeline's IN16 checklists; a future attempt needs v4.
  catalogVersion: 'Pulse-Site 06 v3',

  vendors: [
    { key: 'civil1', name: 'CR-MVG Civil Vendor 1', gst: '24AABCA1001F1Z1', codePrefix: '99', pkg: 'Civil' },
    { key: 'civil2', name: 'CR-MVG Civil Vendor 2', gst: '24AABCA1002F1Z2', codePrefix: '99', pkg: 'Civil' },
    { key: 'elec1', name: 'CR-MVG Electrical Vendor 1', gst: '24AABCA1003F1Z3', codePrefix: '99', pkg: 'Electrical' },
    { key: 'elec2', name: 'CR-MVG Electrical Vendor 2', gst: '24AABCA1004F1Z4', codePrefix: '99', pkg: 'Electrical' },
  ],

  // 8 SOs, 2 per vendor - doc §2. "Civil"/"Electrical" in the vendor name is
  // this doc's own bookkeeping label; an SO is not package-bound in the app.
  serviceOrders: [
    { key: 'SO1', vendorKey: 'civil1' },
    { key: 'SO2', vendorKey: 'civil1' },
    { key: 'SO3', vendorKey: 'civil2' },
    { key: 'SO4', vendorKey: 'civil2' },
    { key: 'SO5', vendorKey: 'elec1' },
    { key: 'SO6', vendorKey: 'elec1' },
    { key: 'SO7', vendorKey: 'elec2' },
    { key: 'SO8', vendorKey: 'elec2' },
  ],

  // This ground's OWN activities (2026-11-28 pivot), from the new codes built
  // on `catalogVersion` above: each code's buildTree() (tests/drs-setting/
  // pc-data.js) gives exactly 2 activities, so Civil's 2 codes (PC04, QC04)
  // and Electrical's 2 codes (PE04, QE04) give 4 activities each - matching
  // the 2/2 split every multi-vendor Work Area needs.
  activities: {
    Civil: ['PC04.1 Activity', 'PC04.2 Activity', 'QC04.1 Activity', 'QC04.2 Activity'],
    Electrical: ['PE04.1 Activity', 'PE04.2 Activity', 'QE04.1 Activity', 'QE04.2 Activity'],
  },

  // SO CONFIGURATION PLAN per Work Area (doc §3's table + §3a's crossed-package
  // cases). One cell = one SO, so two SOs competing in the same package on the
  // same WA split that package's 4 activities 2/2 (app owner, 2026-11-28) -
  // `activities` on a mapping is which HALF of that package's standard list
  // goes to that SO ('first' = activities[0,1], 'second' = activities[2,3]).
  // A single-SO package gets 'all' (no split - one vendor, nothing to divide).
  workAreaPlan: {
    // WA n - one vendor, one CI spans BOTH packages (dual-package WAM, §3a).
    MVGWA1: [
      { pkg: 'Civil', so: 'SO1', activities: 'all' },
      { pkg: 'Electrical', so: 'SO2', activities: 'all' },
    ],
    // WA n+1 - 2 vendors, packages fully separated. Civil V1 holds BOTH its
    // own SOs on Civil (split 2/2 between them); Elec V1 the same on Electrical.
    MVGWA2: [
      { pkg: 'Civil', so: 'SO1', activities: 'first' },
      { pkg: 'Civil', so: 'SO2', activities: 'second' },
      { pkg: 'Electrical', so: 'SO5', activities: 'first' },
      { pkg: 'Electrical', so: 'SO6', activities: 'second' },
    ],
    // WA n+2 - 4 vendors, 2 CIs competing per package (same-package rivals).
    MVGWA3: [
      { pkg: 'Civil', so: 'SO1', activities: 'first' },
      { pkg: 'Civil', so: 'SO3', activities: 'second' },
      { pkg: 'Electrical', so: 'SO5', activities: 'first' },
      { pkg: 'Electrical', so: 'SO7', activities: 'second' },
    ],
    // WA n+3 - the cross (§3a): SO5 (Elec V1's own SO) crosses INTO Civil,
    // SO3 (Civil V2's own SO) crosses INTO Electrical.
    MVGWA4: [
      { pkg: 'Civil', so: 'SO1', activities: 'first' },
      { pkg: 'Civil', so: 'SO5', activities: 'second' },
      { pkg: 'Electrical', so: 'SO3', activities: 'first' },
      { pkg: 'Electrical', so: 'SO7', activities: 'second' },
    ],
    // WA n+4 - same vendor/SO wiring as WA n+2 (control case for WA n+3;
    // doubled EE/QI reviewers is a WAM/user-roster difference, not an SO one).
    MVGWA5: [
      { pkg: 'Civil', so: 'SO1', activities: 'first' },
      { pkg: 'Civil', so: 'SO3', activities: 'second' },
      { pkg: 'Electrical', so: 'SO5', activities: 'first' },
      { pkg: 'Electrical', so: 'SO7', activities: 'second' },
    ],
  },
};

// THE 41-USER ROSTER (doc §4 + §3a). Each entry: `key` (unique, used as the
// user-counter prefix AND the WAM/matrix tracking key), `role` (Contractor
// Incharge / Execution Engineer / Quality Inspector), `vendorKey` (CI only -
// which of the 4 vendors this CI belongs to; per §3a this is NOT always the
// "matching" vendor - WA n+3 crosses Electrical V1's CI into Civil and Civil
// V2's CI into Electrical), and `scope` ({ pkg: [workArea] }) - the WAM
// only-scope this user is granted (every other package/Work Area excluded).
// WA n's CI/EE/QI are the one case that spans BOTH packages on their one area.
module.exports.userRoster = {
  MVGWA1: [
    { key: 'M1CI', role: 'CI', vendorKey: 'civil1', scope: { Civil: ['MVGWA1'], Electrical: ['MVGWA1'] } },
    { key: 'M1EE', role: 'EE', scope: { Civil: ['MVGWA1'], Electrical: ['MVGWA1'] } },
    { key: 'M1QI', role: 'QI', scope: { Civil: ['MVGWA1'], Electrical: ['MVGWA1'] } },
  ],
  MVGWA2: [
    { key: 'M2CIC', role: 'CI', vendorKey: 'civil1', scope: { Civil: ['MVGWA2'] } },
    { key: 'M2EEC', role: 'EE', scope: { Civil: ['MVGWA2'] } },
    { key: 'M2QIC', role: 'QI', scope: { Civil: ['MVGWA2'] } },
    { key: 'M2CIE', role: 'CI', vendorKey: 'elec1', scope: { Electrical: ['MVGWA2'] } },
    { key: 'M2EEE', role: 'EE', scope: { Electrical: ['MVGWA2'] } },
    { key: 'M2QIE', role: 'QI', scope: { Electrical: ['MVGWA2'] } },
  ],
  MVGWA3: [
    { key: 'M3CIC1', role: 'CI', vendorKey: 'civil1', scope: { Civil: ['MVGWA3'] } },
    { key: 'M3CIC2', role: 'CI', vendorKey: 'civil2', scope: { Civil: ['MVGWA3'] } },
    { key: 'M3EEC', role: 'EE', scope: { Civil: ['MVGWA3'] } },
    { key: 'M3QIC', role: 'QI', scope: { Civil: ['MVGWA3'] } },
    { key: 'M3CIE1', role: 'CI', vendorKey: 'elec1', scope: { Electrical: ['MVGWA3'] } },
    { key: 'M3CIE2', role: 'CI', vendorKey: 'elec2', scope: { Electrical: ['MVGWA3'] } },
    { key: 'M3EEE', role: 'EE', scope: { Electrical: ['MVGWA3'] } },
    { key: 'M3QIE', role: 'QI', scope: { Electrical: ['MVGWA3'] } },
  ],
  // THE CROSS (§3a): Civil's 2nd CI is Electrical V1's own vendor (SO5);
  // Electrical's 1st CI is Civil V2's own vendor (SO3).
  MVGWA4: [
    { key: 'M4CIC1', role: 'CI', vendorKey: 'civil1', scope: { Civil: ['MVGWA4'] } },
    { key: 'M4CIC2', role: 'CI', vendorKey: 'elec1', scope: { Civil: ['MVGWA4'] } },
    { key: 'M4EEC1', role: 'EE', scope: { Civil: ['MVGWA4'] } },
    { key: 'M4EEC2', role: 'EE', scope: { Civil: ['MVGWA4'] } },
    { key: 'M4QIC1', role: 'QI', scope: { Civil: ['MVGWA4'] } },
    { key: 'M4QIC2', role: 'QI', scope: { Civil: ['MVGWA4'] } },
    { key: 'M4CIE1', role: 'CI', vendorKey: 'civil2', scope: { Electrical: ['MVGWA4'] } },
    { key: 'M4CIE2', role: 'CI', vendorKey: 'elec2', scope: { Electrical: ['MVGWA4'] } },
    { key: 'M4EEE1', role: 'EE', scope: { Electrical: ['MVGWA4'] } },
    { key: 'M4EEE2', role: 'EE', scope: { Electrical: ['MVGWA4'] } },
    { key: 'M4QIE1', role: 'QI', scope: { Electrical: ['MVGWA4'] } },
    { key: 'M4QIE2', role: 'QI', scope: { Electrical: ['MVGWA4'] } },
  ],
  // Same vendor wiring as WA n+2 (control case for WA n+3), doubled reviewers.
  MVGWA5: [
    { key: 'M5CIC1', role: 'CI', vendorKey: 'civil1', scope: { Civil: ['MVGWA5'] } },
    { key: 'M5CIC2', role: 'CI', vendorKey: 'civil2', scope: { Civil: ['MVGWA5'] } },
    { key: 'M5EEC1', role: 'EE', scope: { Civil: ['MVGWA5'] } },
    { key: 'M5EEC2', role: 'EE', scope: { Civil: ['MVGWA5'] } },
    { key: 'M5QIC1', role: 'QI', scope: { Civil: ['MVGWA5'] } },
    { key: 'M5QIC2', role: 'QI', scope: { Civil: ['MVGWA5'] } },
    { key: 'M5CIE1', role: 'CI', vendorKey: 'elec1', scope: { Electrical: ['MVGWA5'] } },
    { key: 'M5CIE2', role: 'CI', vendorKey: 'elec2', scope: { Electrical: ['MVGWA5'] } },
    { key: 'M5EEE1', role: 'EE', scope: { Electrical: ['MVGWA5'] } },
    { key: 'M5EEE2', role: 'EE', scope: { Electrical: ['MVGWA5'] } },
    { key: 'M5QIE1', role: 'QI', scope: { Electrical: ['MVGWA5'] } },
    { key: 'M5QIE2', role: 'QI', scope: { Electrical: ['MVGWA5'] } },
  ],
};

const HALF = { all: (l) => l, first: (l) => l.slice(0, 2), second: (l) => l.slice(2, 4) };

// "PC04.1 Activity" -> ["PC04.1.1 Sub Activity", "PC04.1.2 Sub Activity"]
// (tests/drs-setting/pc-data.js buildTree's naming - every activity has
// exactly 2 sub-activities, numbered .1/.2 off the activity's own number).
function subActivitiesOf(activityName) {
  const base = activityName.replace(/\s+Activity$/, '');
  return [`${base}.1 Sub Activity`, `${base}.2 Sub Activity`];
}
module.exports.subActivitiesOf = subActivitiesOf;

// THE SO LINE MAPPING PLAN, derived from workAreaPlan - NOT a separate manual
// plan, because SO Line Mapping is SO-LEVEL (one SO's lines are the same
// regardless of which Work Area references it), while SO Configuration is
// per-Work-Area. So an SO used in several Work Areas (e.g. SO1: all 4 Civil
// activities in MVGWA1, only the first 2 in MVGWA2-5) needs the UNION of every
// activity it is ever configured for, each activity's 2 sub-activities, split
// into lines of AT MOST 2 sub-activities each (same "max 2 per line" rule
// drs-data.js's SERVICE_CODE_GROUPS comment documents for our own codes).
// { SO1: [{ lineNumber, serviceItemNo, version, subActivities: [name, name] }, ...], ... }
module.exports.soLinePlan = function soLinePlan() {
  const perSo = {};
  for (const entries of Object.values(module.exports.workAreaPlan)) {
    for (const entry of entries) {
      const acts = HALF[entry.activities](module.exports.activities[entry.pkg]);
      perSo[entry.so] = perSo[entry.so] || new Set();
      for (const act of acts) for (const sub of subActivitiesOf(act)) perSo[entry.so].add(sub);
    }
  }
  const plan = {};
  for (const [so, set] of Object.entries(perSo)) {
    const subs = [...set];
    const lines = [];
    for (let i = 0; i < subs.length; i += 2) {
      lines.push({
        lineNumber: (lines.length + 1) * 10, serviceItemNo: (lines.length + 1) * 10,
        quantity: 100, actualQty: 100, priceUnit: 1, uom: 'EA',
        version: module.exports.catalogVersion, subActivities: subs.slice(i, i + 2),
      });
    }
    plan[so] = lines;
  }
  return plan;
};
