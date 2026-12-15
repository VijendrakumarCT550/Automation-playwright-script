// Fixed ground data for the Pulse+DRS_Smoke suite (ported from
// tests/specs/cr-multi-vendor-wa/cr-mvg-data.js - same proven multi-vendor,
// multi-Work-Area, split-SO model, 2026-12-14). Kept as its OWN pool under
// its own state key ("<DRS_ENV>-pds-smoke", pds-mvg-state.js) - this suite's
// project/SOs/users are never shared with the cr-multi-vendor-wa feature-spec
// ground, even though it reuses the same 4 vendors (vendors are a DRS-wide
// master, found-or-created, not project-scoped).
//
// OWN DEDICATED SITE (app owner, 2026-12-14): cr-multi-vendor-wa's own
// catalog version ("Pulse-Site 06 v3") drifted mid-ground - the app owner's
// own manual rename-in-place testing for the new Package Configurator
// catalog-versioning CR landed on it, since "Pulse-Site 06" is a real, shared
// production site other workstreams can touch at any time. This suite pins
// to its OWN site instead - "Pulse-Site 01" - built fresh by
// PDS00_site_setup.spec.js, so nothing outside this suite ever edits it.
module.exports = {
  cluster: 'Rajasthan',
  site: 'Pulse-Site 01',

  catalogVersion: 'Pulse-Site 01 v1',

  vendors: [
    { key: 'civil1', name: 'CR-MVG Civil Vendor 1', gst: '24AABCA1001F1Z1', codePrefix: '99', pkg: 'Civil' },
    { key: 'civil2', name: 'CR-MVG Civil Vendor 2', gst: '24AABCA1002F1Z2', codePrefix: '99', pkg: 'Civil' },
    { key: 'elec1', name: 'CR-MVG Electrical Vendor 1', gst: '24AABCA1003F1Z3', codePrefix: '99', pkg: 'Electrical' },
    { key: 'elec2', name: 'CR-MVG Electrical Vendor 2', gst: '24AABCA1004F1Z4', codePrefix: '99', pkg: 'Electrical' },
  ],

  // 8 SOs, 2 per vendor - created fresh on THIS suite's own project (SOs are
  // project-scoped, never reused across projects - see pds02's own comment).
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

  // This ground's activities, from "Pulse-Site 01 v1"'s own codes (built +
  // locked 2026-12-14 on this suite's own dedicated site, codes PC05/QC05
  // Civil + PE05/QE05 Electrical - the next free counter numbers, nothing to
  // do with "04" specifically): each code's buildTree() (tests/drs-setting/
  // pc-data.js) gives exactly 2 activities, so Civil's 2 codes and
  // Electrical's 2 codes give 4 activities each - matching the 2/2 split
  // every multi-vendor Work Area needs.
  activities: {
    Civil: ['PC05.1 Activity', 'PC05.2 Activity', 'QC05.1 Activity', 'QC05.2 Activity'],
    Electrical: ['PE05.1 Activity', 'PE05.2 Activity', 'QE05.1 Activity', 'QE05.2 Activity'],
  },

  // SO CONFIGURATION PLAN per Work Area, same shape/pattern as
  // cr-multi-vendor-wa: one cell = one SO, a package with two competing SOs
  // on the same WA splits that package's 4 standard activities 2/2 between
  // them ('first' = activities[0,1], 'second' = activities[2,3]); a
  // single-SO package ('all') gets every activity.
  workAreaPlan: {
    // WA n - one vendor, one CI spans BOTH packages (dual-package WAM).
    PDSWA1: [
      { pkg: 'Civil', so: 'SO1', activities: 'all' },
      { pkg: 'Electrical', so: 'SO2', activities: 'all' },
    ],
    // WA n+1 - 2 vendors, packages fully separated. Civil V1 holds BOTH its
    // own SOs on Civil (split 2/2 between them); Elec V1 the same on Electrical.
    PDSWA2: [
      { pkg: 'Civil', so: 'SO1', activities: 'first' },
      { pkg: 'Civil', so: 'SO2', activities: 'second' },
      { pkg: 'Electrical', so: 'SO5', activities: 'first' },
      { pkg: 'Electrical', so: 'SO6', activities: 'second' },
    ],
    // WA n+2 - 4 vendors, 2 CIs competing per package (same-package rivals).
    PDSWA3: [
      { pkg: 'Civil', so: 'SO1', activities: 'first' },
      { pkg: 'Civil', so: 'SO3', activities: 'second' },
      { pkg: 'Electrical', so: 'SO5', activities: 'first' },
      { pkg: 'Electrical', so: 'SO7', activities: 'second' },
    ],
    // WA n+3 - the cross: SO5 (Elec V1's own SO) crosses INTO Civil, SO3
    // (Civil V2's own SO) crosses INTO Electrical.
    PDSWA4: [
      { pkg: 'Civil', so: 'SO1', activities: 'first' },
      { pkg: 'Civil', so: 'SO5', activities: 'second' },
      { pkg: 'Electrical', so: 'SO3', activities: 'first' },
      { pkg: 'Electrical', so: 'SO7', activities: 'second' },
    ],
    // WA n+4 - same vendor/SO wiring as WA n+2 (control case for WA n+3;
    // doubled EE/QI reviewers is a WAM/user-roster difference, not an SO one).
    PDSWA5: [
      { pkg: 'Civil', so: 'SO1', activities: 'first' },
      { pkg: 'Civil', so: 'SO3', activities: 'second' },
      { pkg: 'Electrical', so: 'SO5', activities: 'first' },
      { pkg: 'Electrical', so: 'SO7', activities: 'second' },
    ],
  },
};

