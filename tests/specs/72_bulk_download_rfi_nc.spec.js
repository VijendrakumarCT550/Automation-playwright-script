const { test, expect } = require('@playwright/test');
const path = require('path');
const { createData, resolveUser, createRfiWithAssignees, createNcWithAssignees, readRecordCode } = require('../utils/create-data');
const { loginFreshUserSession } = require('../utils/helpers');
const { openFromPendingWithMe: openRfi } = require('../utils/rfi-nav');
const { openFromPendingWithMe: openNc } = require('../utils/nc-nav');
const { adminSession, openList } = require('../utils/request-delete');
const { tickRows, downloadSelected, readSelectedCount } = require('../utils/bulk-download');
const RFIReviewPage = require('../pages/RFIReviewPage');
const NCResponsePage = require('../pages/NCResponsePage');
const NCReviewPage = require('../pages/NCReviewPage');

// ===========================================================================
// 84 — BULK DOWNLOAD OF APPROVED RFIs / NCs (Merged PDF, Individual PDFs as
// zip), offered to every role; delete stays Admin/Super Admin only.
//
// New feature (app owner, 2026-11-24): a checkbox at the start of the
// Approved list (desktop grid; a "Select" affordance on the mobile card)
// selects up to 50 Approved records, then a download control offers
// "Merged PDF" (one consolidated PDF) or "Individual PDFs (zip)" (one PDF per
// record, zipped). Uses the same checkbox column the existing delete
// specs (76-82) already handle correctly (tests/utils/request-delete.js's
// selectableRow matches by visible text, not column index, so it needed no
// change for this).
//
// This spec creates and approves its OWN RFIs/NCs (2 each - "Merged PDF"
// only means something with more than one record), then: as Admin, downloads
// both formats for both kinds; as the (non-admin) CI, confirms download is
// offered but delete is not.
//
// Ground: tests/fixtures/pulse-create-data.json's rfi/nc blocks for this
// PULSE_ENV. Positive path only.
// Run: npx cross-env PULSE_ENV=dev playwright test tests/specs/72_bulk_download_rfi_nc.spec.js --project=chromium --workers=1
// ===========================================================================

const data = createData() || {};
const OUT = path.resolve(__dirname, '../../inspect-output/bulk-download-84');

test.describe.configure({ mode: 'serial' });

test.describe('Bulk download of Approved RFIs/NCs (84)', () => {
  test.skip(!data.rfi || !data.nc, 'no rfi/nc block for this PULSE_ENV in tests/fixtures/pulse-create-data.json');

  const ci = resolveUser(data.rfi.creator);
  const ee = resolveUser(data.rfi.assignees.EE);
  const qi = resolveUser(data.rfi.assignees.QI);
  const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;

  const sessions = {};
  const rfiCodes = [];
  const ncCodes = [];

  async function sessionFor(browser, role, user) {
    if (sessions[role]) await sessions[role].context.close().catch(() => {});
    sessions[role] = await loginFreshUserSession(browser, user.email, PASSWORD);
    return sessions[role].page;
  }

  test.afterAll(async () => {
    for (const s of Object.values(sessions)) await s.context.close().catch(() => {});
  });

  test('setup: create and approve 2 RFIs and 2 NCs', async ({ browser }) => {
    test.setTimeout(20 * 60 * 1000);

    for (let i = 0; i < 2; i += 1) {
      const ciPage = await sessionFor(browser, 'CI', ci);
      const res = await createRfiWithAssignees(ciPage, data.rfi, { role: 'Contractor Incharge' });
      const code = await readRecordCode(ciPage, 'rfi', res.id, res.code);
      rfiCodes.push(code);

      const eePage = await sessionFor(browser, 'EE', ee);
      await openRfi(eePage, code, 'EE approve (bulk download setup)');
      await new RFIReviewPage(eePage).approve();

      const qiPage = await sessionFor(browser, 'QI', qi);
      await openRfi(qiPage, code, 'QI approve (bulk download setup)');
      await new RFIReviewPage(qiPage).approve();
      console.log(`  RFI ${i + 1}/2 approved: ${code}`);
    }

    const entry = data.nc.creators[0];
    for (let i = 0; i < 2; i += 1) {
      const qiPage = await sessionFor(browser, 'QI', qi);
      const res = await createNcWithAssignees(qiPage, data.nc, entry, { role: 'Quality Inspector' });
      const code = await readRecordCode(qiPage, 'nc', res.id, res.code);
      ncCodes.push(code);

      const ciPage = await sessionFor(browser, 'CI', ci);
      await openNc(ciPage, code);
      const response = new NCResponsePage(ciPage);
      await response.fillResponse({
        rootCause: 'Automated root cause - bulk download setup (spec 84)',
        correctiveActions: 'Automated corrective actions - bulk download setup (spec 84)',
      });
      await response.submitResponse();

      const eePage = await sessionFor(browser, 'EE', ee);
      await openNc(eePage, code);
      await new NCReviewPage(eePage).approve();

      // The creating QI ALSO has to approve, after EE, to actually CLOSE the
      // NC (app owner, live 2026-11-24: spotted it still pending with QI -
      // same pattern spec 61 already established, "the creating QI closes
      // both NCs"). Missing this step is why the NC never reached "Approved"
      // in earlier attempts - not a list-propagation delay.
      const qiClosePage = await sessionFor(browser, 'QI', qi);
      await openNc(qiClosePage, code);
      await new NCReviewPage(qiClosePage).approve();
      console.log(`  NC ${i + 1}/2 approved (EE, then the creating QI): ${code}`);
    }

    expect(rfiCodes, 'two RFIs should have been approved').toHaveLength(2);
    expect(ncCodes, 'two NCs should have been approved').toHaveLength(2);
  });

  test('Admin: bulk-download the 2 RFIs as Merged PDF, then as Individual PDFs (zip)', async ({ browser }) => {
    test.setTimeout(10 * 60 * 1000);
    test.skip(!rfiCodes.length, 'no RFIs from the setup step');
    const admin = await adminSession(browser);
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

  // NC's download control has NO format menu (confirmed live 2026-11-24,
  // unlike RFI's Merged PDF / Individual PDFs choice, and confirmed EXPECTED
  // by the app owner - not a gap) - clicking it downloads one consolidated
  // PDF directly every time. This checks that single download, not two
  // formats; see bulk-download.js's header comment for the finding.
  test('Admin: bulk-download the 2 NCs (single download, no format choice)', async ({ browser }) => {
    test.setTimeout(10 * 60 * 1000);
    test.skip(!ncCodes.length, 'no NCs from the setup step');
    const admin = await adminSession(browser);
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
    const ciPage = await sessionFor(browser, 'CI', ci);
    await openList(ciPage, 'rfi', 'approved');
    await tickRows(ciPage, 'rfi', [rfiCodes[0]]);
    expect(await readSelectedCount(ciPage)).toBe(1);

    const downloaded = await downloadSelected(ciPage, 'Merged PDF', OUT, 'ci-rfi-merged');
    console.log(`  CI download: "${downloaded.name}" (${downloaded.bytes} bytes)`);
    expect(downloaded.bytes, 'a non-admin should still get a real downloaded file').toBeGreaterThan(1000);

    const deleteAffordance = ciPage.getByRole('button', { name: /^delete$/i })
      .or(ciPage.locator('button:has(svg.lucide-trash-2)'));
    expect(await deleteAffordance.count(), 'a non-admin should see no Delete control at all').toBe(0);
  });
});
