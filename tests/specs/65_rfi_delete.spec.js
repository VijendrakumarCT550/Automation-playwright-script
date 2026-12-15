// ===========================================================================
// 77 — RFI DELETION: GONE FROM EVERY LIST, WORK SECTION RELEASED (R2 / R3).
// docs/request-deletion-test-scenarios.md (app owner, 2026-11-05). Deletes ONLY
// the RFIs this run raises (app owner: never older records).
//   1. the .env CI raises three RFIs on A-06c / BL07, picking the .env EE / QI:
//      A (left with the EE), C (EE approves: with the QI), D (EE + QI approve);
//   2. R2, desktop row: the Admin deletes A from its Actions cell; A was in the
//      EE's Pending with me and is then in none of the CI / EE / QI lists;
//   3. R3: the CI raises B on A's Work Section (same checkpoint): it submits,
//      so the delete released it;
//   4. R2, desktop multi-select: the Admin ticks B and C ("1 of 50", "2 of 50
//      selected") and deletes both; they leave every CI / EE / QI list;
//   5. R2, mobile card: the Admin deletes D (approved) from its card; it leaves
//      the CI / EE / QI Approved lists.
// Admin lists hold thousands of rows (newest first), so the Admin side checks the
// top of the list; the CI / EE / QI lists are read in full.
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/65_rfi_delete.spec.js --project=chromium --workers=1
// ===========================================================================
const { test, expect } = require('@playwright/test');
const { createData, envAssignees, createRfiWithAssignees, readRecordCode } = require('../utils/create-data');
const { openFromList } = require('../utils/multi-role-flow');
const RFIReviewPage = require('../pages/RFIReviewPage');
const {
  openSessions, whereListed, topCodes, deleteFromRow, deleteSelected, deleteFromCard, cleanupOwn,
} = require('../utils/request-delete');

const DATA = createData() || {};
test.skip(!DATA.rfi, 'needs rfi for this PULSE_ENV in tests/fixtures/pulse-create-data.json');

const WORK_AREA = 'BL07'; // app owner, 2026-11-05
const PENDING = ['pending-with-me', 'pending-with-others'];
const FLOW_ROLES = ['CI', 'EE', 'QI'];

test.describe.serial('RFI deletion (Admin)', () => {
  let sessions;
  let pages;
  const rfi = {}; // A, B, C, D -> { code, workSection }

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(20 * 60 * 1000);
    sessions = await openSessions(browser, { admin: 'admin', adminMobile: 'adminMobile', CI: 'CI', EE: 'EE', QI: 'QI' });
    pages = sessions.pages;
  });

  const deleted = new Set();

  // Cleanup even when a step failed: the Admin deletes this run's RFIs that a test
  // did not delete, plus earlier runs' leftovers (request-delete-leftovers.json).
  test.afterAll(async () => {
    test.setTimeout(15 * 60 * 1000);
    console.log(`  RFIs of this run: ${JSON.stringify(rfi)}`);
    if (pages) await cleanupOwn(pages.admin, { rfi: Object.values(rfi).map((r) => r.code).filter((c) => !deleted.has(c)) });
    if (sessions) await sessions.closeAll();
  });

  const raise = async (key, workSection) => {
    const made = await createRfiWithAssignees(pages.CI, {
      form: { ...DATA.rfi.form, workArea: WORK_AREA, ...(workSection ? { workSection } : {}) },
      assignees: envAssignees(['EE', 'QI']),
    }, { role: 'Contractor Incharge' });
    rfi[key] = { code: await readRecordCode(pages.CI, 'rfi', made.id, made.code), workSection: made.workSection.split('\n')[0].trim() };
    console.log(`  ${key}: ${rfi[key].code} on Work Section ${rfi[key].workSection}`);
  };

  const approve = async (role, key) => {
    await openFromList(pages[role], 'rfi', rfi[key].code);
    const review = new RFIReviewPage(pages[role]);
    await review.expandAllChecklist();
    await review.approve();
  };

  // Every CI / EE / QI list in `tiles` that lists any of `codes`.
  const flowListing = async (tiles, codes) => {
    const found = {};
    for (const role of FLOW_ROLES) found[role] = await whereListed(pages[role], 'rfi', tiles, codes);
    console.log(`  listed: ${JSON.stringify(found)}`);
    return found;
  };
  const expectGone = (found, codes) => {
    for (const [role, byTile] of Object.entries(found)) {
      for (const [tile, hits] of Object.entries(byTile)) {
        expect(hits, `${role} ${tile} should no longer list ${codes.join(', ')}`).toEqual([]);
      }
    }
  };

  test('setup: the CI raises A, C, D on BL07; C is taken to the QI, D approved', async () => {
    test.setTimeout(30 * 60 * 1000);
    await raise('A');
    await raise('C');
    await raise('D');
    await approve('EE', 'C');
    await approve('EE', 'D');
    await approve('QI', 'D');
  });

  test('R2 desktop row: Admin deletes A (with the EE); it leaves every CI / EE / QI list', async () => {
    test.setTimeout(20 * 60 * 1000);
    const { code } = rfi.A;
    const before = await flowListing(PENDING, [code]);
    expect(before.EE['pending-with-me'], `${code} should be with the EE before the delete`).toEqual([code]);
    expect(await topCodes(pages.admin, 'rfi', 'pending-with-others'), 'Admin Pending with others lists A').toContain(code);

    await deleteFromRow(pages.admin, 'rfi', 'pending-with-others', code);
    deleted.add(code);

    expect(await topCodes(pages.admin, 'rfi', 'pending-with-others'), 'Admin Pending with others no longer lists A').not.toContain(code);
    expectGone(await flowListing(PENDING, [code]), [code]);
  });

  test("R3: A's Work Section is free again - the CI raises B on it", async () => {
    test.setTimeout(15 * 60 * 1000);
    await raise('B', rfi.A.workSection);
    expect(rfi.B.workSection, 'B is on the Work Section A held').toBe(rfi.A.workSection);
  });

  test('R2 desktop multi-select: Admin deletes B (with the EE) and C (with the QI) together', async () => {
    test.setTimeout(20 * 60 * 1000);
    const codes = [rfi.B.code, rfi.C.code];
    const before = await flowListing(PENDING, codes);
    expect(before.EE['pending-with-me'], 'B is with the EE').toContain(rfi.B.code);
    expect(before.QI['pending-with-me'], 'C is with the QI').toContain(rfi.C.code);

    await deleteSelected(pages.admin, 'rfi', 'pending-with-others', codes);
    codes.forEach((c) => deleted.add(c));

    const top = await topCodes(pages.admin, 'rfi', 'pending-with-others');
    for (const c of codes) expect(top, `Admin Pending with others no longer lists ${c}`).not.toContain(c);
    expectGone(await flowListing(PENDING, codes), codes);
  });

  test('R2 mobile card: Admin deletes D (approved); it leaves every CI / EE / QI Approved list', async () => {
    test.setTimeout(20 * 60 * 1000);
    const { code } = rfi.D;
    const before = await flowListing(['approved'], [code]);
    for (const role of FLOW_ROLES) expect(before[role].approved, `${role} Approved lists D before the delete`).toEqual([code]);

    await deleteFromCard(pages.adminMobile, 'rfi', 'approved', code);
    deleted.add(code);

    expect(await topCodes(pages.admin, 'rfi', 'approved'), 'Admin Approved no longer lists D').not.toContain(code);
    expectGone(await flowListing(['approved'], [code]), [code]);
  });
});
