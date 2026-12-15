// ===========================================================================
// Pulse-Smoke, Stage 19 — REQUEST DELETION (single-record only), on Pulse-
// Smoke's fixed roster. Queue item 4 (app owner, 2026-12-10, verbatim):
// "...note here we will not delete in bulk only for a particular detail we
// will delete request (NC and RFI) and check scenarios of work section
// release, if NC deleted RFI is linked NC is moving, RFI is allowed to submit
// if independent NC is deleted for the same details etc."
//
// Scope, deliberately narrower than the full R1-R6/N1-N3/L1-L2 matrix in
// docs/request-deletion-test-scenarios.md (single-record delete ONLY, never
// multi-select — the app owner's own words above):
//   1. R3 — deleting an RFI releases the Work Section it held; the CI raises
//      a new RFI on that same Work Section right after.
//   2. N3 — an independent (non-linked) NC on the RFI's own (activity,
//      checkpoint, Work Section) blocks an RFI there; deleting that NC lets
//      the CI raise one on the same Work Section.
//   3. L2 — the QI rejects an RFI with one linked NC (blocking resubmit, per
//      the gate in PS16/specs 26-28); deleting that linked NC lets the CI
//      resubmit successfully. (L1 — deleting the RFI does NOT delete its
//      linked NC — is not separately asserted here: not named in the app
//      owner's queue item, and the delete mechanics it would exercise are
//      already covered by scenario 1's delete-and-verify-gone check.)
//
// REUSE, NOT EDIT: tests/utils/request-delete.js's openList/whereListed/
// topCodes/deleteFromRow/freeSections/trySection/findNcsByDescription/
// cleanupOwn and tests/utils/linked-nc-flow.js's createLinkedNcFlow are all
// generic (page-driven, not tied to .env accounts) and reused directly, same
// as PS16. Admin login uses helpers.js's adminFreshLogin() (see PS18's
// header — the Pulse-Smoke fixed-roster 'ADM' account has never logged into
// the Pulse app and a live attempt failed consistently).
//
// Ground: S05b / BL03 — a fresh Work Area for the RFI family (BL01: PS07/
// PS09/PS18; BL02: PS16's linked-NC scenarios), so this stage's deletes and
// resubmits never collide with those specs' Work Sections.
//
// Run: npx cross-env BASE_URL=... playwright test tests/Pulse-Smoke/PS19_request_deletion.spec.js --project=pulse-smoke --workers=1
// ===========================================================================
const { test, expect } = require('@playwright/test');
const { adminFreshLogin, loginFreshUserSession } = require('../utils/helpers');
const { pulseSmokeUser, pulseSmokeAssignees: envAssignees } = require('../utils/pulse-smoke-users');
const { openFromList } = require('../utils/multi-role-flow');
const { listCodes } = require('../utils/multi-role-dashboard');
const { createLinkedNcFlow, linkedNcData } = require('../utils/linked-nc-flow');
const MyTasksPage = require('../pages/MyTasksPage');
const RFICreatePage = require('../pages/RFICreatePage');
const RFIChecklistPage = require('../pages/RFIChecklistPage');
const RFIReviewPage = require('../pages/RFIReviewPage');
const NCCreatePage = require('../pages/NCCreatePage');
const {
  whereListed, topCodes, deleteFromRow, freeSections, trySection, findNcsByDescription, cleanupOwn,
} = require('../utils/request-delete');

