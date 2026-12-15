// ===========================================================================
// Pulse+DRS_Smoke — 18. NC CREATION CHECK (EE and QI, desktop + mobile).
//
// Ported from tests/Pulse-Smoke/PS13_nc_creation_check.spec.js, unchanged in
// mechanism - only the ground is this suite's own (PDSWA1 / Civil / PC05.1,
// P1CI/P1EE/P1QI). Proves each creator role (EE and QI - NC's reverse of
// RFI, which CI creates) can independently raise a brand-new NC end to end
// (not a draft) and land on V1, on both desktop and mobile viewports.
//
// assignees is passed as the full {CI, EE, QI} set — BasePage.selectAssignees
// only fills whichever picker the form actually shows for this creator.
//
// Needs PDS08_users + PDS09_wam (P1CI/P1EE/P1QI created and mapped @ PDSWA1).
// Run:
//   npx cross-env DRS_ENV=dev PULSE_ENV=test playwright test --project=pulse-drs-smoke -g "PDS18" --workers=1
// ===========================================================================
const { test, expect, devices } = require('@playwright/test');
const NCCreatePage = require('../pages/NCCreatePage');
const { ENV, assignees, loginFreshRoleSession } = require('./pds-flow-users');
const { currentProject } = require('./pds-mvg-state');

// NC Quantity/UOM rule (per app owner): both required UNLESS the selected
// Unit is "Not Applicable (NA)", in which case NC Quantity is not required.
const NC_DATA = {
  get workLocation() { return currentProject(ENV).workLocation; },
  workArea: 'PDSWA1',
  vendorName: 'CR-MVG Civil Vendor 1',
  package: 'Civil',
  activity: 'PC05.1 Activity',
  subActivity: 'PC05.1.1 Sub Activity',
  workSectionCount: 2,
  ncQuantity: 2,
  unit: 'Per Unit',
  ncDescription: 'Automated NC creation check (Pulse+DRS_Smoke)',
  defectType: '__first__',
  category: 'Critical',
  targetDateClosureDays: 14,
};

const VIEWS = [
  { key: 'desktop', device: {} },
  { key: 'mobile', device: (({ defaultBrowserType, ...d }) => d)(devices['Pixel 7']) },
];

test.describe('Pulse+DRS_Smoke Stage 18 - NC creation check (EE and QI, PDSWA1)', () => {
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
          await ncCreate.fillForm({ ...NC_DATA, assignees: assignees(['CI', 'EE', 'QI']) });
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
