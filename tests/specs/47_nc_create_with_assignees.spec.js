const { test, expect } = require('@playwright/test');
const { loginAsFlowUser } = require('../utils/helpers');
const { createData, resolveUser, createNcWithAssignees } = require('../utils/create-data');

// ===========================================================================
// 59 — NC CREATION WITH ASSIGNEE SELECTION (CR5 / CR6).
// docs/cr-drs-user-management-and-assignment-model.md §7.
//
// On the new model the NC creator picks the users in the flow: a creator who
// is part of it picks the other two (QI -> CI + EE), anyone else picks all
// three (PM -> CI + EE + QI). The pickers sit after Location -> Package ->
// Area -> Vendor Name and offer only users WAM maps there. NCCreatePage.fillForm
// follows the new field order and fills the pickers from data.assignees
// (create-data.js createNcWithAssignees; a failed create by a CI/EE/QI is
// cancelled so no draft is left - PM/EL/QL have no drafts).
//
// One test per creator in tests/fixtures/pulse-create-data.json (nc.creators);
// users from specs 56/57 (mapped on A-06c). Positive path only. An NC does not
// consume its Work Section. The NC view does not show the chosen users (only
// the creator, 2026-11-02), so routing is proven from pending lists.
//
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/47_nc_create_with_assignees.spec.js --workers=1
// ===========================================================================

const nc = (createData() || {}).nc;
test.skip(!nc, 'no NC block for this PULSE_ENV in tests/fixtures/pulse-create-data.json (old-model env)');

for (const entry of (nc && nc.creators) || []) {
  test(`${entry.creator} creates an NC and picks ${Object.keys(entry.assignees).join(' + ')}`, async ({ page }) => {
    test.setTimeout(20 * 60 * 1000);
    const creator = resolveUser(entry.creator);
    expect(creator.email, `creator ${entry.creator} not recorded - run spec 56/57 first`).toBeTruthy();

    await loginAsFlowUser(page, creator.email, process.env.BULK_USER_DEFAULT_PASSWORD);
    const res = await createNcWithAssignees(page, nc, entry, creator);
    console.log(`  ${creator.name} picked ${JSON.stringify(res.picked)} @ ${nc.form.workLocation}`);
    console.log(`  NC created: ${res.code || '(code not read)'} (${res.id})`);
  });
}
