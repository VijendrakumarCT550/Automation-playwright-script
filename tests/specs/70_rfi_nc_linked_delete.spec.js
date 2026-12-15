// ===========================================================================
// 82 — DELETING A LINKED RFI OR A LINKED NC (L1 / L2).
// docs/request-deletion-test-scenarios.md (app owner, 2026-11-05):
//   L1 - deleting an RFI with a linked NC does not delete the NC: it stays
//        available on its own;
//   L2 - deleting the NC linked to an RFI lets the CI resubmit the RFI (no other
//        open NC linked to it). Spec 36 proves the CI is refused while the NC is
//        open; this spec does not repeat that.
// Deletes ONLY the records this run raises. On A-06c / BL07, the .env CI / EE / QI:
//   1. the CI raises R1 and R2; the EE approves both; the QI rejects each on the
//      checklist, raising one linked NC (NC1 on R1, NC2 on R2); the CI finds
//      each NC by the description the QI typed, reading the WHOLE NC list (run
//      1: linked-nc-flow's ncCodesInPendingWithMe reads only the rendered rows
//      and missed both);
//   2. L1: the Admin deletes R1; NC1 is still in the CI's NC Pending with me,
//      opens for the CI, and is on the Admin's NC list;
//   3. L2: the Admin deletes NC2; the CI resubmits R2 and the submit goes through.
// R2 and NC1 are deleted at the end.
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/70_rfi_nc_linked_delete.spec.js --project=chromium --workers=1
// ===========================================================================
const { test, expect } = require('@playwright/test');
const { createData, envAssignees, createRfiWithAssignees, readRecordCode } = require('../utils/create-data');
const { openFromList } = require('../utils/multi-role-flow');
const { createLinkedNcFlow, linkedNcData } = require('../utils/linked-nc-flow');
const RFIReviewPage = require('../pages/RFIReviewPage');
const { listCodes } = require('../utils/multi-role-dashboard');
const {
  openSessions, whereListed, topCodes, deleteFromRow, cleanupOwn, findNcsByDescription,
} = require('../utils/request-delete');

const DATA = createData() || {};
test.skip(!DATA.rfi, 'needs rfi for this PULSE_ENV in tests/fixtures/pulse-create-data.json');

const WORK_AREA = 'BL07'; // app owner, 2026-11-05
const KEYS = ['R1', 'R2'];

test.describe.serial('Deleting a linked RFI or a linked NC (Admin)', () => {
  let sessions;
  let pages;
  let flow; // role -> linked-nc-flow bound to that role's page
  const rfi = {}; // R1 / R2 -> code
  const nc = {}; // R1 / R2 -> the linked NC's code
  const deleted = new Set();

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(20 * 60 * 1000);
    sessions = await openSessions(browser, { admin: 'admin', CI: 'CI', EE: 'EE', QI: 'QI' });
    pages = sessions.pages;
    flow = Object.fromEntries(['CI', 'QI'].map((r) => [r, createLinkedNcFlow({ page: pages[r] })]));
  });

  test.afterAll(async () => {
    test.setTimeout(15 * 60 * 1000);
    console.log(`  records of this run: ${JSON.stringify({ rfi, nc })}`);
    if (pages) {
      await cleanupOwn(pages.admin, {
        rfi: Object.values(rfi).filter((c) => !deleted.has(c)), nc: Object.values(nc).filter((c) => !deleted.has(c)),
      });
    }
    if (sessions) await sessions.closeAll();
  });

  test('setup: R1 and R2 rejected by the QI, each with one linked NC', async () => {
    test.setTimeout(60 * 60 * 1000);
    const before = await listCodes(pages.CI, 'nc', 'pending-with-me');
    for (const key of KEYS) {
      const made = await createRfiWithAssignees(pages.CI, {
        form: { ...DATA.rfi.form, workArea: WORK_AREA }, assignees: envAssignees(['EE', 'QI']),
      }, { role: 'Contractor Incharge' });
      rfi[key] = await readRecordCode(pages.CI, 'rfi', made.id, made.code);
      console.log(`  ${key}: ${rfi[key]}`);
      await openFromList(pages.EE, 'rfi', rfi[key]);
      const review = new RFIReviewPage(pages.EE);
      await review.expandAllChecklist();
      await review.approve();
    }
    const panels = {};
    for (const key of KEYS) {
      panels[key] = linkedNcData(`spec 82 ${key}`);
      await flow.QI.openRfiRow(rfi[key]);
      await flow.QI.rejectWithLinkedNcs(rfi[key], [{ index: 0, remark: `Not Ok - spec 82 ${key}`, nc: panels[key] }]);
    }
    // A linked NC takes the RFI's ground, so only new BL07 NCs are opened.
    const found = await findNcsByDescription(pages.CI, KEYS.map((k) => panels[k].description), { area: WORK_AREA, skip: before });
    for (const key of KEYS) {
      nc[key] = found[panels[key].description];
      console.log(`  ${key}: linked NC ${nc[key]}`);
    }
    for (const key of KEYS) {
      expect(nc[key], `the linked NC of ${rfi[key]} (description "${panels[key].description}") in the CI's NC Pending with me`).toBeTruthy();
    }
  });

  test('L1: Admin deletes R1; its linked NC stays available', async () => {
    test.setTimeout(20 * 60 * 1000);
    await deleteFromRow(pages.admin, 'rfi', 'pending-with-others', rfi.R1);
    deleted.add(rfi.R1);
    expect(await topCodes(pages.admin, 'rfi', 'pending-with-others'), 'Admin RFI list no longer lists R1').not.toContain(rfi.R1);
    const ciRfi = await whereListed(pages.CI, 'rfi', ['pending-with-me', 'pending-with-others'], [rfi.R1]);
    for (const [tile, hits] of Object.entries(ciRfi)) expect(hits, `CI RFI ${tile} no longer lists R1`).toEqual([]);

    const ciNc = await whereListed(pages.CI, 'nc', ['pending-with-me'], [nc.R1]);
    expect(ciNc['pending-with-me'], `L1: ${nc.R1} is still in the CI's NC Pending with me`).toEqual([nc.R1]);
    await openFromList(pages.CI, 'nc', nc.R1);
    await expect(pages.CI.getByText(nc.R1).first(), `L1: ${nc.R1} opens for the CI`).toBeVisible({ timeout: 30000 });
    expect(await topCodes(pages.admin, 'nc', 'pending-with-others'), `L1: the Admin's NC list still lists ${nc.R1}`).toContain(nc.R1);
  });

  test('L2: Admin deletes NC2; the CI can resubmit R2', async () => {
    test.setTimeout(25 * 60 * 1000);
    await deleteFromRow(pages.admin, 'nc', 'pending-with-others', nc.R2);
    deleted.add(nc.R2);
    const gone = await whereListed(pages.CI, 'nc', ['pending-with-me', 'pending-with-others'], [nc.R2]);
    for (const [tile, hits] of Object.entries(gone)) expect(hits, `CI NC ${tile} no longer lists ${nc.R2}`).toEqual([]);

    const attempt = await flow.CI.attemptRfiResubmit(rfi.R2, 'Resubmit after the linked NC was deleted (spec 82 L2)');
    console.log(`  L2 resubmit: ${JSON.stringify(attempt)}`);
    expect(attempt.submitted, `L2: ${nc.R2} (R2's only linked NC) is deleted, so the CI should resubmit ${rfi.R2}; app said ${JSON.stringify(attempt.toastText)}`).toBe(true);
  });
});
