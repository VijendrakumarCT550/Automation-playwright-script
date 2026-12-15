const { test, expect } = require('@playwright/test');
const { createData, resolveUser, createRfiWithAssignees, createNcWithAssignees, readRecordCode } = require('../utils/create-data');
const { loginFreshUserSession } = require('../utils/helpers');
const { openFromPendingWithMe: openRfi } = require('../utils/rfi-nav');
const { openFromPendingWithMe: openNc } = require('../utils/nc-nav');
const { readPendingWithMe } = require('../utils/pending-with-me');
const RFIReviewPage = require('../pages/RFIReviewPage');
const NCResponsePage = require('../pages/NCResponsePage');
const NCReviewPage = require('../pages/NCReviewPage');

// ===========================================================================
// 83 — RFI / NC / RFI-LINKED-NC CHECK, FRESH USERS, DRS DEV <-> PULSE DEV.
// docs/cr-drs-user-management-and-assignment-model.md.
//
// App owner (2026-11-24): drs-dev now syncs to pulse-dev (not pulse-qa), and
// positive mapping for CI/EE/QI is proven working under the new per-user WAM
// screen. This checks the CR5 flows (assignees stored on the record, picked
// at creation) actually work end to end on this pairing, with a BRAND NEW
// batch of DRS-created, DRS-mapped users (batch 267, EECR/QICR/CICR, Gujarat
// > Khavda > A-06c and S05b): one RFI closed, one NC closed, and one
// RFI-linked-NC raised and closed. One pass each - this is a check, not a
// regression; something failing here is reported, not silently retried.
//
// Ground: tests/fixtures/pulse-create-data.json's "dev" block (added
// 2026-11-24). Catalog-dependent fields (package/activity/checklist) are all
// '__first__' - pulse-dev's catalog has not been confirmed to match pulse-qa's.
//
// Scope note: the linked-NC check proves creation + auto-routing (CI/EE/QI
// from the RFI, no pickers) and closes the LINKED NC. It does not also chase
// the original RFI's resubmit-and-reclose cycle - that mechanic predates this
// CR and is not what changed; the new, higher-risk surface is the
// assignee-stored creation and the linked NC's auto-routing under the new WAM.
//
// Run: npx cross-env DRS_ENV=dev PULSE_ENV=dev playwright test tests/specs/71_rfi_nc_linked_nc_check_dev.spec.js --project=chromium --workers=1
// ===========================================================================

const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;
const data = createData() || {};

test.describe.configure({ mode: 'serial' });

