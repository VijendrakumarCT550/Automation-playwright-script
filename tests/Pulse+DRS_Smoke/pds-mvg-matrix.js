// Per-Work-Area-group RFI/NC profiles for the 5-parallel-group matrix run
// (PDS10_rfi_nc_matrix.spec.js) - ported from cr-multi-vendor-wa's own
// cr-mvg-matrix.js, same model, this suite's own data/keys.
//
// ONE representative CI/EE/QI triplet per package per Work Area, not every
// roster user - the point of this run is to prove (a) DRS -> Pulse catalog
// sync for the shared "Pulse-Site 06 v3" codes and (b) that a user WAM-scoped
// by addPlace()'s `only` can actually create/review through the full flow on
// THIS suite's own fresh project.
//
// RFI runs on the package's FIRST activity (<code>.1), NC on its SECOND
// (<code>.2) - same disjointness rule the main pipeline's BL ground uses, so
// the two matrices can run on the SAME Work Area without colliding.
const MVG = require('./pds-mvg-data');
const pcData = require('../drs-setting/pc-data');

const WORK_AREAS = Object.keys(MVG.userRoster);

// The package letter's checkpoint checklist names, straight from pc-data.js's
// own CHECKLIST constant.
function checkpointOf(activityName, letter) {
  const base = activityName.replace(/\s+Activity$/, ''); // "PC04.1"
  const [sub1] = MVG.subActivitiesOf(`${base} Activity`); // "PC04.1.1 Sub Activity"
  const subBase = sub1.replace(/\s+Sub Activity$/, ''); // "PC04.1.1"
  return {
    subActivity: sub1,
    checkpoint: `${subBase} Checkpoint ${letter}`,
    checklist: pcData.CHECKLIST[letter].chip,
  };
}

// The code letter (e.g. "PC04") an activity name belongs to.
const codeOf = (activityName) => activityName.replace(/\.\d+\s+Activity$/, '');

function firstUserOf(wa, role, pkg) {
  return (MVG.userRoster[wa] || []).find((u) => u.role === role && u.scope && u.scope[pkg]) || null;
}

// { CI, EE, QI } user roster entries for `pkg` at `wa` (the first found - see
// the class comment on why only one triplet runs the matrix).
function tripletFor(wa, pkg) {
  const CI = firstUserOf(wa, 'CI', pkg);
  const EE = firstUserOf(wa, 'EE', pkg);
  const QI = firstUserOf(wa, 'QI', pkg);
  return { CI, EE, QI };
}

// Resolves a roster triplet's recorded {name,email} from the shared state's
// users map (keyed by roster `key`, as PDS08_users/PDS09_wam record it).
function resolveUsers(triplet, recordedUsers) {
  const out = {};
  for (const role of ['CI', 'EE', 'QI']) {
    const entry = triplet[role];
    if (!entry) continue;
    const rec = recordedUsers[entry.key];
    if (!rec) throw new Error(`no recorded user for roster key "${entry.key}" - run PDS08_users first`);
    out[role] = { name: rec.name, email: rec.email };
  }
  return out;
}

// Builds one Work Area's RFI + NC profiles/users, keyed under `tag` (the
// project tag - so a fresh project's tracker files never resume a previous
// project's live ids/codes).
function buildGroup(wa, project, recordedUsers) {
  const packages = Object.keys(MVG.activities).filter((pkg) =>
    (MVG.workAreaPlan[wa] || []).some((e) => e.pkg === pkg));
  // Civil first if present (every current WA has it) - RFI's package; the
  // other package carries NC, so the two never compete for the same
  // package+activity.
  const rfiPkg = packages.includes('Civil') ? 'Civil' : packages[0];
  const ncPkg = packages.find((p) => p !== rfiPkg) || rfiPkg;

  const rfiActivities = MVG.activities[rfiPkg];
  const ncActivities = MVG.activities[ncPkg];
  // "<code>.1 Activity" of the Civil P-code (not Q) - matches the main
  // pipeline's own convention of flowing through the P (Procedure) code.
  const rfiActivity = rfiActivities.find((a) => codeOf(a).startsWith('P'));
  const ncActivity = (ncPkg === rfiPkg
    ? rfiActivities.find((a) => a !== rfiActivity && codeOf(a).startsWith('P'))
    : ncActivities.find((a) => codeOf(a).startsWith('P')));

  const rfiTriplet = tripletFor(wa, rfiPkg);
  const ncTriplet = tripletFor(wa, ncPkg);
  if (!rfiTriplet.CI || !rfiTriplet.EE || !rfiTriplet.QI) {
    throw new Error(`${wa}: no complete CI/EE/QI triplet for RFI package "${rfiPkg}" in the roster`);
  }
  if (!ncTriplet.CI || !ncTriplet.EE || !ncTriplet.QI) {
    throw new Error(`${wa}: no complete CI/EE/QI triplet for NC package "${ncPkg}" in the roster`);
  }

  const cp = checkpointOf(rfiActivity, 'a');
  const key = `pds-smoke-${project.tag}-${wa}`;

  const rfiProfile = {
    key, label: `Pulse+DRS_Smoke ${project.name} / ${wa} / ${rfiPkg}`,
    workSectionGranularity: 'many-per-work-area',
    matrix: { rfi: [wa] },
    rfi: {
      workLocation: project.workLocation,
      workArea: wa,
      package: rfiPkg,
      subPackage: `${codeOf(rfiActivity)} Sub Package`,
      activity: rfiActivity,
      workSection: null,
      rfiQuantity: null,
      unit: null,
      subContractor: null,
      checkpointChain: [cp],
    },
  };

  // The NC form's vendor is whichever of OUR OWN vendors this Work Area's SO
  // Configuration actually wired to ncPkg (workAreaPlan).
  const ncSoEntry = (MVG.workAreaPlan[wa] || []).find((e) => e.pkg === ncPkg);
  const ncVendorKey = ncSoEntry && MVG.serviceOrders.find((s) => s.key === ncSoEntry.so).vendorKey;
  const ncVendor = MVG.vendors.find((v) => v.key === ncVendorKey);
  if (!ncVendor) throw new Error(`${wa}: could not resolve a vendor name for the NC package "${ncPkg}"`);

  const ncProfile = {
    key, label: `Pulse+DRS_Smoke ${project.name} / ${wa} / ${ncPkg}`,
    nc: {
      workLocation: project.workLocation,
      workArea: wa,
      vendorName: ncVendor.name,
      package: ncPkg,
      activity: ncActivity,
      subActivity: MVG.subActivitiesOf(ncActivity)[0],
      workSectionCount: 2,
      ncQuantity: 2,
      // Our catalog's sub-activities all carry uom: 'PER UNIT' (pc-data.js
      // buildTree()), not 'EA' - the NC form's Unit list is scoped to the
      // chosen sub-activity's own UOM.
      unit: 'PER UNIT',
      defectType: '__first__',
      category: 'Critical',
      targetDateClosureDays: 14,
    },
  };

  return {
    workArea: wa, key,
    rfiProfile, ncProfile,
    rfiUsers: resolveUsers(rfiTriplet, recordedUsers),
    ncUsers: resolveUsers(ncTriplet, recordedUsers),
  };
}

function buildAllGroups(project, recordedUsers) {
  return WORK_AREAS.map((wa) => buildGroup(wa, project, recordedUsers));
}

module.exports = { WORK_AREAS, buildGroup, buildAllGroups };
