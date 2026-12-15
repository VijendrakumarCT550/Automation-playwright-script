const { specOnDrs, blArea, runSpecBody } = require('./spec-on-drs');

// ===========================================================================
// IN07. negative authorisation — Negative authorisation (spec 33): each role is refused what it may not do.
//
// RUNS tests/specs/33_negative_authorisation.spec.js UNCHANGED on the DRS project
// (app owner, 2026-09-26: "add all"). specOnDrs points the spec at the DRS
// profile, users and ground; see spec-on-drs.js. Ground (docs/drs-pulse-integration.md):
// BL08 for the linked-NC specs (IN10-IN12),
// IN04's NC Robotic Docking, so no triple is shared), BL05 for the NC-create specs.
//
// WAM (2026-11-27): the body's own ROLES (CAD/PM/EL/QL/CM/CI) must each hold a
// role+place before they can even log in - a DRS-created user is roleless
// until granted one via "Pulse -> User Assignments" (ensureWorkAreaMapping,
// the same helper IN02/IN04/IN05/IN06 use). This is this stage's own
// prerequisite, same as every other IN spec owns its own (feedback:
// "every smoke stage provisions its own WAM/data prereqs"). The exact Work
// Area does not matter for a menu/route test - CR2 grants cover the whole
// Work Location - so the first plain BL area is just a valid one to pass.
//
// Run: PULSE_ENV=uat npx playwright test --project=integration tests/integration/IN07_negative_authorisation.spec.js
// ===========================================================================

specOnDrs({ roles: ['CAD', 'PM', 'EL', 'QL', 'CM', 'CI'], ground: { workArea: blArea(1) }, wam: { label: 'IN07 prereq' } });
runSpecBody(require.resolve('../specs/bodies/23_negative_authorisation.body.js'));
