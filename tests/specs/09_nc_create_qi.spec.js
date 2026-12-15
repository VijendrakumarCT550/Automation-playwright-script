// ===========================================================================
// 14 v2 — THE QI CREATES AN NC ON THE NEW ASSIGNMENT MODEL.
// Copy of 14_nc_create_qi.spec.js (old model: .env QI, no pickers). Here the QI
// is the .env CI_/EE_/QI_ user (EMAIL, PASSWORD, NAME) (QICR, DRS-created
// and mapped by specs 56/57, via loginAsRole), on nc.form's Work Location
// (A-06c), and the form PICKS the CI and EE (the QI creator entry's assignees
// in nc.creators) - NCCreatePage.fillForm follows the new Location -> Package ->
// Area -> Vendor -> pickers order. Skips on an environment without that block.
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/09_nc_create_qi.spec.js --workers=1
// ===========================================================================
const { test, expect } = require('@playwright/test');
const { loginAsRole } = require('../utils/helpers');
const NCCreatePage = require('../pages/NCCreatePage');
const { createData: _v2Data, envAssignees } = require('../utils/create-data');
const _v2 = _v2Data() || {};
test.skip(!(_v2.nc), 'v2 = new assignment model: needs nc for this PULSE_ENV in tests/fixtures/pulse-create-data.json');
const V2_OVERRIDES = _v2.nc ? { workLocation: _v2.nc.form.workLocation, vendorName: _v2.nc.form.vendorName, assignees: envAssignees(['CI', 'EE']) } : {};


// NC Quantity/UOM rule (per app owner): both required UNLESS the selected
// Unit is "Not Applicable (NA)", in which case NC Quantity is not required.
const NC_DATA = {
  // Explicitly 'A-06c' — user-confirmed live: unlike when this was last
  // validated, Work Location is NOT pre-populated for QI anymore and must
  // be explicitly selected, or every downstream dropdown (Work Area,
  // Vendor, Package, Activity, ...) stays empty with nothing to pick.
  workLocation:     'A-06c',
  // '__first__' rather than a hardcoded 'BL01' — confirmed live that A-06c's
  // Work Area list for NC creation doesn't start at BL01 (BL06 was first),
  // so specific area names aren't reliably present; any valid area works
  // equally well for exercising NC creation itself.
  // workArea:         '__first__',
  workArea:         'BL02',
  vendorName:       'CHOUHAN',
  package:          'Civil',
  activity:         'Piling - Robotic Docking System',
  subActivity:      'Piling - Robotic Docking System',
  workSectionCount: 2,
  ncQuantity:       2,
  unit:             'EA',
  ncDescription:    'Automated NC creation - regression test',
  // Defect Type is a DROPDOWN since the 2026-09-17 app change, and the app
  // derives its options from the fields above — "Workmanship defect" (the old
  // free-text value) is not in any list. '__first__' takes whatever this
  // activity offers; put a real label here to prefer one, it falls back to the
  // first option when that label is not on offer. See
  // NCCreatePage.selectDefectType.
  defectType:       '__first__',
  category:         'Critical',
  // Newly mandatory fields (per app change): Target Date for Closure (14
  // days from today) and Capture Photo (capturePhoto defaults to true in
  // NCCreatePage.fillForm, so it's not repeated here).
  targetDateClosureDays: 14,
};

// NC creation is done by the Quality Inspector (QI role) — the reverse of
// RFI, which CI creates. This spec covers creation only; the CI
// corrective-action/resubmit + EE/QI review flow is separate, upcoming work.
test('QI can create a new NC, picking its CI and EE (v2, new model)', async ({ page }) => {
  test.setTimeout(10 * 60 * 1000);
  await loginAsRole(page, 'QI');

  const ncCreate = new NCCreatePage(page);
  await ncCreate.goto();
  await ncCreate.clickCreateNC();
  await ncCreate.fillForm({ ...NC_DATA, ...V2_OVERRIDES });
  await ncCreate.submitNC();
  console.log(`NC post-submit URL: ${page.url()}`);

  const match = page.url().match(/nc\/([a-f0-9-]+)$/i);
  expect(match, `Could not extract NC id from URL: ${page.url()}`).toBeTruthy();

  const version = await ncCreate.getVersionBadge();
  expect(version.toLowerCase()).toBe('v1');
});
