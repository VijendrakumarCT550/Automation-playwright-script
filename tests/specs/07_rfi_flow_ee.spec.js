// ===========================================================================
// 09_rfi_flow_ee v2 — one turn of the RFI pass-chain ON THE NEW ASSIGNMENT MODEL.
// Copy of 09_rfi_flow_ee.spec.js (old model, .env users). Same shared engine
// (tests/utils/rfi-flow-turns.js) and tracker; on the new model:
//   * CI / EE / QI are the .env CI_/EE_/QI_ user (EMAIL, PASSWORD, NAME)
//     (DRS-created, DRS-mapped by specs 56/57), via loginAsRole;
//   * the CI PICKS the EE and QI on the create form, and checklist images follow the
//     version rule (V1: 1 image on TC-n's question n; each resubmit v images on the next
//     question; from V3 the question two back is cleared) - asserted by CI, EE and QI;
// Runs only through its own v2 chain projects in playwright.config.js
// (v2-ci-pass-N / v2-ee-pass-N / v2-qi-pass-N), never under `chromium`. Skips on an environment without the block.
// Run: npm run reset:rfi-tracker && npx cross-env PULSE_ENV=qa playwright test --project=v2-qi-pass-3
// ===========================================================================
const { test } = require("@playwright/test");
const { loginAsRole } = require("../utils/helpers");
const { runEETurn } = require("../utils/rfi-flow-turns");

test.describe.configure({ mode: "serial" });
const { createData: _v2Data } = require("../utils/create-data");
test.skip(!((_v2Data() || {}).rfi), "v2 = new assignment model: needs the rfi block for this PULSE_ENV in tests/fixtures/pulse-create-data.json");

// Actual approve/reject logic lives in tests/utils/rfi-flow-turns.js
// (runEETurn), shared with 21_rfi_flow_single_session.spec.js — this file is
// now just: log in once, run one EE turn (every TC currently pending for
// EE), done.
test("EE: approve/reject every RFI whose next step is mine (v2, new model)", async ({ page }) => {
  test.setTimeout(45 * 60 * 1000);
  await loginAsRole(page, "EE");
  await runEETurn(page);
});
