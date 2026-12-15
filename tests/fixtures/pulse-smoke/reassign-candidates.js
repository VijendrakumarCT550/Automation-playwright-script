// Pulse-Smoke's reassignment stage (queue item 15) needs a SECOND candidate
// per reassignable role (CI/EE/QI) to reassign the fixed roster's own
// PSMKCI/PSMKEE/PSMKQI TO — a role can never be reassigned to itself (the
// app never even offers the current assignee, rule E1). Kept as a SEPARATE
// fixed roster from tests/fixtures/pulse-smoke/roles.js's 11-role set (same
// precedent as the multi-role stage's own separate fixture, see
// project_multi_role_user_feature) — never merged into ROLE_CONFIGS, so
// PS01/PS02 and every other spec that iterates ROLE_CONFIGS stays exactly
// the 11 real Pulse roles it already is.
//
// Reused FOREVER once created (same convention as the 11-role roster, per
// the app owner's reassignment-ground-isolation decision, 2026-12-10): own
// fixed roster, created once, WAM-mapped at A-06c (workLocation level, same
// granularity roles.js already uses) so every candidate is both ELIGIBLE
// and CAPABLE with no per-Work-Area mapping needed.
const { VENDOR_NAME, CLUSTER, SITE } = require('./roles');

const WORK_LOCATION = 'A-06c';

const CANDIDATE_CONFIGS = {
  RACI: { prefix: 'PSMKRACI', role: 'Contractor Incharge', userType: 'VENDOR' },
  RAEE: { prefix: 'PSMKRAEE', role: 'Execution Engineer', userType: 'AGEL' },
  RAQI: { prefix: 'PSMKRAQI', role: 'Quality Inspector', userType: 'AGEL' },
};

function placeFor() {
  return { cluster: CLUSTER, site: SITE, workLocation: WORK_LOCATION };
}

module.exports = { CANDIDATE_CONFIGS, VENDOR_NAME, WORK_LOCATION, placeFor };
