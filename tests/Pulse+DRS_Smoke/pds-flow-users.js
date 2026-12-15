// Shared CI/EE/QI(+PM/EL/QL) flow-login helpers for the Pulse+DRS_Smoke
// suite's ported feature specs (PDS12+) - every one of them drives the SAME
// fixed roster (P1CI/P1EE/P1QI/P1PM/P1EL/P1QL, scoped to Civil+Electrical @
// PDSWA1 by PDS09_wam) rather than a separate roster slice per spec,
// mirroring how Pulse-Smoke's PS07+ specs all drive its own single fixed
// roster (PS01/PS02). PM/EL/QL added 2026-12-15 for PDS19 (NC flow matrix).
const { drsEnv } = require('../drs/utils/drs-ui');
const { loginAsFlowUser, loginFreshUserSession } = require('../utils/helpers');
const { rosterUser } = require('./pds-mvg-state');

const ENV = drsEnv();
const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;
const ROSTER_KEYS = { CI: 'P1CI', EE: 'P1EE', QI: 'P1QI', PM: 'P1PM', EL: 'P1EL', QL: 'P1QL' };

// {role, name, email, password} - same shape as create-data.js's envFlowUser.
function flowUser(role) {
  const rec = rosterUser(ENV, ROSTER_KEYS[role]);
  return { role, name: rec.name, email: rec.email, password: PASSWORD };
}

// { EE: name, QI: name, ... } - same shape as pulse-smoke-users.js's
// pulseSmokeAssignees(roles).
function assignees(roles) {
  return Object.fromEntries(roles.map((role) => [role, flowUser(role).name]));
}

async function loginAsRole(page, role) {
  const { email, password } = flowUser(role);
  await loginAsFlowUser(page, email, password);
}

function loginFreshRoleSession(browser, role, contextOptions) {
  const { email, password } = flowUser(role);
  return loginFreshUserSession(browser, email, password, contextOptions);
}

module.exports = { ENV, ROSTER_KEYS, flowUser, assignees, loginAsRole, loginFreshRoleSession };