const GEO = { permissions: ['geolocation', 'camera'], geolocation: { latitude: 23.0225, longitude: 72.5714 } };
const WORK_AREA = 'BL03';
const RFI_DATA = {
  workLocation: 'S05b',
  workArea: WORK_AREA,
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
const CHECKPOINT = { name: RFI_DATA.inspectionCheckpoint, checklist: RFI_DATA.inspectionChecklist };
const FLOW_ROLES = ['CI', 'EE', 'QI'];
const PENDING = ['pending-with-me', 'pending-with-others'];

function loginFreshRoleSession(browser, role, contextOptions = {}) {
  const { email, password } = pulseSmokeUser(role);
  return loginFreshUserSession(browser, email, password, { ...GEO, ...contextOptions });
}

async function pulseSmokeSessions(browser) {
  const [admin, ci, ee, qi] = await Promise.all([
    adminFreshLogin(browser),
    loginFreshRoleSession(browser, 'CI'),
    loginFreshRoleSession(browser, 'EE'),
    loginFreshRoleSession(browser, 'QI'),
  ]);
  const open = { admin, CI: ci, EE: ee, QI: qi };
  return {
    pages: Object.fromEntries(Object.entries(open).map(([k, s]) => [k, s.page])),
    closeAll: async () => { for (const s of Object.values(open)) await s.context.close().catch(() => {}); },
  };
}

// CI creates an RFI on RFI_DATA's ground, optionally pinned to `workSection`.
// Returns { code, workSection } (the firstLine of whatever Work Section the
// form actually used — fillForm's own return value, same as request-delete.js's
// setOnlyWorkSection/resubmitRfi read it).
async function createRfi(page, assignees, workSection) {
  await page.goto(`${process.env.BASE_URL}/my-tasks`);
  const myTasks = new MyTasksPage(page);
  await myTasks.waitForLoad();
  await myTasks.clickCreateRFI();

  const rfiCreate = new RFICreatePage(page);
  const chosen = await rfiCreate.fillForm({ ...RFI_DATA, assignees, ...(workSection ? { workSection } : {}) });
  await rfiCreate.clickProceed();

  const checklist = new RFIChecklistPage(page);
  const filled = await checklist.fillAllObservations('OK - PS19 request deletion');
  expect(filled, 'the checklist should render at least one observation row').toBeGreaterThan(0);
  await checklist.submitRFI();

  const match = page.url().match(/rfi\/([a-f0-9-]+)\/view/i);
  expect(match, `Could not read an RFI id from the post-submit URL: ${page.url()}`).toBeTruthy();
  const code = await checklist.getVisibleCode().catch(() => null);
  expect(code, 'RFI code should be visible right after submit').toBeTruthy();
  return { code, workSection: (chosen || '').split('\n')[0].trim() };
}

test.describe('Pulse-Smoke Stage 19 - request deletion (single-record, S05b/BL03)', () => {
  test.describe.configure({ mode: 'serial' });

  let sessions;
  let pages;
  let flow; // CI/QI -> linked-nc-flow bound to that role's page
  const rfi = {}; // A, B, N, R -> { code, workSection }
  const nc = {}; // independent, linked -> code
  const deletedRfi = new Set();
  const deletedNc = new Set();

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(10 * 60 * 1000);
    sessions = await pulseSmokeSessions(browser);
    pages = sessions.pages;
    flow = Object.fromEntries(['CI', 'QI'].map((r) => [r, createLinkedNcFlow({ page: pages[r] })]));
  });

  test.afterAll(async () => {
    test.setTimeout(15 * 60 * 1000);
    console.log(`  records of this run: ${JSON.stringify({ rfi, nc })}`);
    if (pages) {
      await cleanupOwn(pages.admin, {
        rfi: Object.values(rfi).map((r) => r.code).filter((c) => c && !deletedRfi.has(c)),
        nc: Object.values(nc).filter((c) => c && !deletedNc.has(c)),
      }).catch((e) => console.log(`  cleanup warning: ${e.message}`));
    }
    if (sessions) await sessions.closeAll();
  });

  test('setup: CI raises A, EE approves it part-way (left with EE)', async () => {
    test.setTimeout(15 * 60 * 1000);
    rfi.A = await createRfi(pages.CI, envAssignees(['EE', 'QI']));
    console.log(`  A: ${rfi.A.code} on Work Section ${rfi.A.workSection}`);
  });

  test('R3: Admin deletes A; it leaves every CI/EE/QI list, then the CI raises B on the SAME Work Section', async () => {
    test.setTimeout(15 * 60 * 1000);
    const { code } = rfi.A;
    const before = await Promise.all(FLOW_ROLES.map((r) => whereListed(pages[r], 'rfi', PENDING, [code])));
    expect(before[1]['pending-with-me'], `${code} should be with the EE before the delete`).toEqual([code]);
    expect(await topCodes(pages.admin, 'rfi', 'pending-with-others'), 'Admin Pending with others lists A').toContain(code);

    await deleteFromRow(pages.admin, 'rfi', 'pending-with-others', code);
    deletedRfi.add(code);

    expect(await topCodes(pages.admin, 'rfi', 'pending-with-others'), 'Admin Pending with others no longer lists A').not.toContain(code);
    for (const role of FLOW_ROLES) {
      const found = await whereListed(pages[role], 'rfi', PENDING, [code]);
      for (const [tile, hits] of Object.entries(found)) expect(hits, `${role} ${tile} should no longer list ${code}`).toEqual([]);
    }

    rfi.B = await createRfi(pages.CI, envAssignees(['EE', 'QI']), rfi.A.workSection);
    console.log(`  B: ${rfi.B.code} on ${rfi.B.workSection}`);
    expect(rfi.B.workSection, "B should land on A's released Work Section").toBe(rfi.A.workSection);
  });

  test('N3: an independent NC blocks the RFI on its Work Section; deleting it unblocks the CI', async () => {
    test.setTimeout(20 * 60 * 1000);
    const rfiBaseData = { ...RFI_DATA, assignees: envAssignees(['EE', 'QI']) };
    const [freeWs] = await freeSections(pages.CI, rfiBaseData, CHECKPOINT, 1, [rfi.A.workSection, rfi.B.workSection]);
    console.log(`  free Work Section for N3: ${freeWs}`);

    const form = new NCCreatePage(pages.QI);
    await form.goto();
    await form.clickCreateNC();
    await form.fillForm({
      workLocation: RFI_DATA.workLocation,
      package: RFI_DATA.package,
      workArea: WORK_AREA,
      activity: RFI_DATA.activity,
      subActivity: RFI_DATA.subActivity,
      workSectionCount: 1,
      preferredWorkSections: [freeWs],
      ncQuantity: 1,
      unit: 'EA',
      defectType: '__first__',
      category: 'Critical',
      targetDateClosureDays: 14,
      assignees: envAssignees(['CI', 'EE']),
      ncDescription: 'PS19 N3 - independent NC blocking an RFI',
    });
    await form.submitNC();
    nc.independent = await form.getVisibleCode().catch(() => null);
    expect(nc.independent, 'NC code should be visible right after submit').toBeTruthy();
    console.log(`  N3 NC: ${nc.independent} on ${freeWs}`);

    const before = await trySection(pages.CI, rfiBaseData, CHECKPOINT, freeWs);
    expect(before.allowed, `${nc.independent} on ${freeWs} should block the RFI (rule R2a)`).toBe(false);

    await deleteFromRow(pages.admin, 'nc', 'pending-with-others', nc.independent);
    deletedNc.add(nc.independent);
    expect(await topCodes(pages.admin, 'nc', 'pending-with-others'), 'Admin NC list no longer lists it').not.toContain(nc.independent);

    rfi.N = await createRfi(pages.CI, envAssignees(['EE', 'QI']), freeWs);
    console.log(`  N: ${rfi.N.code} on ${rfi.N.workSection} (was blocked by ${nc.independent})`);
    expect(rfi.N.workSection, 'the RFI should land on the Work Section the deleted NC held').toBe(freeWs);
  });

  test('L2: deleting the RFI\'s linked NC lets the CI resubmit it', async () => {
    test.setTimeout(20 * 60 * 1000);
    rfi.R = await createRfi(pages.CI, envAssignees(['EE', 'QI']));
    console.log(`  R: ${rfi.R.code} on ${rfi.R.workSection}`);

    await openFromList(pages.EE, 'rfi', rfi.R.code);
    const review = new RFIReviewPage(pages.EE);
    await review.expandAllChecklist().catch(() => {});
    await review.approve();

    const before = await listCodes(pages.CI, 'nc', 'pending-with-me');
    const panel = linkedNcData('PS19 L2');
    await flow.QI.openRfiRow(rfi.R.code);
    await flow.QI.rejectWithLinkedNcs(rfi.R.code, [{ index: 0, remark: 'Not Ok - PS19 L2', nc: panel }]);

    const found = await findNcsByDescription(pages.CI, [panel.description], { area: WORK_AREA, skip: before });
    nc.linked = found[panel.description];
    expect(nc.linked, `the linked NC of ${rfi.R.code} (description "${panel.description}")`).toBeTruthy();
    console.log(`  linked NC: ${nc.linked}`);

    await deleteFromRow(pages.admin, 'nc', 'pending-with-others', nc.linked);
    deletedNc.add(nc.linked);
    const gone = await whereListed(pages.CI, 'nc', ['pending-with-me', 'pending-with-others'], [nc.linked]);
    for (const [tile, hits] of Object.entries(gone)) expect(hits, `CI NC ${tile} no longer lists ${nc.linked}`).toEqual([]);

    const attempt = await flow.CI.attemptRfiResubmit(rfi.R.code, 'Resubmit after the linked NC was deleted (PS19 L2)');
    console.log(`  L2 resubmit: ${JSON.stringify(attempt)}`);
    expect(attempt.submitted, `${nc.linked} (R's only linked NC) is deleted, so the CI should resubmit ${rfi.R.code}; app said ${JSON.stringify(attempt.toastText)}`).toBe(true);
  });
});
