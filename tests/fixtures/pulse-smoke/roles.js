// Pulse-Smoke's own FIXED-user roster config (app owner, 2026-12-09): one
// entry per Pulse role, the same 11-role set tests/fixtures/drs/spec44-role-
// configs.js creates for the main regression's CR batch, EXCEPT Pulse-Smoke
// reuses the SAME users forever instead of minting a fresh batch every run.
//
// placeLevel says how far down the cluster > site > workLocation chain each
// role's WAM mapping goes (docs/app-owner-decisions-and-conventions.md
// section 3.6's granularity table):
//   'none'          Admin / Super Admin - full access, no place to grant.
//   'cluster'       Cluster Admin.
//   'site'          Site Admin.
//   'workLocation'  Plot Admin, Project Manager, Execution Lead/Engineer,
//                   Quality Lead/Inspector, Contractor Incharge/Manager - one
//                   place PER Work Location in GROUND below.
const GROUND = ['S05b', 'A-06c'];
const CLUSTER = 'Gujarat';
const SITE = 'Khavda';
const VENDOR_NAME = 'M S CHOUHAN INFRAVENTURES PVT LTD'; // already mapped at S05b/A-06c - see tests/fixtures/drs/pulse-user-assignments.json

const ROLE_CONFIGS = {
  ADM: { prefix: 'PSMKADM', role: 'Admin', userType: 'AGEL', placeLevel: 'none' },
  CAD: { prefix: 'PSMKCAD', role: 'Cluster Admin', userType: 'AGEL', placeLevel: 'cluster' },
  SAD: { prefix: 'PSMKSAD', role: 'Site Admin', userType: 'AGEL', placeLevel: 'site' },
  PAD: { prefix: 'PSMKPAD', role: 'Plot Admin', userType: 'AGEL', placeLevel: 'workLocation' },
  PM: { prefix: 'PSMKPM', role: 'Project Manager', userType: 'AGEL', placeLevel: 'workLocation' },
  EL: { prefix: 'PSMKEL', role: 'Execution Lead', userType: 'AGEL', placeLevel: 'workLocation' },
  QL: { prefix: 'PSMKQL', role: 'Quality Lead', userType: 'AGEL', placeLevel: 'workLocation' },
  EE: { prefix: 'PSMKEE', role: 'Execution Engineer', userType: 'AGEL', placeLevel: 'workLocation' },
  QI: { prefix: 'PSMKQI', role: 'Quality Inspector', userType: 'AGEL', placeLevel: 'workLocation' },
  CI: { prefix: 'PSMKCI', role: 'Contractor Incharge', userType: 'VENDOR', placeLevel: 'workLocation' },
  CM: { prefix: 'PSMKCM', role: 'Contractor Manager', userType: 'VENDOR', placeLevel: 'workLocation' },
};

// The place(s) a role's placeLevel grants - 'workLocation' gets one place per
// GROUND entry (S05b + A-06c both), everything above that is a single place
// that already covers both (a Cluster/Site mapping has nothing narrower to
// repeat per work location).
function placesFor(placeLevel) {
  if (placeLevel === 'none') return [];
  if (placeLevel === 'cluster') return [{ cluster: CLUSTER }];
  if (placeLevel === 'site') return [{ cluster: CLUSTER, site: SITE }];
  return GROUND.map((workLocation) => ({ cluster: CLUSTER, site: SITE, workLocation }));
}

module.exports = { ROLE_CONFIGS, VENDOR_NAME, CLUSTER, SITE, GROUND, placesFor };
