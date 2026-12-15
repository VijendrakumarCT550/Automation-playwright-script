const { test, expect } = require('@playwright/test');
const { loginAsRole } = require('../utils/helpers');
const { createData, envFlowUser, envAssignees, createRfiWithAssignees } = require('../utils/create-data');

// ===========================================================================
// 03 v2 — BULK RFI CREATION BY THE CI ON THE NEW ASSIGNMENT MODEL.
// Copy of 03_rfi_bulk_create.spec.js (old model: .env CI, no pickers). Here:
//   * the CI is the .env CI_ user (on pulse-qa the DRS-created CR batch of
//     specs 56/57), via loginAsRole('CI');
//   * every RFI picks the .env EE and QI on the form (EE_NAME / QI_NAME), using
//     the shared create-data.js steps - a create that fails part-way is
//     cancelled, so the CI keeps no autosaved draft;
//   * same ground as the original - A-06c / BL03 - kept apart from the flow
//     regression's BL01. Each RFI consumes one Work Section for good.
// RFI_BULK_COUNT=<n> overrides the count (default 10). Skips on an environment
// without the new-model block.
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/03_rfi_bulk_create.spec.js --workers=1
// ===========================================================================

const TOTAL_RFIS = Number(process.env.RFI_BULK_COUNT || 10);
const WORK_AREA = 'BL05';
const data = createData() || {};

test.describe('RFI Bulk Creation - CI (v2, new model)', () => {
  test.skip(!data.rfi, 'v2 = new assignment model: needs rfi for this PULSE_ENV in tests/fixtures/pulse-create-data.json');

  let context, page, creator;
  const results = [];

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(15 * 60 * 1000);
    context = await browser.newContext({
      permissions: ['geolocation', 'camera'],
      geolocation: { latitude: 23.0225, longitude: 72.5714 },
    });
    page = await context.newPage();
    creator = envFlowUser('CI');
    await loginAsRole(page, 'CI');
  });

  test.afterAll(async () => {
    console.log('\n=== Bulk RFI Creation Summary (v2) ===');
    results.forEach((r) => console.log(
      `  RFI ${String(r.index).padStart(2, '0')}: ${r.status}` +
      `${r.code ? ` — ${r.code}` : ''}${r.picked ? ` — EE ${r.picked.EE}, QI ${r.picked.QI}` : ''}` +
      `${r.error ? ` — ${r.error}` : ''}`
    ));
    console.log(`\n  Total submitted: ${results.filter((r) => r.status === 'submitted').length} / ${TOTAL_RFIS}`);
    if (context) await context.close();
  });

  test(`Create ${TOTAL_RFIS} RFIs as CI in a single session, each picking its EE and QI`, async () => {
    test.setTimeout(Math.max(45, TOTAL_RFIS * 4) * 60 * 1000);
    const rfi = { ...data.rfi, assignees: envAssignees(['EE', 'QI']), form: { ...data.rfi.form, workArea: WORK_AREA } };

    for (let i = 1; i <= TOTAL_RFIS; i += 1) {
      console.log(`\n→ RFI ${i}/${TOTAL_RFIS}: starting`);
      try {
        const res = await createRfiWithAssignees(page, rfi, creator);
        results.push({ index: i, status: 'submitted', code: res.code, picked: res.picked });
        console.log(`✓ RFI ${i} submitted — ${res.code || res.id} (Work Section ${res.workSection})`);
      } catch (err) {
        const msg = err.message.split('\n')[0];
        results.push({ index: i, status: 'failed', error: msg });
        console.log(`✗ RFI ${i} failed: ${msg}`);
        // Continue to the next one - one failure does not end the batch.
      }
    }

    expect(results.filter((r) => r.status === 'submitted').length, 'No RFI was created at all').toBeGreaterThan(0);
  });
});
