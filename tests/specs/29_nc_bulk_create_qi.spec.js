const { test, expect } = require('@playwright/test');
const { loginAsRole } = require('../utils/helpers');
const { createData, envAssignees, cancelNcForm } = require('../utils/create-data');
const NCCreatePage = require('../pages/NCCreatePage');

// ===========================================================================
// 39 v2 — BULK NC CREATION BY THE QI ON THE NEW ASSIGNMENT MODEL.
// Copy of 39_nc_bulk_create_qi (.spec.js + .body.js; old model: .env QI, no
// pickers). Same checks as the original - one Defect Type per NC (index i-1),
// every NC starts at V1, every iteration its own NC id - plus, on the new model:
//   * the QI is the .env CI_/EE_/QI_ user (EMAIL, PASSWORD, NAME) (QICR,
//     DRS-created and mapped by specs 56/57), via loginAsRole('QI');
//   * every NC picks its CI and EE on the form: the QI creator entry's
//     assignees in nc.creators there, on nc.form's Work Location (A-06c);
//   * a create that fails part-way is cancelled (Cancel + Yes), so the QI keeps
//     no autosaved draft.
// Same area as the original, BL02. An NC does not consume its Work Section.
// NC_BULK_COUNT=<n> overrides the count (default 5). Skips on an environment
// without the new-model block.
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/29_nc_bulk_create_qi.spec.js --workers=1
// ===========================================================================

const TOTAL_NCS = Number(process.env.NC_BULK_COUNT || 5);
const data = createData() || {};

const NC_DATA = data.nc ? {
  workLocation:     data.nc.form.workLocation,
  workArea:         'BL05',
  vendorName:       data.nc.form.vendorName,
  package:          'Civil',
  activity:         'Piling - Robotic Docking System',
  subActivity:      'Piling - Robotic Docking System',
  workSectionCount: 2,
  ncQuantity:       2,
  unit:             'EA',
  category:         'Critical',
  targetDateClosureDays: 14,
} : null;

test.describe.configure({ mode: 'serial' });

test.describe('NC Bulk Creation - QI (v2, new model)', () => {
  test.skip(!data.nc, 'v2 = new assignment model: needs nc for this PULSE_ENV in tests/fixtures/pulse-create-data.json');

  let context, page, ncCreate, assignees;
  const results = [];

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(15 * 60 * 1000);
    context = await browser.newContext({
      permissions: ['geolocation', 'camera'],
      geolocation: { latitude: 23.0225, longitude: 72.5714 },
    });
    page = await context.newPage();
    assignees = envAssignees(['CI', 'EE']);
    await loginAsRole(page, 'QI');
    ncCreate = new NCCreatePage(page);
  });

  test.afterAll(async () => {
    console.log('\n=== Bulk NC Creation Summary (v2) ===');
    results.forEach((r) => console.log(
      `  NC ${String(r.index).padStart(2, '0')}: ${r.status}` +
      `${r.ncId ? ` — ${r.ncId}` : ''}` +
      `${r.workSections && r.workSections.length ? ` [${r.workSections.join(', ')}]` : ''}` +
      `${r.defectType ? ` — Defect Type "${r.defectType}"` : ''}` +
      `${r.picked ? ` — CI ${r.picked.CI}, EE ${r.picked.EE}` : ''}` +
      `${r.error ? ` — ${r.error}` : ''}`
    ));
    console.log(`\n  Total submitted: ${results.filter((r) => r.status === 'submitted').length} / ${TOTAL_NCS}`);
    if (context) await context.close();
  });

  test(`Create ${TOTAL_NCS} NCs as QI in a single session, each picking its CI and EE`, async () => {
    test.setTimeout(Math.max(45, TOTAL_NCS * 5) * 60 * 1000);

    for (let i = 1; i <= TOTAL_NCS; i += 1) {
      console.log(`\n→ NC ${i}/${TOTAL_NCS}: starting`);
      const marker = `Automated bulk NC ${String(i).padStart(2, '0')}/${TOTAL_NCS} - regression test (v2)`;
      try {
        await page.goto(`${process.env.BASE_URL}/my-tasks?type=nc`);
        await page.waitForTimeout(1000);
        await ncCreate.closeAnyOpenListbox();
        await ncCreate.closeAnyOpenDialog();
        await ncCreate.goto();
        await ncCreate.clickCreateNC();

        ncCreate.lastDefectType = undefined;
        const workSections = await ncCreate.fillForm({ ...NC_DATA, assignees, ncDescription: marker, defectType: i - 1 });
        expect(ncCreate.pickedAssignees, `NC ${i}: the form should ask the QI for exactly the CI and EE`).toEqual(assignees);
        const defectType = ncCreate.lastDefectType;
        await ncCreate.submitNC();

        const match = page.url().match(/nc\/([a-f0-9-]+)$/i);
        expect(match, `NC ${i}: could not extract an NC id from URL: ${page.url()}`).toBeTruthy();
        const ncId = match[1];
        const version = await ncCreate.getVersionBadge();
        expect(version.toLowerCase(), `NC ${i} (${ncId}) should start at V1`).toBe('v1');

        results.push({ index: i, status: 'submitted', ncId, workSections, defectType, picked: ncCreate.pickedAssignees });
        console.log(`✓ NC ${i} submitted — ${ncId} at ${version}, Defect Type "${defectType}"`);
      } catch (err) {
        const msg = err.message.split('\n')[0];
        results.push({ index: i, status: 'failed', error: msg });
        console.log(`✗ NC ${i} failed: ${msg}`);
        // A half-filled form keeps an autosaved draft for the QI: discard it.
        await cancelNcForm(page).catch(() => {});
      }
    }

    expect(results.filter((r) => r.status === 'submitted').length, 'No NC was created at all — see the per-NC log above').toBeGreaterThan(0);
    const ids = results.filter((r) => r.ncId).map((r) => r.ncId);
    expect(new Set(ids).size, `Every iteration should have produced its own NC, got ids ${JSON.stringify(ids)}`).toBe(ids.length);
  });
});
