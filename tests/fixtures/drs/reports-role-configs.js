// Reports module automation ground (docs/reports-module-automation.md), 2026-12-01.
//
// App owner's instruction: rather than hunting for whoever's already mapped (the first
// attempt, see docs §"Group A ground credentials resolved via WAM report"), create a FRESH,
// dedicated batch of users for the Reports ground, map them, and keep them separate from the
// CR batch's own `spec44-role-configs.js` prefixes (CADCR/SADCR/... — those stay untouched;
// this is its own list so the two can never drift into each other).
//
// Prefix suffix "RPT" to mark these as Reports-ground users. Super Admin excluded (app owner:
// "leave super admin later we will include") — Admin reuses ADMIN_EMAIL as already confirmed
// to be the same account. Management User IS included here (unlike the first ground-lookup
// attempt, which found no existing match anywhere) since we're creating fresh now.
//
// `scope` says how deep this role's place goes (see UserAssignmentsPage's class comment):
// Cluster Admin = cluster only; Site Admin = + site; everything else = + work location.
// Management User = site scope too (app owner, 2026-12-02: "keep it at Site level not below") —
// its cascade CAN go deeper (down to Work Area), but Site is a directly supported stop, not a
// forced minimum. Was originally mapped at Work Area depth via a solo addPlace() call, which
// turned out to be the one path that double-stages intermediate levels as stray extra places
// (confirmed live: a single addPlace({cluster,site}) call produced BOTH a bare-cluster AND a
// cluster+site entry) — addPlacesBatch(), what every other role already goes through, does not
// have this problem. Giving Management User the SAME 'site' scope as Site Admin routes it
// through that same safe path instead (see placesFor() below — no more dedicated 'workArea'
// case/branch needed anywhere, since no Reports-ground role requires that depth any more).
//
// TWO Work Locations, 2026-12-02 (app owner): S05b is the main WAM-feature ground (spec 82's
// ground-check); A-06c is the dedicated, always-wiped ground for report COUNT validation
// (86_reports_ground_a06c_reset.spec.js) — found live that creation there failed until these
// users also had WAM reach at A-06c specifically, S05b alone wasn't enough. Every
// Work-Location-scoped role gets BOTH as separate places (placesFor() below), one spec (this
// one) doing the full mapping job rather than a second file added on after the fact purely
// because the gap was found later — there's no real difference in WHAT the two places are,
// just when each was discovered. Cluster Admin/Site Admin/Management User only need ONE place
// each (their scope is the whole Cluster/Site, already covering both Work Locations).
const WORK_LOCATIONS = ['S05b', 'A-06c'];
const GROUND_PLACE = { cluster: 'Gujarat', site: 'Khavda' };

const REPORTS_ROLE_CONFIGS = [
  { prefix: 'CADRPT', role: 'Cluster Admin', userType: 'AGEL', scope: 'cluster' },
  { prefix: 'SADRPT', role: 'Site Admin', userType: 'AGEL', scope: 'site' },
  { prefix: 'PADRPT', role: 'Plot Admin', userType: 'AGEL', scope: 'workLocation' },
  { prefix: 'PMRPT', role: 'Project Manager', userType: 'AGEL', scope: 'workLocation' },
  { prefix: 'ELRPT', role: 'Execution Lead', userType: 'AGEL', scope: 'workLocation' },
  { prefix: 'QLRPT', role: 'Quality Lead', userType: 'AGEL', scope: 'workLocation' },
  { prefix: 'CMRPT', role: 'Contractor Manager', userType: 'VENDOR', scope: 'workLocation' },
  { prefix: 'CIRPT', role: 'Contractor Incharge', userType: 'VENDOR', scope: 'workLocation' },
  { prefix: 'EERPT', role: 'Execution Engineer', userType: 'AGEL', scope: 'workLocation' },
  { prefix: 'QIRPT', role: 'Quality Inspector', userType: 'AGEL', scope: 'workLocation' },
  { prefix: 'MURPT', role: 'Management User', userType: 'AGEL', scope: 'site' },
];

// The .env key each role's email is recorded under, once created+mapped — the app owner's
// own naming keyword: REPORT_USER_ROLE_<role code>_EMAIL.
const ENV_KEY_BY_PREFIX = {
  CADRPT: 'REPORT_USER_ROLE_CAD_EMAIL',
  SADRPT: 'REPORT_USER_ROLE_SAD_EMAIL',
  PADRPT: 'REPORT_USER_ROLE_PAD_EMAIL',
  PMRPT: 'REPORT_USER_ROLE_PM_EMAIL',
  ELRPT: 'REPORT_USER_ROLE_EL_EMAIL',
  QLRPT: 'REPORT_USER_ROLE_QL_EMAIL',
  CMRPT: 'REPORT_USER_ROLE_CM_EMAIL',
  CIRPT: 'REPORT_USER_ROLE_CI_EMAIL',
  EERPT: 'REPORT_USER_ROLE_EE_EMAIL',
  QIRPT: 'REPORT_USER_ROLE_QI_EMAIL',
  MURPT: 'REPORT_USER_ROLE_MU_EMAIL',
};

// EVERY place to map a role at, per its `scope` — an ARRAY now (not one place): a
// Work-Location-scoped role gets BOTH S05b and A-06c as separate places; Cluster Admin/Site
// Admin/Management User get their one broader place (already covers both Work Locations).
function placesFor(scope) {
  const { cluster, site } = GROUND_PLACE;
  if (scope === 'cluster') return [{ cluster }];
  if (scope === 'site') return [{ cluster, site }];
  return WORK_LOCATIONS.map((workLocation) => ({ cluster, site, workLocation }));
}

module.exports = { REPORTS_ROLE_CONFIGS, ENV_KEY_BY_PREFIX, GROUND_PLACE, WORK_LOCATIONS, placesFor };
