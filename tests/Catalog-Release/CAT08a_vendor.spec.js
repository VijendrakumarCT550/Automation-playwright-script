const { test, expect } = require('@playwright/test');
const { drsEnv } = require('../drs/utils/drs-ui');
const { drsSuperAdmin } = require('../config/drs-environments');
const UserManagementVendorPage = require('../drs/pages/UserManagementVendorPage');
const CAT = require('./cat-data');

// ===========================================================================
// Catalog-Release — 08a. DEDICATED VENDOR.
//
// A vendor master of this suite's OWN (app owner, 2026-12-15: "why not you
// are creating separate vendor and SO for this setup?" - the first attempt
// reused the existing "CR-MVG Civil Vendor 1" purely out of convenience,
// inconsistent with the dedicated-site/catalog isolation this suite
// otherwise follows). Found-or-created once - a vendor has no edit/delete,
// and is a DRS-wide master (not project-scoped), same as every other
// suite's own vendor(s).
//
// Run:
//   npx cross-env DRS_ENV=dev playwright test --project=catalog-release tests/Catalog-Release/CAT08a_vendor.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();

test('CAT08a. the dedicated Catalog-Release vendor exists (found or created once)', async ({ browser }) => {
  test.setTimeout(5 * 60 * 1000);
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await context.newPage();
  try {
    const vendors = new UserManagementVendorPage(page, ENV.userManagementUrl);
    await vendors.login(drsSuperAdmin());

    const found = await vendors.findVendor(CAT.vendor.name);
    if (found) {
      console.log(`  already exists: ${found.code} — ${found.name}`);
      return;
    }

    let code;
    for (let i = 0; i < 5 && !code; i += 1) {
      const candidate = `${CAT.vendor.codePrefix}${String(Math.floor(1000 + Math.random() * 9000))}`;
      if (!(await vendors.findVendor(candidate))) code = candidate;
    }
    expect(code, `could not find a free ${CAT.vendor.codePrefix}xxxx vendor code in 5 tries`).toBeTruthy();
    const res = await vendors.createVendor({ name: CAT.vendor.name, code, gst: CAT.vendor.gst });
    console.log(`  create -> HTTP ${res.status} ${res.body.slice(0, 200)}`);
    expect(res.status, `vendor create answered ${res.status}: ${res.body.slice(0, 300)}`).toBeLessThan(300);

    const after = await vendors.findVendor(CAT.vendor.name);
    expect(after, `vendor "${CAT.vendor.name}" not in the list after a ${res.status}`).toBeTruthy();
    console.log(`  created ${after.code} — ${after.name}`);
  } finally {
    await context.close();
  }
});
