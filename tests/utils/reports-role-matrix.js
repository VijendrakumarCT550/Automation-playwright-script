// Shared role-wise mechanics for the Reports module Group A specs (docs/reports-module-automation.md
// §7 execution order). One shared matrix, reused by each report's own role-wise spec (91 RFI status
// first; others follow the same shape).
const { requiredUsers, GROUND } = require('./reports-ground');

// Execution order per the plan doc, §7 (app owner, 2026-12-01/02, several rounds of corrections):
// Super Admin -> Admin -> Cluster Admin -> Site Admin -> Plot Admin -> Project Manager ->
// Execution Lead -> Quality Lead -> Contractor Manager -> CI -> EE -> QI -> Management User.
// Super Admin and Admin are the SAME account (ADMIN_EMAIL === DRS_SUPER_ADMIN_EMAIL, confirmed
// live — Pulse's own header shows "Admin" for it) — one entry, not two identical logins.
const ROLE_MATRIX = [
  { role: 'Super Admin / Admin', email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD, scope: 'all' },
  ...requiredUsers(),
];

// Every row in `rows` that VIOLATES `scope`'s region rule — empty array means every row is
// within bounds. Checks only columns that actually exist in this download (`rows[0]` has them),
// so a report lacking a given column just skips that dimension rather than failing on a column
// that was never there to begin with (same "not every report has every column" principle
// checkField already uses for filter-field column matching).
function scopeViolations(rows, scope) {
  if (scope === 'all' || !rows.length) return [];
  const col = (name) => (Object.prototype.hasOwnProperty.call(rows[0], name) ? name : null);
  const cluster = col('Cluster');
  const site = col('Site');
  const workLocation = col('Work Location');
  const workArea = col('Work Area');

  if (scope === 'cluster') {
    if (!cluster) return [];
    return rows.filter((r) => r[cluster] !== GROUND.cluster);
  }
  if (scope === 'site') {
    return rows.filter((r) => (cluster && r[cluster] !== GROUND.cluster) || (site && r[site] !== GROUND.site));
  }
  if (scope === 'workLocation') {
    // Work-Location-scoped Reports-ground roles are mapped at BOTH S05b and A-06c
    // (tests/fixtures/drs/reports-role-configs.js) — either is in-bounds.
    if (!workLocation) return [];
    return rows.filter((r) => ![GROUND.workLocation, 'A-06c'].includes(r[workLocation]));
  }
  if (scope === 'workArea') {
    return rows.filter((r) => (workLocation && r[workLocation] !== GROUND.workLocation) || (workArea && r[workArea] !== GROUND.workArea));
  }
  return [];
}

module.exports = { ROLE_MATRIX, scopeViolations };
