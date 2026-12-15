const { test, expect } = require('@playwright/test');
const { drsEnv, drsSuperAdmin } = require('../config/drs-environments');
const UserManagementVendorPage = require('../drs/pages/UserManagementVendorPage');
const DATA = require('../drs/drs-data');

// ===========================================================================
// 72 — VENDORS OF EVERY TYPE EXIST (prerequisite of 73 and the WAM specs).
// docs/cr-drs-user-management-and-assignment-model.md §7 (2026-11-04).
//
// A vendor is a Service Contractor (SC), a Third-Party Inspection Agency
// (TPIA) or a Testing Agency (TA), and its users may hold only that type's
// roles (SC: CI / CM; TPIA: EE / EL / QI / QL; TA: QI only). Vendors are made
// in User Management -> App Settings -> Vendors (Add Vendor), separately from
// Add User, which only links a user to an existing vendor.
//   * SC: the vendors already holding the SOs on our ground must be there -
//     M S CHOUHAN (A-06c Civil + Electrical), SHREEJI (A16c Civil), PRATIBHA
//     (A16c Electrical). Found only, never created.
//   * TPIA / TA: our own (drs-data vendorTpia / vendorTa), found or created
//     once. A vendor has no delete, so the name is the identity.
// Positive path only (DRS setup).
// Run: npx cross-env DRS_ENV=dev PULSE_ENV=qa playwright test tests/specs/60_drs_vendor_types.spec.js --project=chromium --workers=1
// ===========================================================================

const ENV = drsEnv();
const SERVICE_CONTRACTORS = ['M S CHOUHAN INFRAVENTURES PVT LTD', 'SHREEJI CONSTRUCTION COMPANY', 'PRATIBHA ELECINFRA PVT LTD'];

test.describe.configure({ mode: 'serial' });

test.describe(`Vendors of every type (${ENV.key})`, () => {
  let context, vendors;

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext();
    vendors = new UserManagementVendorPage(await context.newPage(), ENV.userManagementUrl);
    await vendors.login(drsSuperAdmin());
  });
  test.afterAll(async () => { if (context) await context.close(); });

  for (const name of SERVICE_CONTRACTORS) {
    test(`Service Contractor "${name}" exists`, async () => {
      const found = await vendors.findVendor(name);
      expect(found, `${name} should be in the Vendors list (it holds an SO on our ground)`).not.toBeNull();
      expect(found.category).toBe('Service Contractor');
    });
  }

  for (const data of [DATA.vendorTpia, DATA.vendorTa]) {
    test(`${data.category} "${data.name}" exists (found or created once)`, async () => {
      test.setTimeout(5 * 60 * 1000);
      let found = await vendors.findVendor(data.name);
      if (!found) {
        let code = null;
        for (let i = 0; i < 5 && !code; i += 1) {
          const candidate = `${data.codePrefix}${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`;
          if (!(await vendors.findVendor(candidate))) code = candidate;
        }
        expect(code, `no free ${data.codePrefix}xxxx vendor code in 5 tries`).toBeTruthy();
        const res = await vendors.createVendor({ name: data.name, code, gst: data.gst, category: data.category });
        console.log(`  create ${data.name} (${code}) -> HTTP ${res.status} ${res.url}`);
        expect(res.status, `create answered ${res.status}: ${res.body.slice(0, 300)}`).toBeLessThan(300);
        found = await vendors.findVendor(data.name);
      } else {
        console.log(`  already exists: ${found.code} - ${found.name}`);
      }
      expect(found, `${data.name} should be in the Vendors list`).not.toBeNull();
      expect(found.category, `${data.name}'s Category`).toMatch(new RegExp(data.category.replace(/-/g, '.?'), 'i'));
    });
  }
});
