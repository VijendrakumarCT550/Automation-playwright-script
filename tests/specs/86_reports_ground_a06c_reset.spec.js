const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { loginAsFlowUser } = require('../utils/helpers');
const { deleteAllByFilter } = require('../utils/request-delete');
const { createRfiWithAssignees, createNcWithAssignees } = require('../utils/create-data');
const RFIReviewPage = require('../pages/RFIReviewPage');
const NCResponsePage = require('../pages/NCResponsePage');
const NCReviewPage = require('../pages/NCReviewPage');

// Reports module automation (docs/reports-module-automation.md) — A-06c is a DEDICATED,
// ALWAYS-CLEARED ground for report count validation, distinct from S05b (which stays
// untouched and keeps accumulating like every other spec's ground). App owner, 2026-12-01:
// "delete all RFI from A-06c always and not from S05b ... we know exact number of RFI existing
// on A-06c work location — this will ensure region level records are correctly visible". Then,
// 2026-12-02: the ground must cover EVERY tile/status combination — "pending with CI, EE and
// QI with all stages submitted, rejected, approved, sent for rework, raised etc" — not just
// plain fresh submissions.
//
// This is the NAMED EXCEPTION request-delete.js's deleteAllByFilter already documents (see
// 75_admin_bulk_delete_rfi_by_filter.spec.js) — the standing "delete only records a run
// created itself" rule does not apply here BY DESIGN: A-06c is reserved for this exact
// purpose, so wiping it first is the whole point, not a violation of it.
//
// THE MATRIX (5 RFIs, 5 NCs), each one FINAL id/code recorded:
//   RFI-A: created only                                    -> Pending with EE        (submitted)
//   RFI-B: + EE approves                                   -> Pending with QI
//   RFI-C: + EE REJECTS                                    -> Pending with CI        (rework, EE-sourced)
//   RFI-D: + EE approves, QI REJECTS                        -> Pending with CI        (rework, QI-sourced)
//   RFI-E: + EE approves, QI approves                       -> Approved
//   NC-A:  created only                                     -> Pending with CI        (raised, no response yet)
//   NC-B:  + CI responds                                    -> Pending with EE
//   NC-C:  + CI responds, EE approves                       -> Pending with QI (final close)
//   NC-D:  + CI responds, EE REJECTS                        -> Pending with CI        (rework)
//   NC-E:  + CI responds, EE approves, QI approves (closes)  -> Approved/Closed
//
// Driven in STAGES (all creates, then all EE turns, then all QI turns) so each actor logs in
// ONCE regardless of record count, not once per record — the same "group by actor, not by
// record" principle the rest of this suite's flow helpers (rfi-flow-turns.js/nc-flow-turns.js)
// already use, just hand-rolled here since those files are wired to the .env/tracker model and
// this ground uses its own fresh Reports-ground users instead.
//
// Re-run any time the ground needs a clean reset. NOT idempotent in the "skip if already done"
// sense — every run wipes A-06c and rebuilds the whole matrix from zero, which is the point.
const WORK_LOCATION = 'A-06c';
const GROUND_PATH = path.join(__dirname, '..', 'fixtures', 'drs', 'reports-ground-a06c.json');

const RFI_FORM = {
  workLocation: WORK_LOCATION, package: '__first__', workArea: '__first__', subPackage: '__first__',
  activity: '__first__', subActivity: '__first__', inspectionCheckpoint: '__first__', inspectionChecklist: '__first__',
};
const NC_FORM = {
  // workArea was MISSING entirely (reported live, 2026-12-02: the app owner watched it sit
  // unselected and had to pick it manually to unblock the run) — NCCreatePage.fillForm skips
  // any field whose value is null, so Work Area was simply never touched, which then starved
  // every field cascading from it (Vendor Name, Activity, ...) of options. '__first__' now,
  // matching RFI_FORM's own shape.
  //
  // vendorName was hardcoded 'CHOUHAN' — failed live, 2026-12-02: the auto-picked ('__first__')
  // package/activity landed on a combination CHOUHAN has no Service Order for at this Work
  // Location, so the Vendor Name dropdown never offered it. '__first__' here too, matching
  // every other field — the ground doesn't need a SPECIFIC vendor, just whichever one is
  // actually on offer for whatever got auto-picked above it.
  workLocation: WORK_LOCATION, package: '__first__', workArea: '__first__', vendorName: '__first__',
  activity: '__first__', subActivity: '__first__',
  workSectionCount: 1, ncQuantity: 1, unit: '__first__', defectType: '__first__', category: '__first__', targetDateClosureDays: 14,
};

