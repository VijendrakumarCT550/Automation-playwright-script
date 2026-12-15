// ===========================================================================
// Pulse-Smoke, Stage 18 — BULK DOWNLOAD of Approved RFIs/NCs, on Pulse-Smoke's
// fixed roster. Queue item 3 (app owner, 2026-12-10), ported from
// tests/specs/72_bulk_download_rfi_nc.spec.js.
//
// This stage creates and approves its OWN 2 RFIs (S05b/BL01, the existing
// flow ground PS07/PS09 already use) and 2 NCs (A-06c/BL06, a fresh Work Area
// — PS11-13 used BL02, PS14 BL03, PS15 BL04, PS17 BL05), then:
//   - Admin bulk-downloads the 2 RFIs as "Merged PDF", then as "Individual
//     PDFs (zip)" (RFI's own 2-format menu);
//   - Admin bulk-downloads the 2 NCs (NC has NO format menu — one
//     consolidated PDF every time, confirmed expected per
//     tests/utils/bulk-download.js's header);
//   - a non-admin (CI) sees the download control but no Delete control.
//
// REUSE, NOT EDIT: tests/utils/request-delete.js's openList/selectableRow and
// tests/utils/bulk-download.js's tickRows/downloadSelected/readSelectedCount
// are generic and reused directly. Admin login uses helpers.js's
// adminFreshLogin() (the SAME shared .env Admin PS03/request-delete.js's own
// adminSession() already use) — NOT the Pulse-Smoke fixed-roster 'ADM' role:
// that account exists in DRS User Management (PS01) but has never actually
// logged into the Pulse app (placeLevel 'none', never exercised by PS03),
// and a live attempt here confirmed it cannot ("Login failed - still on
// login page", consistently, not a one-off timing flake) — so Admin-driven
// actions in this suite stay on the proven .env Admin, same as PS03/PS05/PS06.
//
// Run: npx cross-env BASE_URL=... playwright test tests/Pulse-Smoke/PS18_bulk_download.spec.js --project=chromium
// ===========================================================================
const { test, expect } = require('@playwright/test');
const path = require('path');
const { adminFreshLogin, loginFreshUserSession } = require('../utils/helpers');
const { pulseSmokeUser, pulseSmokeAssignees: envAssignees } = require('../utils/pulse-smoke-users');
const { openFromPendingWithMe: openRfi } = require('../utils/rfi-nav');
const { openFromPendingWithMe: openNc } = require('../utils/nc-nav');
const { openList } = require('../utils/request-delete');
const { tickRows, downloadSelected, readSelectedCount } = require('../utils/bulk-download');
const MyTasksPage = require('../pages/MyTasksPage');
const RFICreatePage = require('../pages/RFICreatePage');
const RFIChecklistPage = require('../pages/RFIChecklistPage');
const RFIReviewPage = require('../pages/RFIReviewPage');
const NCCreatePage = require('../pages/NCCreatePage');
const NCResponsePage = require('../pages/NCResponsePage');
const NCReviewPage = require('../pages/NCReviewPage');

const OUT = path.resolve(__dirname, '..', '..', 'inspect-output', 'pulse-smoke-bulk-download-18');
const GEO = { permissions: ['geolocation', 'camera'], geolocation: { latitude: 23.0225, longitude: 72.5714 } };

function loginFreshRoleSession(browser, role, contextOptions = {}) {
  const { email, password } = pulseSmokeUser(role);
  return loginFreshUserSession(browser, email, password, { ...GEO, ...contextOptions });
}

const RFI_DATA = {
  workLocation: 'S05b',
  workArea: 'BL01',
  package: 'Civil',
  subPackage: 'Piling (MMS, Inverter, LT Cable Hangers)',
  activity: 'Piling - MMS',
  subActivity: 'Piling - MMS',
  rfiQuantity: null,
  unit: null,
  subContractor: null,
  inspectionCheckpoint: 'Pre Pour Inspection - Pile',
  inspectionChecklist: 'Micro Pile Checklist',
};

const NC_WORK_AREA = 'BL06';
const NC_FORM = {
  workLocation: 'A-06c',
  package: 'Civil',
  workArea: NC_WORK_AREA,
  vendorName: 'CHOUHAN',
  activity: 'Piling - Robotic Docking System',
  subActivity: 'Piling - Robotic Docking System',
  workSectionCount: 1,
  ncQuantity: 3,
  unit: 'EA',
  defectType: '__first__',
  category: 'Critical',
  targetDateClosureDays: 14,
};