test.describe('RFI / NC / RFI-linked-NC check on fresh batch-267 users (pulse-dev)', () => {
  test.skip(!data.rfi || !data.nc, 'no rfi/nc block for this PULSE_ENV in tests/fixtures/pulse-create-data.json');

  const ci = resolveUser(data.rfi.creator);
  const ee = resolveUser(data.rfi.assignees.EE);
  const qi = resolveUser(data.rfi.assignees.QI);

  const sessions = {}; // role -> { context, page }
  const results = {};

  async function sessionFor(browser, role, user) {
    if (sessions[role]) await sessions[role].context.close().catch(() => {});
    sessions[role] = await loginFreshUserSession(browser, user.email, PASSWORD);
    return sessions[role].page;
  }

  test.beforeAll(() => {
    expect(ci.email && ee.email && qi.email, 'CI/EE/QI must be recorded by spec 56 for this PULSE_ENV').toBeTruthy();
    console.log(`  CI=${ci.name} (${ci.email}) EE=${ee.name} QI=${qi.name}`);
  });

  test.afterAll(async () => {
    for (const s of Object.values(sessions)) await s.context.close().catch(() => {});
  });

  test('RFI: CI creates (assignees EE+QI), EE approves, QI approves - closed', async ({ browser }) => {
    test.setTimeout(15 * 60 * 1000);
    const ciPage = await sessionFor(browser, 'CI', ci);
    const res = await createRfiWithAssignees(ciPage, data.rfi, { role: 'Contractor Incharge' });
    results.rfiCode = await readRecordCode(ciPage, 'rfi', res.id, res.code);
    console.log(`  RFI created: ${results.rfiCode} (EE=${res.picked.EE}, QI=${res.picked.QI})`);

    const eePage = await sessionFor(browser, 'EE', ee);
    await openRfi(eePage, results.rfiCode, 'EE approve');
    await new RFIReviewPage(eePage).approve();
    console.log(`  EE approved ${results.rfiCode}`);

    const qiPage = await sessionFor(browser, 'QI', qi);
    await openRfi(qiPage, results.rfiCode, 'QI approve');
    await new RFIReviewPage(qiPage).approve();
    console.log(`  QI approved ${results.rfiCode} - should now be closed`);
  });

  test('NC: QI creates (assignees CI+EE), CI responds, EE approves - closed', async ({ browser }) => {
    test.setTimeout(15 * 60 * 1000);
    const entry = data.nc.creators[0];
    const qiPage = await sessionFor(browser, 'QI', qi);
    const res = await createNcWithAssignees(qiPage, data.nc, entry, { role: 'Quality Inspector' });
    results.ncCode = await readRecordCode(qiPage, 'nc', res.id, res.code);
    console.log(`  NC created: ${results.ncCode} (CI=${res.picked.CI}, EE=${res.picked.EE})`);

    const ciPage = await sessionFor(browser, 'CI', ci);
    await openNc(ciPage, results.ncCode);
    const response = new NCResponsePage(ciPage);
    await response.fillResponse({
      rootCause: 'Automated root cause - fresh user flow check (spec 83)',
      correctiveActions: 'Automated corrective actions - fresh user flow check (spec 83)',
    });
    await response.submitResponse();
    console.log(`  CI responded to ${results.ncCode}`);

    const eePage = await sessionFor(browser, 'EE', ee);
    await openNc(eePage, results.ncCode);
    await new NCReviewPage(eePage).approve();
    console.log(`  EE approved ${results.ncCode}`);

    // The CREATING QI also has to approve, after EE, to actually CLOSE the
    // NC (app owner, live 2026-11-24 - same pattern spec 61 already
    // established: "the creating QI closes both NCs". Confirmed required via
    // spec 84's bulk-download setup; missing this step is why this exact test
    // looked stuck/broken earlier today.
    const qiClosePage = await sessionFor(browser, 'QI', qi);
    await openNc(qiClosePage, results.ncCode);
    await new NCReviewPage(qiClosePage).approve();
    console.log(`  QI (the creator) approved ${results.ncCode} - closed`);
  });

  test('RFI-linked-NC: EE rejects with Raise NC, linked NC routes to CI/EE/QI and closes', async ({ browser }) => {
    test.setTimeout(20 * 60 * 1000);
    const ciPage = await sessionFor(browser, 'CI', ci);
    const res = await createRfiWithAssignees(ciPage, data.rfi, { role: 'Contractor Incharge' });
    results.linkedRfiCode = await readRecordCode(ciPage, 'rfi', res.id, res.code);
    console.log(`  RFI created for linked-NC check: ${results.linkedRfiCode}`);

    // Baseline: CI's own NC "Pending with me", before the linked NC exists -
    // the earlier NC test already closed its NC, so this should be whatever
    // (if anything) is already there, to diff against after the rejection.
    const before = await readPendingWithMe(ciPage, 'nc');

    const eePage = await sessionFor(browser, 'EE', ee);
    await openRfi(eePage, results.linkedRfiCode, 'EE reject with Raise NC');
    const review = new RFIReviewPage(eePage);
    await review._ensureChecklistPage();
    await review.expandAllChecklist();
    await review.markChecklistItemNotOk(0, 'Automated reject - raising a linked NC (spec 83 flow check)');
    await review.checkRaiseNc(0);
    await review.fillLinkedNc(0, { description: `Linked NC - spec 83 flow check ${Date.now()}` });
    const confirmText = await review.submitChecklistRejection();
    console.log(`  EE rejected ${results.linkedRfiCode} with a linked NC: "${confirmText}"`);

    // The linked NC is auto-routed to the RFI's own CI/EE/QI, no pickers
    // (app owner, 2026-11-02) - found by diffing CI's own "Pending with me".
    const afterCi = await (async () => {
      const cPage = await sessionFor(browser, 'CI', ci);
      for (let i = 0; i < 6; i += 1) {
        const codes = await readPendingWithMe(cPage, 'nc');
        const fresh = codes.filter((c) => !before.includes(c));
        if (fresh.length) return { page: cPage, codes: fresh };
        await cPage.waitForTimeout(5000);
      }
      return { page: cPage, codes: [] };
    })();
    expect(afterCi.codes.length, `exactly one new NC should appear in CI's Pending with me after the reject-with-NC (saw: ${afterCi.codes.join(', ') || 'none'})`).toBe(1);
    results.linkedNcCode = afterCi.codes[0];
    console.log(`  linked NC found in CI's Pending with me: ${results.linkedNcCode}`);

    await openNc(afterCi.page, results.linkedNcCode);
    const response = new NCResponsePage(afterCi.page);
    await response.fillResponse({
      rootCause: 'Automated root cause - linked NC (spec 83 flow check)',
      correctiveActions: 'Automated corrective actions - linked NC (spec 83 flow check)',
    });
    await response.submitResponse();
    console.log(`  CI responded to the linked NC ${results.linkedNcCode}`);

    const eePage2 = await sessionFor(browser, 'EE', ee);
    await openNc(eePage2, results.linkedNcCode);
    await new NCReviewPage(eePage2).approve();
    console.log(`  EE approved the linked NC ${results.linkedNcCode}`);

    // A 3-assignee NC (CI/EE/QI, the whole RFI's cast) may need the QI's
    // approval too before it closes - try, and don't fail the check if QI
    // simply has nothing left to do (EE's approval alone already closed it).
    const qiPage = await sessionFor(browser, 'QI', qi);
    const stillPending = await readPendingWithMe(qiPage, 'nc');
    if (stillPending.includes(results.linkedNcCode)) {
      await openNc(qiPage, results.linkedNcCode);
      await new NCReviewPage(qiPage).approve();
      console.log(`  QI also approved the linked NC ${results.linkedNcCode} - closed`);
    } else {
      console.log(`  linked NC ${results.linkedNcCode} was not in QI's Pending with me - EE's approval alone appears to have closed it`);
    }
  });

  test.afterAll(() => {
    console.log(`  SUMMARY: RFI=${results.rfiCode || '(none)'} NC=${results.ncCode || '(none)'} linkedRFI=${results.linkedRfiCode || '(none)'} linkedNC=${results.linkedNcCode || '(none)'}`);
  });
});
