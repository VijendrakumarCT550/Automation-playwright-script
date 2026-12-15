// ===========================================================================
// 15_nc_flow_qi v2 — one turn of the NC pass-chain ON THE NEW ASSIGNMENT MODEL.
// Copy of 15_nc_flow_qi.spec.js (old model, .env users). Same shared engine
// (tests/utils/nc-flow-turns.js) and tracker; on the new model:
//   * CI / EE / QI are the .env CI_/EE_/QI_ user (EMAIL, PASSWORD, NAME)
//     (DRS-created, DRS-mapped by specs 56/57), via loginAsRole;
//   * the QI creating the NC PICKS the CI and EE, on the Work Location the users are mapped to;
// Runs only through its own v2 chain projects in playwright.config.js
// (v2-nc-qi-create / v2-nc-ci-pass-N / v2-nc-ee-pass-N / v2-nc-qi-pass-N), never under `chromium`. Skips on an environment without the block.
// Run: npm run reset:nc-tracker && npx cross-env PULSE_ENV=qa playwright test --project=v2-nc-qi-pass-3
// ===========================================================================
const { test } = require('@playwright/test');
const { loginAsRole } = require('../utils/helpers');
const { runQITurn } = require('../utils/nc-flow-turns');

test.describe.configure({ mode: 'serial' });
const { createData: _v2Data } = require('../utils/create-data');
test.skip(!((_v2Data() || {}).nc), 'v2 = new assignment model: needs the nc block for this PULSE_ENV in tests/fixtures/pulse-create-data.json');

// Actual create/review logic lives in tests/utils/nc-flow-turns.js
// (runQITurn), shared with 22_nc_flow_single_session.spec.js — this file is
// now just: log in once, run one QI turn (every TC currently pending for
// QI, create or approve/reject), done.
test('QI: create pending TCs and review every NC whose next step is mine (v2, new model)', async ({ page }) => {
  test.setTimeout(30 * 60 * 1000);
  await loginAsRole(page, 'QI');
  await runQITurn(page);
});