async function createAndApproveRfi(browser, tag) {
  let rfiCode;
  {
    const { context, page } = await loginFreshRoleSession(browser, 'CI');
    try {
      await page.goto(`${process.env.BASE_URL}/my-tasks`);
      const myTasks = new MyTasksPage(page);
      await myTasks.waitForLoad();
      await myTasks.clickCreateRFI();

      const rfiCreate = new RFICreatePage(page);
      await rfiCreate.fillForm({ ...RFI_DATA, assignees: envAssignees(['EE', 'QI']) });
      await rfiCreate.clickProceed();

      const checklist = new RFIChecklistPage(page);
      const filled = await checklist.fillAllObservations(`OK - PS18 bulk download setup (${tag})`);
      expect(filled, 'the checklist should render at least one observation row').toBeGreaterThan(0);
      await checklist.submitRFI();

      const match = page.url().match(/rfi\/([a-f0-9-]+)\/view/i);
      expect(match, `Could not read an RFI id from the post-submit URL: ${page.url()}`).toBeTruthy();
      rfiCode = await checklist.getVisibleCode().catch(() => null);
      expect(rfiCode, 'RFI code should be visible right after submit').toBeTruthy();
      console.log(`  CI created ${rfiCode} (${tag})`);
    } finally {
      await context.close();
    }
  }
  {
    const { context, page } = await loginFreshRoleSession(browser, 'EE');
    try {
      await openRfi(page, rfiCode, `EE approve (PS18 bulk download setup, ${tag})`);
      await new RFIReviewPage(page).approve();
    } finally {
      await context.close();
    }
  }
  {
    const { context, page } = await loginFreshRoleSession(browser, 'QI');
    try {
      await openRfi(page, rfiCode, `QI approve (PS18 bulk download setup, ${tag})`);
      await new RFIReviewPage(page).approve();
    } finally {
      await context.close();
    }
  }
  console.log(`  RFI approved: ${rfiCode} (${tag})`);
  return rfiCode;
}

async function createAndApproveNc(browser, tag) {
  let ncCode;
  {
    const { context, page } = await loginFreshRoleSession(browser, 'QI');
    try {
      const form = new NCCreatePage(page);
      await form.goto();
      await form.clickCreateNC();
      await form.fillForm({ ...NC_FORM, assignees: envAssignees(['CI', 'EE']), ncDescription: `PS18 bulk download setup (${tag})` });
      await form.submitNC();
      ncCode = await form.getVisibleCode().catch(() => null);
      expect(ncCode, 'NC code should be visible right after submit').toBeTruthy();
      console.log(`  QI created ${ncCode} (${tag})`);
    } finally {
      await context.close();
    }
  }
  {
    const { context, page } = await loginFreshRoleSession(browser, 'CI');
    try {
      await openNc(page, ncCode);
      const response = new NCResponsePage(page);
      await response.fillResponse({
        rootCause: `PS18 root cause - bulk download setup (${tag})`,
        correctiveActions: `PS18 corrective action - bulk download setup (${tag})`,
      });
      await response.submitResponse();
    } finally {
      await context.close();
    }
  }
  {
    const { context, page } = await loginFreshRoleSession(browser, 'EE');
    try {
      await openNc(page, ncCode);
      await new NCReviewPage(page).approve();
    } finally {
      await context.close();
    }
  }
  // The creating QI ALSO has to approve, after EE, to actually CLOSE the NC
  // (same pattern spec 61/72 already established).
  {
    const { context, page } = await loginFreshRoleSession(browser, 'QI');
    try {
      await openNc(page, ncCode);
      await new NCReviewPage(page).approve();
    } finally {
      await context.close();
    }
  }
  console.log(`  NC approved (EE, then the creating QI): ${ncCode} (${tag})`);
  return ncCode;
}