test.describe.configure({ mode: 'serial' });

test.describe(`Reports ground: reset ${WORK_LOCATION} to a known, full-matrix RFI/NC set`, () => {
  const rfi = {}; // tag -> { id, code }
  const nc = {};
  const final = { workLocation: WORK_LOCATION, rfi: {}, nc: {} };

  // Admin's session is scoped to THIS ONE TEST, not the whole file (fixed 2026-12-02 — app
  // owner, watching live, caught the previous beforeAll/afterAll version leaving Admin's
  // window open and idle for the entire rest of the run, well after the delete step that was
  // its only use had finished). Every other test already opens and closes its own context;
  // this one now matches that pattern instead of being the one exception.
  test(`delete every RFI and NC at ${WORK_LOCATION}`, async ({ browser }) => {
    // Approved RFIs at A-06c run into the thousands (historical regression output) — app
    // owner confirmed, 2026-12-02, clear ALL of them too, not just the pending tiles.
    test.setTimeout(60 * 60 * 1000);
    const context = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
    const page = await context.newPage();
    await loginAsFlowUser(page, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD, { navigateToMyTasks: false });

    let rfiDeleted = 0;
    let ncDeleted = 0;
    for (const tile of ['pending-with-others', 'approved']) {
      rfiDeleted += await deleteAllByFilter(page, 'rfi', tile, { workLocation: WORK_LOCATION }, { note: (m) => console.log(`  [rfi/${tile}] ${m}`) });
      ncDeleted += await deleteAllByFilter(page, 'nc', tile, { workLocation: WORK_LOCATION }, { note: (m) => console.log(`  [nc/${tile}] ${m}`) });
    }
    console.log(`\n${WORK_LOCATION} cleared: ${rfiDeleted} RFI(s), ${ncDeleted} NC(s) deleted.`);
    await context.close();
  });

  test('CI creates the 5 RFIs (A-E)', async ({ browser }) => {
    test.setTimeout(20 * 60 * 1000);
    const context = await browser.newContext({ permissions: ['geolocation', 'camera'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
    const page = await context.newPage();
    await loginAsFlowUser(page, process.env.REPORT_USER_ROLE_CI_EMAIL, process.env.BULK_USER_DEFAULT_PASSWORD);

    for (const tag of ['A', 'B', 'C', 'D', 'E']) {
      const created = await createRfiWithAssignees(page, { assignees: { EE: 'EERPT', QI: 'QIRPT' }, form: RFI_FORM }, { role: 'Contractor Incharge' });
      expect(created.code, `RFI-${tag} should have a visible code`).toBeTruthy();
      rfi[tag] = { id: created.id, code: created.code };
      console.log(`  RFI-${tag}: ${created.code}`);
    }
    await context.close();
  });

  test('EE processes B (approve), C (reject), D (approve), E (approve)', async ({ browser }) => {
    test.setTimeout(20 * 60 * 1000);
    const context = await browser.newContext({ permissions: ['geolocation', 'camera'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
    const page = await context.newPage();
    await loginAsFlowUser(page, process.env.REPORT_USER_ROLE_EE_EMAIL, process.env.BULK_USER_DEFAULT_PASSWORD, { navigateToMyTasks: false });
    const review = new RFIReviewPage(page);

    for (const tag of ['B', 'D', 'E']) {
      await review.goto(rfi[tag].id);
      await review.approve();
      console.log(`  EE approved RFI-${tag} (${rfi[tag].code})`);
    }
    await review.goto(rfi.C.id);
    await review.rejectFromFirstPage(`Automated Reports-ground rework - RFI-C (${rfi.C.code})`);
    console.log(`  EE rejected RFI-C (${rfi.C.code})`);
    await context.close();
  });

  test('QI processes D (reject), E (approve)', async ({ browser }) => {
    test.setTimeout(10 * 60 * 1000);
    const context = await browser.newContext({ permissions: ['geolocation', 'camera'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
    const page = await context.newPage();
    await loginAsFlowUser(page, process.env.REPORT_USER_ROLE_QI_EMAIL, process.env.BULK_USER_DEFAULT_PASSWORD, { navigateToMyTasks: false });
    const review = new RFIReviewPage(page);

    await review.goto(rfi.D.id);
    await review.rejectFromFirstPage(`Automated Reports-ground rework - RFI-D (${rfi.D.code})`);
    console.log(`  QI rejected RFI-D (${rfi.D.code})`);

    await review.goto(rfi.E.id);
    await review.approve();
    console.log(`  QI approved RFI-E (${rfi.E.code}) - now Approved`);
    await context.close();

    final.rfi = {
      A: { ...rfi.A, stage: 'Pending with EE (submitted)' },
      B: { ...rfi.B, stage: 'Pending with QI (EE approved)' },
      C: { ...rfi.C, stage: 'Pending with CI (rework, EE-rejected)' },
      D: { ...rfi.D, stage: 'Pending with CI (rework, QI-rejected)' },
      E: { ...rfi.E, stage: 'Approved' },
    };
  });

  test('QI creates the 5 NCs (A-E)', async ({ browser }) => {
    test.setTimeout(20 * 60 * 1000);
    const context = await browser.newContext({ permissions: ['geolocation', 'camera'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
    const page = await context.newPage();
    await loginAsFlowUser(page, process.env.REPORT_USER_ROLE_QI_EMAIL, process.env.BULK_USER_DEFAULT_PASSWORD);

    for (const tag of ['A', 'B', 'C', 'D', 'E']) {
      const entry = { creator: 'QIRPT', assignees: { CI: 'CIRPT', EE: 'EERPT' } };
      const created = await createNcWithAssignees(page, { form: NC_FORM }, entry, { role: 'Quality Inspector' });
      expect(created.code, `NC-${tag} should have a visible code`).toBeTruthy();
      nc[tag] = { id: created.id, code: created.code };
      console.log(`  NC-${tag}: ${created.code}`);
    }
    await context.close();
  });

  test('CI responds to B, C, D, E (A left raised)', async ({ browser }) => {
    test.setTimeout(20 * 60 * 1000);
    const context = await browser.newContext({ permissions: ['geolocation', 'camera'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
    const page = await context.newPage();
    await loginAsFlowUser(page, process.env.REPORT_USER_ROLE_CI_EMAIL, process.env.BULK_USER_DEFAULT_PASSWORD, { navigateToMyTasks: false });
    const response = new NCResponsePage(page);

    for (const tag of ['B', 'C', 'D', 'E']) {
      await response.goto(nc[tag].id);
      await response.fillResponse({
        rootCause: `Automated root cause - NC-${tag}`,
        correctiveActions: `Automated corrective actions - NC-${tag}`,
      });
      await response.submitResponse();
      console.log(`  CI responded to NC-${tag} (${nc[tag].code})`);
    }
    await context.close();
  });

  test('EE processes NC: C (approve), D (reject), E (approve)', async ({ browser }) => {
    test.setTimeout(15 * 60 * 1000);
    const context = await browser.newContext({ permissions: ['geolocation', 'camera'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
    const page = await context.newPage();
    await loginAsFlowUser(page, process.env.REPORT_USER_ROLE_EE_EMAIL, process.env.BULK_USER_DEFAULT_PASSWORD, { navigateToMyTasks: false });
    const review = new NCReviewPage(page);

    for (const tag of ['C', 'E']) {
      await review.goto(nc[tag].id);
      await review.approve();
      console.log(`  EE approved NC-${tag} (${nc[tag].code})`);
    }
    await review.goto(nc.D.id);
    await review.reject(`Automated Reports-ground rework - NC-D (${nc.D.code})`);
    console.log(`  EE rejected NC-D (${nc.D.code})`);
    await context.close();
  });

  test('QI closes NC-E', async ({ browser }) => {
    test.setTimeout(10 * 60 * 1000);
    const context = await browser.newContext({ permissions: ['geolocation', 'camera'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
    const page = await context.newPage();
    await loginAsFlowUser(page, process.env.REPORT_USER_ROLE_QI_EMAIL, process.env.BULK_USER_DEFAULT_PASSWORD, { navigateToMyTasks: false });
    const review = new NCReviewPage(page);

    await review.goto(nc.E.id);
    await review.approve();
    console.log(`  QI approved/closed NC-E (${nc.E.code})`);
    await context.close();

    final.nc = {
      A: { ...nc.A, stage: 'Pending with CI (raised)' },
      B: { ...nc.B, stage: 'Pending with EE' },
      C: { ...nc.C, stage: 'Pending with QI (final close)' },
      D: { ...nc.D, stage: 'Pending with CI (rework)' },
      E: { ...nc.E, stage: 'Approved/Closed' },
    };
    final.resetAt = new Date().toISOString();
    fs.writeFileSync(GROUND_PATH, JSON.stringify(final, null, 2));
    console.log(`\nGround written to ${GROUND_PATH}:`);
    console.log(JSON.stringify(final, null, 1));
  });
});
