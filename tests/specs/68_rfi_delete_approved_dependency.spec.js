// ===========================================================================
// 80 — DELETING AN APPROVED / MULTI-VERSION RFI (R5 / R6).
// docs/request-deletion-test-scenarios.md (app owner, 2026-11-05):
//   R5 - deleting an approved RFI does not bypass the checkpoint dependency: the
//        dependent next checkpoint can no longer be raised on its Work Section;
//   R6 - none of a deleted RFI's versions counts in the duplicate or dependency
//        validations: the same details can be raised again.
// Deletes ONLY the RFIs this run raises. On A-06c / BL07, Piling - MMS, chain
// "Pre Pour Inspection - Pile" -> "Pre Pour Inspection - Pile Cap"
// (rfi-dependency-data.js), the .env CI / EE / QI:
//   1. A - one version, approved by the EE and the QI;
//      M - three versions: the EE rejects v1 on Page 1, the QI rejects v2 on
//          Page 1, v3 is approved by both (same details every time);
//      B - one version, approved: the control;
//   2. the Admin deletes A (row) and M (mobile card) from the Approved list;
//   3. R5 / R6: "Pile Cap" is refused on A's and on M's Work Section; on B's it
//      is raised (C) - so the refusals are the dependency, not the form;
//   4. R6: "Pile" is raised again on M's Work Section (the same details as M).
// A refused "Pile Cap" attempt may keep that (checkpoint, section) pair taken
// (rfi-dependency-flow.js), so each run can spend two such pairs on BL07.
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/68_rfi_delete_approved_dependency.spec.js --project=chromium --workers=1
// ===========================================================================
const { test, expect } = require('@playwright/test');
const { createData, envAssignees, createRfiWithAssignees, readRecordCode } = require('../utils/create-data');
const { openFromList } = require('../utils/multi-role-flow');
const { createAndSubmitCheckpoint } = require('../utils/rfi-dependency-flow');
const { CHECKPOINTS } = require('../utils/rfi-dependency-data');
const RFIReviewPage = require('../pages/RFIReviewPage');
const {
  openSessions, whereListed, topCodes, deleteFromRow, deleteFromCard, cleanupOwn, resubmitRfi, trySection, firstLine,
} = require('../utils/request-delete');

const DATA = createData() || {};
test.skip(!DATA.rfi, 'needs rfi for this PULSE_ENV in tests/fixtures/pulse-create-data.json');

const WORK_AREA = 'BL07'; // app owner, 2026-11-05
const [PILE, PILE_CAP] = CHECKPOINTS;
const FLOW_ROLES = ['CI', 'EE', 'QI'];

