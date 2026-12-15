// ===========================================================================
// 08_rfi_flow_ci v2 — one turn of the RFI pass-chain ON THE NEW ASSIGNMENT MODEL.
// Copy of 08_rfi_flow_ci.spec.js (old model, .env users). Same shared engine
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
const { runCITurn } = require("../utils/rfi-flow-turns");

test.describe.configure({ mode: "serial" });
const { createData: _v2Data } = require("../utils/create-data");
test.skip(!((_v2Data() || {}).rfi), "v2 = new assignment model: needs the rfi block for this PULSE_ENV in tests/fixtures/pulse-create-data.json");

// Actual create/resubmit/backfill logic lives in tests/utils/rfi-flow-turns.js
// (runCITurn), shared with 21_rfi_flow_single_session.spec.js — this file is
// now just: log in once, run one CI turn (every TC currently pending for CI,
// create or resubmit), done. Keeping both run paths on the exact same
// runCITurn means they can never silently drift apart.
test("CI: create pending TCs and resubmit rejected RFIs (v2, new model)", async ({ page }) => {
  // Up to 9 RFI creations/resubmissions in one session — each is a multi-step
  // form fill + checklist submit (~2-3 min), well over the default 10min.
  test.setTimeout(60 * 60 * 1000);
  await loginAsRole(page, "CI");
  await runCITurn(page);
});
