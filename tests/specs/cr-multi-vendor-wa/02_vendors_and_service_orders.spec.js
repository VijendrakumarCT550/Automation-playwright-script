const { test, expect } = require('@playwright/test');
const { drsEnv, loginSuperAdmin } = require('../../drs/utils/drs-ui');
const { drsSuperAdmin } = require('../../config/drs-environments');
const state = require('../../drs/utils/drs-state');
const UserManagementVendorPage = require('../../drs/pages/UserManagementVendorPage');
const DrsServiceOrderPage = require('../../drs/pages/DrsServiceOrderPage');
const MVG = require('./cr-mvg-data');
const { stateKey, currentProject, saveProject } = require('./cr-mvg-state');

// ===========================================================================
// CR MULTI-VENDOR WA GROUND — 02. VENDORS + SERVICE ORDERS.
// docs/cr-multi-vendor-wa-ground.md §2.
//
// 4 vendors (found-or-created once, like D01 - a vendor has no edit/delete),
// then 8 Service Orders on THIS CR's own dedicated project (01_project_setup),
// 2 per vendor, no lines yet - Work Areas/activities don't exist yet, SO Line
// Mapping is a later spec once they do.
//
// Needs 01_project_setup. Run:
//   npx cross-env DRS_ENV=dev playwright test --project=chromium tests/specs/cr-multi-vendor-wa/02_vendors_and_service_orders.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const STATE_KEY = stateKey(ENV);

test.describe.configure({ mode: 'serial' });

let context, page, project;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(5 * 60 * 1000);
  project = currentProject(ENV);
  expect(project, `no project recorded for ${STATE_KEY} - run 01_project_setup first`).toBeTruthy();
  context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  page = await context.newPage();
});

test.afterAll(async () => {
  if (context) await context.close();
});

test('02a. the 4 vendors exist (found or created once)', async () => {
  test.setTimeout(8 * 60 * 1000);
  const vendors = new UserManagementVendorPage(page, ENV.userManagementUrl);
  await vendors.login(drsSuperAdmin());

  const recordedVendors = { ...(state.envRecord(STATE_KEY).vendors || {}) };
  for (const v of MVG.vendors) {
    const recorded = recordedVendors[v.key];
    const found = await vendors.findVendor(v.name);
    if (found) {
      console.log(`  ${v.key}: already exists: ${found.code} — ${found.name}`);
      recordedVendors[v.key] = found;
      continue;
    }
    if (recorded) {
      throw new Error(
        `State records vendor ${v.key} as ${JSON.stringify(recorded)} on ${STATE_KEY}, but the vendor list ` +
        `does not show "${v.name}". Check by hand before creating another.`
      );
    }
    let code;
    for (let i = 0; i < 5 && !code; i += 1) {
      const candidate = `${v.codePrefix}${String(Math.floor(1000 + Math.random() * 9000))}`;
      if (!(await vendors.findVendor(candidate))) code = candidate;
    }
    expect(code, `could not find a free ${v.codePrefix}xxxx vendor code in 5 tries for ${v.key}`).toBeTruthy();
    const res = await vendors.createVendor({ name: v.name, code, gst: v.gst });
    console.log(`  ${v.key}: create → HTTP ${res.status} ${res.body.slice(0, 200)}`);
    expect(res.status, `${v.key} vendor create answered ${res.status}: ${res.body.slice(0, 300)}`).toBeLessThan(300);

    const after = await vendors.findVendor(v.name);
    expect(after, `${v.key} vendor "${v.name}" not in the list after a ${res.status}`).toBeTruthy();
    recordedVendors[v.key] = after;
    console.log(`  ${v.key}: created ${after.code} — ${after.name}`);
  }
  state.updateEnv(STATE_KEY, { vendors: recordedVendors });
});

test('02b. the 8 Service Orders exist on the CR project (2 per vendor, no lines yet)', async () => {
  test.setTimeout(10 * 60 * 1000);
  const vendors = state.envRecord(STATE_KEY).vendors || {};
  for (const v of MVG.vendors) {
    expect(vendors[v.key], `no recorded vendor "${v.key}" - run 02a first`).toBeTruthy();
  }

  await loginSuperAdmin(page, ENV);
  const sop = new DrsServiceOrderPage(page, ENV.baseUrl);
  // Service Orders are a DRS entity SCOPED TO ONE PROJECT (never reusable
  // across projects, unlike vendors above) - keyed on the project record
  // itself, never on the shared env record. A prior bug here cached SOs
  // env-wide: abandoning a project and starting a fresh one (2026-11-30)
  // found the OLD project's SO numbers "already recorded" and skipped
  // creating real ones for the new project - every later stage (SO
  // Configuration, SO Line Mapping) then failed/timed out against a project
  // that genuinely had zero Service Orders of its own.
  const recordedSOs = { ...(project.serviceOrders || {}) };

  for (const [i, so] of MVG.serviceOrders.entries()) {
    if (recordedSOs[so.key]) {
      console.log(`  ${so.key}: already recorded as ${recordedSOs[so.key].number}`);
      continue;
    }
    const vendor = vendors[so.vendorKey];
    const number = `99${String(Date.now() + i).slice(-8)}`;
    await sop.gotoList(project.id);
    const res = await sop.createServiceOrder({ number, vendorCode: vendor.code, vendorName: vendor.name, lines: [] });
    console.log(`  ${so.key} (${vendor.name}): create ${number} → HTTP ${res.status} ${res.body ? res.body.slice(0, 200) : ''}`);
    expect(res.status, `${so.key} create answered ${res.status}: ${(res.body || '').slice(0, 300)}`).toBeLessThan(300);

    await sop.gotoList(project.id);
    const listed = await sop.soListed(number);
    expect(listed, `${so.key} (${number}) not listed after a ${res.status}`).toBeTruthy();
    recordedSOs[so.key] = { number, vendorKey: so.vendorKey, vendorCode: vendor.code, createdAt: new Date().toISOString() };
    project.serviceOrders = recordedSOs;
    saveProject(ENV, project);
    console.log(`  ${so.key}: created SO ${number} for ${vendor.name}`);
  }
});