test.describe.serial('Deleting an approved / multi-version RFI (Admin)', () => {
  let sessions;
  let pages;
  const rfi = {}; // key -> { code, workSection, versions: [code] }
  const deleted = new Set();

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(20 * 60 * 1000);
    sessions = await openSessions(browser, { admin: 'admin', adminMobile: 'adminMobile', CI: 'CI', EE: 'EE', QI: 'QI' });
    pages = sessions.pages;
  });

  test.afterAll(async () => {
    test.setTimeout(15 * 60 * 1000);
    console.log(`  RFIs of this run: ${JSON.stringify(rfi)}`);
    if (pages) await cleanupOwn(pages.admin, { rfi: Object.values(rfi).map((r) => r.code).filter((c) => c && !deleted.has(c)) });
    if (sessions) await sessions.closeAll();
  });

  const baseData = { ...(DATA.rfi || {}).form, workArea: WORK_AREA };

  const raise = async (key, workSection = null) => {
    const made = await createRfiWithAssignees(pages.CI, {
      form: { ...baseData, ...(workSection ? { workSection } : {}) }, assignees: envAssignees(['EE', 'QI']),
    }, { role: 'Contractor Incharge' });
    const code = await readRecordCode(pages.CI, 'rfi', made.id, made.code);
    rfi[key] = { code, workSection: firstLine(made.workSection), versions: [code] };
    console.log(`  ${key}: ${code} on ${rfi[key].workSection}`);
  };

  const review = async (role, key, action) => {
    await openFromList(pages[role], 'rfi', rfi[key].code);
    const page = new RFIReviewPage(pages[role]);
    await page.expandAllChecklist();
    if (action === 'approve') await page.approve();
    else await page.rejectFromFirstPage(`Automated ${role} Page-1 reject - spec 80 ${key}`);
    console.log(`  ${key} ${rfi[key].code}: ${role} ${action}`);
  };

  const resubmitSame = async (key) => {
    const { id } = await resubmitRfi(pages.CI, rfi[key].code, { keepWorkSection: rfi[key].workSection });
    const code = await readRecordCode(pages.CI, 'rfi', id);
    rfi[key].code = code;
    rfi[key].versions.push(code);
    console.log(`  ${key}: resubmitted unchanged as ${code} (v${rfi[key].versions.length})`);
  };

  test('setup: A and B approved; M approved at its third version', async () => {
    test.setTimeout(60 * 60 * 1000);
    expect(DATA.rfi.form.inspectionCheckpoint, 'the rfi data is on the chain\'s first checkpoint').toBe(PILE.name);
    await raise('A');
    await raise('M');
    await raise('B');
    await review('EE', 'M', 'reject');
    await resubmitSame('M');
    for (const key of ['A', 'B', 'M']) await review('EE', key, 'approve');
    await review('QI', 'M', 'reject');
    await resubmitSame('M');
    await review('EE', 'M', 'approve');
    for (const key of ['A', 'B', 'M']) await review('QI', key, 'approve');
    const approved = await whereListed(pages.CI, 'rfi', ['approved'], [rfi.A.code, rfi.B.code, rfi.M.code]);
    expect(approved.approved, 'A, B and M (v3) are in the CI\'s Approved list').toHaveLength(3);
  });

  test('Admin deletes the approved A (desktop row) and M (mobile card)', async () => {
    test.setTimeout(20 * 60 * 1000);
    await deleteFromRow(pages.admin, 'rfi', 'approved', rfi.A.code);
    deleted.add(rfi.A.code);
    await deleteFromCard(pages.adminMobile, 'rfi', 'approved', rfi.M.code);
    deleted.add(rfi.M.code);
    const top = await topCodes(pages.admin, 'rfi', 'approved');
    for (const k of ['A', 'M']) expect(top, `Admin Approved no longer lists ${k}`).not.toContain(rfi[k].code);
    for (const role of FLOW_ROLES) {
      const found = await whereListed(pages[role], 'rfi', ['approved'], [...rfi.A.versions, ...rfi.M.versions]);
      expect(found.approved, `${role} Approved no longer lists A or any version of M`).toEqual([]);
    }
  });

  test('R5 / R6: "Pile Cap" is refused on the deleted RFIs\' sections, raised on B\'s', async () => {
    test.setTimeout(30 * 60 * 1000);
    const onA = await trySection(pages.CI, baseData, PILE_CAP, rfi.A.workSection);
    const onM = await trySection(pages.CI, baseData, PILE_CAP, rfi.M.workSection);
    // The control: B's approved "Pile" still opens "Pile Cap" on B's section.
    const made = await createAndSubmitCheckpoint(pages.CI, baseData, PILE_CAP, rfi.B.workSection);
    const code = await readRecordCode(pages.CI, 'rfi', made.rfiId);
    rfi.C = { code, workSection: firstLine(made.workSectionLabel), versions: [code] };
    console.log(`  C: ${code} ("Pile Cap" on B's ${rfi.C.workSection})`);
    expect(onA.allowed, `R5: A (approved "Pile" on ${rfi.A.workSection}) is deleted, so "Pile Cap" there must be refused`).toBe(false);
    expect(onM.allowed, `R6: M (approved at v3 on ${rfi.M.workSection}) is deleted, so "Pile Cap" there must be refused`).toBe(false);
  });

  test('R6: the same details as the deleted M are raised again on its Work Section', async () => {
    test.setTimeout(15 * 60 * 1000);
    await raise('M2', rfi.M.workSection);
    expect(rfi.M2.workSection, 'M2 is on the Work Section M held through its three versions').toBe(rfi.M.workSection);
  });
});
