const { test, expect } = require('@playwright/test');
const { loginAsRole } = require('../utils/helpers');
const { createData, envFlowUser, envAssignees, createRfiWithAssignees } = require('../utils/create-data');

// ===========================================================================
// 20 v2 — ONE RFI PER WORK AREA, IN PARALLEL, ON THE NEW ASSIGNMENT MODEL.
// Copy of 20_rfi_bulk_create_multi_location.spec.js (old model: .env CI, no
// pickers). One test per entry below, each with its own login, so
// `--workers=N` runs them side by side (one account may hold several sessions).
// On the new model:
//   * the CI is the .env CI_ user (on pulse-qa the CR batch - CICR,
//     DRS-created and mapped by specs 56/57), via loginAsRole('CI');
//   * every RFI picks the .env EE and QI on the form (EE_NAME / QI_NAME), through
//     the shared create-data.js steps (a failed create is cancelled - no draft);
//   * the original's BL016 / BL018 were BL16 / BL18 (typos), but BL16-BL19 have
//     NO free Work Section left for "Pre Pour Inspection - Pile" (measured
//     2026-11-02: 492 total / 0 free), so they are swapped for BL08-BL11, whose
//     RFIs the app owner cleared from the database (BL06-BL11, 2026-11-02).
// All entries are on A-06c, the Work Location the new-model users are mapped
// to (S05b refuses the flow roles - app bug, 2026-11-02). Each RFI consumes one
// Work Section for good. Skips on an environment without the new-model block.
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/14_rfi_bulk_create_multi_location.spec.js --project=chromium --workers=4
// ===========================================================================

const WORK_AREAS = ['BL08', 'BL09', 'BL10', 'BL11', 'BL05', 'BL06', 'BL07'];
const data = createData() || {};

test.describe('RFI bulk creation across Work Areas (v2, new model)', () => {
  test.skip(!data.rfi, 'v2 = new assignment model: needs rfi for this PULSE_ENV in tests/fixtures/pulse-create-data.json');

  for (const [index, workArea] of WORK_AREAS.entries()) {
    test(`Create RFI ${index + 1}/${WORK_AREAS.length} — ${data.rfi ? data.rfi.form.workLocation : '?'}/${workArea}`, async ({ page }) => {
      // Fresh login (the PWA first load can take minutes) + form + checklist.
      test.setTimeout(15 * 60 * 1000);
      const creator = envFlowUser('CI');
      await loginAsRole(page, 'CI');
      const res = await createRfiWithAssignees(page, { ...data.rfi, assignees: envAssignees(['EE', 'QI']), form: { ...data.rfi.form, workArea } }, creator);
      expect(res.id, 'RFI id after submit').toBeTruthy();
      console.log(`✓ Created RFI for ${data.rfi.form.workLocation}/${workArea}: ${res.code || res.id} — EE ${res.picked.EE}, QI ${res.picked.QI}`);
    });
  }
});
