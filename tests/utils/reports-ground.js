// The Reports module automation ground (docs/reports-module-automation.md): a FRESH,
// dedicated user batch (prefix "...RPT", batch 299) created + mapped by specs 83/84
// specifically for Reports testing, at Gujarat > Khavda > S05b (Cluster Admin/Site
// Admin/Management User are above Work-Location level, so they're just Gujarat /
// Gujarat>Khavda). SUPERSEDED the original plan of hunting for whoever happened to already be
// mapped (app owner, 2026-12-01: "create fresh user and map them... this is simple"). Credentials
// are in .env as REPORT_USER_ROLE_<ROLE>_EMAIL (the app owner's own naming); password is always
// BULK_USER_DEFAULT_PASSWORD. Source of truth for prefixes/places:
// tests/fixtures/drs/reports-role-configs.js — re-running specs 83+84 regenerates this whole
// batch and the matching .env block.
//
// Super Admin deliberately excluded here (app owner, 2026-12-01: "leave super admin later we
// will include").
//
// Management User's scope CHANGED 2026-12-02 (app owner: "keep it at Site level not below") —
// was Work Area (S05b>BL01), is now 'site' like Site Admin. That earlier Work-Area mapping also
// surfaced a real DRS app bug (multiple cascade levels staged as separate place entries — see
// docs/bug-report-drs-wam-multi-level-staging.md); the 'site' scope sidesteps it by routing
// through the same safe addPlacesBatch path every other role already uses.
//
// `wamRoleLabel` is the exact text the WAM report's Role filter/column uses for this role —
// needed to cross-check the .env email's username actually shows up under the right role.
// `scope` says which filter level actually resolves this role, since Cluster Admin/Site
// Admin/Management User aren't Work-Location-scoped the way the rest are (confirmed live:
// filtering the WAM report by Work Location=S05b excludes all three entirely).
const REQUIRED_USERS = [
  { role: 'CAD', envKey: 'REPORT_USER_ROLE_CAD_EMAIL', wamRoleLabel: 'Cluster Admin', scope: 'cluster' },
  { role: 'SAD', envKey: 'REPORT_USER_ROLE_SAD_EMAIL', wamRoleLabel: 'Site Admin', scope: 'site' },
  { role: 'PAD', envKey: 'REPORT_USER_ROLE_PAD_EMAIL', wamRoleLabel: 'Plot Admin', scope: 'workLocation' },
  { role: 'PM', envKey: 'REPORT_USER_ROLE_PM_EMAIL', wamRoleLabel: 'Project Manager', scope: 'workLocation' },
  { role: 'EL', envKey: 'REPORT_USER_ROLE_EL_EMAIL', wamRoleLabel: 'Execution Lead', scope: 'workLocation' },
  { role: 'QL', envKey: 'REPORT_USER_ROLE_QL_EMAIL', wamRoleLabel: 'Quality Lead', scope: 'workLocation' },
  { role: 'CM', envKey: 'REPORT_USER_ROLE_CM_EMAIL', wamRoleLabel: 'Contractor Manager', scope: 'workLocation' },
  { role: 'CI', envKey: 'REPORT_USER_ROLE_CI_EMAIL', wamRoleLabel: 'Contractor Incharge', scope: 'workLocation' },
  { role: 'EE', envKey: 'REPORT_USER_ROLE_EE_EMAIL', wamRoleLabel: 'Execution Engineer', scope: 'workLocation' },
  { role: 'QI', envKey: 'REPORT_USER_ROLE_QI_EMAIL', wamRoleLabel: 'Quality Inspector', scope: 'workLocation' },
  { role: 'MU', envKey: 'REPORT_USER_ROLE_MU_EMAIL', wamRoleLabel: 'Management User', scope: 'site' },
];

const GROUND = { cluster: 'Gujarat', site: 'Khavda', workLocation: 'S05b', workArea: 'BL01' };

function requiredUsers() {
  return REQUIRED_USERS.map((u) => {
    const email = process.env[u.envKey];
    return {
      ...u,
      email,
      username: email ? email.split('@')[0] : null,
      password: process.env.BULK_USER_DEFAULT_PASSWORD,
    };
  });
}

module.exports = { REQUIRED_USERS, GROUND, requiredUsers };
