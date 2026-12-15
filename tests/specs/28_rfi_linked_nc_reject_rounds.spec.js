// ===========================================================================
// 38 v2 — LINKED NC REJECTED BACK TO CI ON THE NEW ASSIGNMENT MODEL.
// Copy of 38_rfi_linked_nc_reject_rounds.spec.js (+ .body.js) (old model). Same steps; on the new model:
//   * CI / EE / QI are the .env CI_ / EE_ / QI_ users (on pulse-qa the CR batch of
//     specs 56/57, DRS-created and mapped on A-06c), via loginAsRole;
//   * the CI picks the EE and QI on the create form - the shared fillPageOne
//     (rfi-dependency-flow.js) gives the .env EE_NAME / QI_NAME when the caller
//     names none;
//   * a linked NC raised from the RFI review has NO pickers: the RFI's CI, EE
//     and QI are assigned to it automatically (app owner, 2026-11-02).
// The body (28_rfi_linked_nc_reject_rounds.body.js) needs no change, so this runs it as is.
// Skips on an environment without the rfi block of tests/fixtures/pulse-create-data.json.
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/28_rfi_linked_nc_reject_rounds.spec.js --project=chromium --workers=1
// ===========================================================================
const { test } = require('@playwright/test');
const { createData: _v2Data } = require('../utils/create-data');
test.skip(!((_v2Data() || {}).rfi), 'v2 = new assignment model: needs the rfi block for this PULSE_ENV in tests/fixtures/pulse-create-data.json');
require('./bodies/28_rfi_linked_nc_reject_rounds.body.js');
