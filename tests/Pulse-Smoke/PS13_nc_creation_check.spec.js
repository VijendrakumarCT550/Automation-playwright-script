// ===========================================================================
// Pulse-Smoke, Stage 13 — NC CREATION CHECK (EE and QI, desktop + mobile).
//
// Port of tests/specs/09_nc_create_qi.spec.js, extended to both NC creators
// (per the app owner, docs/app-owner-decisions-and-conventions.md §3.10: NC
// is created by the EE and the QI — the reverse of RFI, which CI creates).
// Proves each creator role can independently raise a brand-new NC end to
// end (not a draft) and land on V1, on both desktop and mobile viewports,
// using Pulse-Smoke's own fixed roster (PS01/PS02). This is the
// creation-check tier; the full NC pass-chain (create -> respond ->
// review -> review, EE/QI as creators) is separate, upcoming work.
//
// assignees is passed as the full {CI, EE, QI} set — BasePage.selectAssignees
// only fills whichever picker the form actually shows for this creator (the
// other two roles, never the creator's own), so the same call works
// whichever of EE/QI is creating.
//
// Ground: A-06c / BL02 / Civil (NC family's own ground in this suite,
// matching tests/specs/09 and 22).
// ===========================================================================
const { test, expect, devices } = require('@playwright/test');
const { loginFreshUserSession } = require('../utils/helpers');
const { pulseSmokeUser, pulseSmokeAssignees: envAssignees } = require('../utils/pulse-smoke-users');
const NCCreatePage = require('../pages/NCCreatePage');

function loginFreshRoleSession(browser, role, contextOptions) {
  const { email, password } = pulseSmokeUser(role);
  return loginFreshUserSession(browser, email, password, contextOptions);
}

// NC Quantity/UOM rule (per app owner): both required UNLESS the selected
// Unit is "Not Applicable (NA)", in which case NC Quantity is not required.
const NC_DATA = {
  workLocation: 'A-06c',
  workArea: 'BL02',
  vendorName: 'CHOUHAN',
  package: 'Civil',
  activity: 'Piling - Robotic Docking System',
  subActivity: 'Piling - Robotic Docking System',
  workSectionCount: 2,
  ncQuantity: 2,
  unit: 'EA',
  ncDescription: 'Automated NC creation check (Pulse-Smoke)',
  defectType: '__first__',
  category: 'Critical',
  targetDateClosureDays: 14,
};

const VIEWS = [
  { key: 'desktop', device: {} },
  { key: 'mobile', device: (({ defaultBrowserType, ...d }) => d)(devices['Pixel 7']) },
];

test.describe('Pulse-Smoke Stage 13 - NC creation check (EE and QI, A-06c)', () => {
  for (const view of VIEWS) {
    for (const creator of ['QI', 'EE']) {
      test(`${creator} can create a new NC, picking whichever assignee pickers the form shows (${view.key})`, async ({ browser }) => {
        test.setTimeout(10 * 60 * 1000);
        const { context, page } = await loginFreshRoleSession(browser, creator, {
          ...view.device,
          permissions: ['geolocation', 'camera'],
          geolocation: { latitude: 23.0225, longitude: 72.5714 },
        });
        try {
          const ncCreate = new NCCreatePage(page);
          await ncCreate.goto();
          await ncCreate.clickCreateNC();
          await ncCreate.fillForm({ ...NC_DATA, assignees: envAssignees(['CI', 'EE', 'QI']) });
          await ncCreate.submitNC();
          console.log(`${creator} ${view.key}: NC post-submit URL: ${page.url()}`);

          const match = page.url().match(/nc\/([a-f0-9-]+)$/i);
          expect(match, `${creator} ${view.key}: could not extract NC id from URL: ${page.url()}`).toBeTruthy();

          const version = await ncCreate.getVersionBadge();
          expect(version.toLowerCase(), `${creator} ${view.key}: a freshly created NC should start at V1`).toBe('v1');
        } finally {
          await context.close();
        }
      });
    }
  }
});
