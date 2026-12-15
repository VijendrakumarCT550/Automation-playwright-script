const { test, expect } = require('@playwright/test');
const { loginAsFlowUser } = require('../utils/helpers');
const { createData, resolveUser, createRfiWithAssignees } = require('../utils/create-data');

// ===========================================================================
// 58 — RFI CREATION WITH ASSIGNEE SELECTION (CR5 / CR6).
// docs/cr-drs-user-management-and-assignment-model.md §7.
//
// On the new model the CI creating an RFI picks the EE and QI who will act on
// it (the CI is part of the flow, so they pick the other two). The pickers sit
// after Location -> Package -> Area and offer only users WAM maps there.
// RFICreatePage.fillForm follows the new field order and fills the pickers
// from data.assignees (create-data.js createRfiWithAssignees; a failed create
// is cancelled so the CI keeps no draft).
//
// Users come from specs 56/57 (mapped on A-06c); the form data and who picks
// whom are in tests/fixtures/pulse-create-data.json. Positive path only.
// Submitting consumes one Work Section (an RFI takes it for good).
//
// The record view does not show the chosen EE / QI (measured 2026-11-02), so
// "it went to exactly them" is proven by spec 60, from their pending lists.
//
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/46_rfi_create_with_assignees.spec.js --workers=1
// ===========================================================================

test('CI creates an RFI and picks its EE and QI', async ({ page }) => {
  test.setTimeout(20 * 60 * 1000);
  const rfi = (createData() || {}).rfi;
  test.skip(!rfi, 'no RFI block for this PULSE_ENV in tests/fixtures/pulse-create-data.json (old-model env)');
  const creator = resolveUser(rfi.creator);
  expect(creator.email, `creator ${rfi.creator} not recorded - run spec 56/57 first`).toBeTruthy();

  await loginAsFlowUser(page, creator.email, process.env.BULK_USER_DEFAULT_PASSWORD);
  const res = await createRfiWithAssignees(page, rfi, creator);
  console.log(`  ${creator.name} picked ${JSON.stringify(res.picked)} @ ${rfi.form.workLocation}, Work Section ${res.workSection}`);
  console.log(`  RFI created: ${res.code || '(code not read)'} (${res.id})`);
});