test.describe('Pulse-Smoke Stage 18 - bulk download of Approved RFIs/NCs', () => {
  test.describe.configure({ mode: 'serial' });

  const rfiCodes = [];
  const ncCodes = [];

  test('setup: create and approve 2 RFIs and 2 NCs', async ({ browser }) => {
    test.setTimeout(30 * 60 * 1000);
    for (let i = 0; i < 2; i += 1) {
      rfiCodes.push(await createAndApproveRfi(browser, `rfi-${i + 1}/2`));
    }
    for (let i = 0; i < 2; i += 1) {
      ncCodes.push(await createAndApproveNc(browser, `nc-${i + 1}/2`));
    }
    expect(rfiCodes, 'two RFIs should have been approved').toHaveLength(2);
    expect(ncCodes, 'two NCs should have been approved').toHaveLength(2);
  });

  test('Admin: bulk-download the 2 RFIs as Merged PDF, then as Individual PDFs (zip)', async ({ browser }) => {
    test.setTimeout(10 * 60 * 1000);
    test.skip(!rfiCodes.length, 'no RFIs from the setup step');
    const admin = await adminFreshLogin(browser);
    try {
      await openList(admin.page, 'rfi', 'approved');
      await tickRows(admin.page, 'rfi', rfiCodes);
      expect(await readSelectedCount(admin.page)).toBe(2);

      const merged = await downloadSelected(admin.page, 'Merged PDF', OUT, 'admin-rfi-merged');
      console.log(`  RFI Merged PDF: "${merged.name}" (${merged.bytes} bytes)`);
      expect(merged.name, 'a merged RFI download should be a .pdf').toMatch(/\.pdf$/i);
      expect(merged.bytes, 'the merged RFI PDF should be a real file').toBeGreaterThan(1000);

      await openList(admin.page, 'rfi', 'approved');
      await tickRows(admin.page, 'rfi', rfiCodes);
      const zipped = await downloadSelected(admin.page, 'Individual PDFs (zip)', OUT, 'admin-rfi-zip');
      console.log(`  RFI Individual PDFs (zip): "${zipped.name}" (${zipped.bytes} bytes)`);
      expect(zipped.name, 'the individual-PDFs download should be a .zip').toMatch(/\.zip$/i);
      expect(zipped.bytes, 'the RFI zip should be a real file').toBeGreaterThan(1000);
    } finally {
      await admin.context.close().catch(() => {});
    }
  });

  // NC's download control has NO format menu (tests/utils/bulk-download.js's
  // header, confirmed expected not a gap) — clicking it downloads one
  // consolidated PDF directly every time.
  test('Admin: bulk-download the 2 NCs (single download, no format choice)', async ({ browser }) => {
    test.setTimeout(10 * 60 * 1000);
    test.skip(!ncCodes.length, 'no NCs from the setup step');
    const admin = await adminFreshLogin(browser);
    try {
      await openList(admin.page, 'nc', 'approved');
      await tickRows(admin.page, 'nc', ncCodes);
      expect(await readSelectedCount(admin.page)).toBe(2);

      const downloaded = await downloadSelected(admin.page, 'Merged PDF', OUT, 'admin-nc-download');
      console.log(`  NC download: "${downloaded.name}" (${downloaded.bytes} bytes); menuShown=${downloaded.menuShown}`);
      expect(downloaded.menuShown, 'NC should not show a format menu (known difference from RFI)').toBe(false);
      expect(downloaded.name, 'the NC bulk download should be a .pdf').toMatch(/\.pdf$/i);
      expect(downloaded.bytes, 'the NC PDF should be a real file').toBeGreaterThan(1000);
    } finally {
      await admin.context.close().catch(() => {});
    }
  });

  test('CI (non-admin): download is offered, delete is not', async ({ browser }) => {
    test.setTimeout(10 * 60 * 1000);
    test.skip(!rfiCodes.length, 'no RFIs from the setup step');
    const { context, page: ciPage } = await loginFreshRoleSession(browser, 'CI');
    try {
      await openList(ciPage, 'rfi', 'approved');
      await tickRows(ciPage, 'rfi', [rfiCodes[0]]);
      expect(await readSelectedCount(ciPage)).toBe(1);

      const downloaded = await downloadSelected(ciPage, 'Merged PDF', OUT, 'ci-rfi-merged');
      console.log(`  CI download: "${downloaded.name}" (${downloaded.bytes} bytes)`);
      expect(downloaded.bytes, 'a non-admin should still get a real downloaded file').toBeGreaterThan(1000);

      const deleteAffordance = ciPage.getByRole('button', { name: /^delete$/i })
        .or(ciPage.locator('button:has(svg.lucide-trash-2)'));
      expect(await deleteAffordance.count(), 'a non-admin should see no Delete control at all').toBe(0);
    } finally {
      await context.close().catch(() => {});
    }
  });
});
