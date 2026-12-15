// Shared CI/EE/QI(+others) flow-login helpers for the Catalog-Release
// suite's RFI/NC ground specs, same shape as Pulse+DRS_Smoke's own
// pds-flow-users.js - this ground drives the SAME fixed 11-role roster
// (CAT06_users/CAT07_wam) across WA01-08 (no per-Work-Area narrowing, unlike
// Pulse+DRS_Smoke's model - see CAT07's own header comment).
const { drsEnv } = require('../drs/utils/drs-ui');
const { loginAsFlowUser, loginFreshUserSession } = require('../utils/helpers');
const catState = require('./cat-state');

const ENV = drsEnv();
const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;

// {role, name, email, password} - same shape as create-data.js's envFlowUser.
function flowUser(roleKey) {
  const rec = catState.rosterUser(ENV, roleKey);
  return { role: roleKey, name: rec.name, email: rec.email, password: PASSWORD };
}

function assignees(roleKeys) {
  return Object.fromEntries(roleKeys.map((role) => [role, flowUser(role).name]));
}

async function loginAsRole(page, roleKey) {
  const { email, password } = flowUser(roleKey);
  await loginAsFlowUser(page, email, password);
}

function loginFreshRoleSession(browser, roleKey, contextOptions) {
  const { email, password } = flowUser(roleKey);
  return loginFreshUserSession(browser, email, password, contextOptions);
}

module.exports = { ENV, flowUser, assignees, loginAsRole, loginFreshRoleSession };