// THE 41-USER ROSTER, same shape as cr-multi-vendor-wa's but its OWN keys
// (prefix "P" not "M") so this suite's created users are never mistaken for
// the feature-spec ground's. Each entry: `key` (unique, used as the
// user-counter prefix AND the WAM/matrix tracking key), `role` (Contractor
// Incharge / Execution Engineer / Quality Inspector), `vendorKey` (CI only),
// and `scope` ({ pkg: [workArea] }) - the WAM only-scope this user is granted.
module.exports.userRoster = {
  PDSWA1: [
    { key: 'P1CI', role: 'CI', vendorKey: 'civil1', scope: { Civil: ['PDSWA1'], Electrical: ['PDSWA1'] } },
    { key: 'P1EE', role: 'EE', scope: { Civil: ['PDSWA1'], Electrical: ['PDSWA1'] } },
    { key: 'P1QI', role: 'QI', scope: { Civil: ['PDSWA1'], Electrical: ['PDSWA1'] } },
    // PM/EL/QL added 2026-12-15 for PDS19 (NC flow matrix, 5 creator roles) -
    // these 3 never review, only create; same dual-package PDSWA1 scope as
    // P1EE/P1QI.
    { key: 'P1PM', role: 'PM', scope: { Civil: ['PDSWA1'], Electrical: ['PDSWA1'] } },
    { key: 'P1EL', role: 'EL', scope: { Civil: ['PDSWA1'], Electrical: ['PDSWA1'] } },
    { key: 'P1QL', role: 'QL', scope: { Civil: ['PDSWA1'], Electrical: ['PDSWA1'] } },
  ],
  PDSWA2: [
    { key: 'P2CIC', role: 'CI', vendorKey: 'civil1', scope: { Civil: ['PDSWA2'] } },
    { key: 'P2EEC', role: 'EE', scope: { Civil: ['PDSWA2'] } },
    { key: 'P2QIC', role: 'QI', scope: { Civil: ['PDSWA2'] } },
    { key: 'P2CIE', role: 'CI', vendorKey: 'elec1', scope: { Electrical: ['PDSWA2'] } },
    { key: 'P2EEE', role: 'EE', scope: { Electrical: ['PDSWA2'] } },
    { key: 'P2QIE', role: 'QI', scope: { Electrical: ['PDSWA2'] } },
  ],
  PDSWA3: [
    { key: 'P3CIC1', role: 'CI', vendorKey: 'civil1', scope: { Civil: ['PDSWA3'] } },
    { key: 'P3CIC2', role: 'CI', vendorKey: 'civil2', scope: { Civil: ['PDSWA3'] } },
    { key: 'P3EEC', role: 'EE', scope: { Civil: ['PDSWA3'] } },
    { key: 'P3QIC', role: 'QI', scope: { Civil: ['PDSWA3'] } },
    { key: 'P3CIE1', role: 'CI', vendorKey: 'elec1', scope: { Electrical: ['PDSWA3'] } },
    { key: 'P3CIE2', role: 'CI', vendorKey: 'elec2', scope: { Electrical: ['PDSWA3'] } },
    { key: 'P3EEE', role: 'EE', scope: { Electrical: ['PDSWA3'] } },
    { key: 'P3QIE', role: 'QI', scope: { Electrical: ['PDSWA3'] } },
  ],
  // THE CROSS: Civil's 2nd CI is Electrical V1's own vendor (SO5);
  // Electrical's 1st CI is Civil V2's own vendor (SO3).
  PDSWA4: [
    { key: 'P4CIC1', role: 'CI', vendorKey: 'civil1', scope: { Civil: ['PDSWA4'] } },
    { key: 'P4CIC2', role: 'CI', vendorKey: 'elec1', scope: { Civil: ['PDSWA4'] } },
    { key: 'P4EEC1', role: 'EE', scope: { Civil: ['PDSWA4'] } },
    { key: 'P4EEC2', role: 'EE', scope: { Civil: ['PDSWA4'] } },
    { key: 'P4QIC1', role: 'QI', scope: { Civil: ['PDSWA4'] } },
    { key: 'P4QIC2', role: 'QI', scope: { Civil: ['PDSWA4'] } },
    { key: 'P4CIE1', role: 'CI', vendorKey: 'civil2', scope: { Electrical: ['PDSWA4'] } },
    { key: 'P4CIE2', role: 'CI', vendorKey: 'elec2', scope: { Electrical: ['PDSWA4'] } },
    { key: 'P4EEE1', role: 'EE', scope: { Electrical: ['PDSWA4'] } },
    { key: 'P4EEE2', role: 'EE', scope: { Electrical: ['PDSWA4'] } },
    { key: 'P4QIE1', role: 'QI', scope: { Electrical: ['PDSWA4'] } },
    { key: 'P4QIE2', role: 'QI', scope: { Electrical: ['PDSWA4'] } },
  ],
  // Same vendor wiring as WA n+2 (control case for WA n+3), doubled reviewers.
  PDSWA5: [
    { key: 'P5CIC1', role: 'CI', vendorKey: 'civil1', scope: { Civil: ['PDSWA5'] } },
    { key: 'P5CIC2', role: 'CI', vendorKey: 'civil2', scope: { Civil: ['PDSWA5'] } },
    { key: 'P5EEC1', role: 'EE', scope: { Civil: ['PDSWA5'] } },
    { key: 'P5EEC2', role: 'EE', scope: { Civil: ['PDSWA5'] } },
    { key: 'P5QIC1', role: 'QI', scope: { Civil: ['PDSWA5'] } },
    { key: 'P5QIC2', role: 'QI', scope: { Civil: ['PDSWA5'] } },
    { key: 'P5CIE1', role: 'CI', vendorKey: 'elec1', scope: { Electrical: ['PDSWA5'] } },
    { key: 'P5CIE2', role: 'CI', vendorKey: 'elec2', scope: { Electrical: ['PDSWA5'] } },
    { key: 'P5EEE1', role: 'EE', scope: { Electrical: ['PDSWA5'] } },
    { key: 'P5EEE2', role: 'EE', scope: { Electrical: ['PDSWA5'] } },
    { key: 'P5QIE1', role: 'QI', scope: { Electrical: ['PDSWA5'] } },
    { key: 'P5QIE2', role: 'QI', scope: { Electrical: ['PDSWA5'] } },
  ],
};

const HALF = { all: (l) => l, first: (l) => l.slice(0, 2), second: (l) => l.slice(2, 4) };

// "PC04.1 Activity" -> ["PC04.1.1 Sub Activity", "PC04.1.2 Sub Activity"]
// (pc-data.js buildTree's naming - every activity has exactly 2
// sub-activities, numbered .1/.2 off the activity's own number).
function subActivitiesOf(activityName) {
  const base = activityName.replace(/\s+Activity$/, '');
  return [`${base}.1 Sub Activity`, `${base}.2 Sub Activity`];
}
module.exports.subActivitiesOf = subActivitiesOf;

// THE SO LINE MAPPING PLAN, derived from workAreaPlan - NOT a separate manual
// plan (same reasoning as cr-multi-vendor-wa's own soLinePlan): SO Line
// Mapping is SO-LEVEL, so an SO used in several Work Areas needs the UNION of
// every activity it is ever configured for, each split into lines of at most
// 2 sub-activities each.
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
