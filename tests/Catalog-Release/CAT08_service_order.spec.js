const { test, expect } = require('@playwright/test');
const { drsEnv, loginSuperAdmin } = require('../drs/utils/drs-ui');
const { drsSuperAdmin } = require('../config/drs-environments');
const UserManagementVendorPage = require('../drs/pages/UserManagementVendorPage');
const DrsServiceOrderPage = require('../drs/pages/DrsServiceOrderPage');
const CAT = require('./cat-data');
const catState = require('./cat-state');

// ===========================================================================
// Catalog-Release — 08. SERVICE ORDER (unblocks CI/CM's WAM).
//
// Added after CAT07 found CI/CM (VENDOR-type users) can't be granted a place
// at "Catalog-01" at all ("site has no option 'Catalog-01'") - a vendor
// user's place options are scoped to where THEIR vendor holds a Service
// Order on the project, which this ground never created (we jumped straight
// from Work Areas/pin to users). One SO, no lines yet, for this suite's own
// dedicated vendor (CAT08a_vendor.spec.js - found live by name, no state
// lookup needed, vendors aren't project-scoped). CAT07 is retried (CI/CM
// only) after this.
//
// Needs CAT03_project_setup, CAT08a_vendor. Run:
//   npx cross-env DRS_ENV=dev playwright test --project=catalog-release tests/Catalog-Release/CAT08_service_order.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const VENDOR_NAME = CAT.vendor.name;

test('CAT08. a Service Order for the dedicated vendor exists on this run\'s project', async ({ browser }) => {
  test.setTimeout(10 * 60 * 1000);

  const run = catState.currentRun(ENV);
  expect(run, 'no Catalog-Release run recorded - run CAT00_site_setup first').toBeTruthy();
  expect(run.project, 'no project recorded - run CAT03_project_setup first').toBeTruthy();

  if (run.serviceOrder) {
    console.log(`  already recorded as ${run.serviceOrder.number}`);
    return;
  }

  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  try {
    const vendors = new UserManagementVendorPage(page, ENV.userManagementUrl);
    await vendors.login(drsSuperAdmin());
    const vendor = await vendors.findVendor(VENDOR_NAME);
    expect(vendor, `vendor "${VENDOR_NAME}" not found - expected an existing DRS-wide master`).toBeTruthy();

    await loginSuperAdmin(page, ENV);
    const sop = new DrsServiceOrderPage(page, ENV.baseUrl);
    const number = `99${String(Date.now()).slice(-8)}`;
    await sop.gotoList(run.project.id);
    const res = await sop.createServiceOrder({ number, vendorCode: vendor.code, vendorName: vendor.name, lines: [] });
    console.log(`  create ${number} for ${vendor.name} -> HTTP ${res.status} ${res.body ? res.body.slice(0, 200) : ''}`);
    expect(res.status, `create answered ${res.status}: ${(res.body || '').slice(0, 300)}`).toBeLessThan(300);

    await sop.gotoList(run.project.id);
    const listed = await sop.soListed(number);
    expect(listed, `${number} not listed after a ${res.status}`).toBeTruthy();

    catState.patchCurrentRun(ENV, {
      serviceOrder: { number, vendorCode: vendor.code, vendorName: vendor.name, createdAt: new Date().toISOString() },
    });
    console.log(`  created SO ${number} for ${vendor.name}`);
  } finally {
    await context.close();
  }
});
