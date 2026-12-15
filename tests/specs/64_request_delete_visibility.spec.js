// ===========================================================================
// 76 — REQUEST DELETION: WHO IS OFFERED DELETE (R1 / N1).
// docs/request-deletion-test-scenarios.md (app owner, 2026-11-05): the Delete
// controls are for Admin only. Read-only: nothing is deleted here.
//   * the .env Admin, desktop: on the RFI and NC lists (Pending with others,
//     Approved) the multi-select trash above the grid and a Delete icon in the
//     row's Actions cell; mobile: Delete on the expanded card;
//   * the .env CI, EE and QI, desktop and mobile: on every one of their lists,
//     no multi-select trash, no Delete in the Actions cell (whose eye proves the
//     cell rendered), no Delete on the card. A list with no rows proves nothing,
//     so each user must have rows on at least one list per kind.
// Run 2: the .env CI had no RFI at all ("Total RFIs: 0" on every tile), so the
// spec raises its own: one RFI (CI, A-06c / BL07) and one NC (QI, BL02), both
// with the .env users, and the Admin deletes exactly those two at the end.
// All eight sessions log in side by side (the 5-6 min PWA load, once).
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/64_request_delete_visibility.spec.js --project=chromium --workers=1
// ===========================================================================
const { test, expect } = require('@playwright/test');
const { createData, envAssignees, createRfiWithAssignees, createNcWithAssignees, readRecordCode } = require('../utils/create-data');
const { openSessions, deleteControlsDesktop, deleteControlsMobile, cleanupOwn } = require('../utils/request-delete');

const DATA = createData() || {};
test.skip(!DATA.rfi || !DATA.nc, 'needs rfi and nc for this PULSE_ENV in tests/fixtures/pulse-create-data.json');

const ADMIN_TILES = ['pending-with-others', 'approved'];
const FLOW_TILES = ['pending-with-me', 'pending-with-others', 'approved'];
const FLOW_ROLES = ['CI', 'EE', 'QI'];

test.describe.serial('Request deletion - Delete offered to Admin only', () => {
  let sessions;
  let pages;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(20 * 60 * 1000);
    sessions = await openSessions(browser, {
      admin: 'admin', adminMobile: 'adminMobile',
      CI: 'CI', EE: 'EE', QI: 'QI', CIMobile: 'CIMobile', EEMobile: 'EEMobile', QIMobile: 'QIMobile',
    });
    pages = sessions.pages;
  });

  const own = {}; // rfi / nc -> the code this run raised

  // Cleanup even when a check failed: the Admin deletes exactly the two records
  // this run raised (never any other).
  test.afterAll(async () => {
    test.setTimeout(10 * 60 * 1000);
    console.log(`  records of this run: ${JSON.stringify(own)}`);
    if (pages) await cleanupOwn(pages.admin, { rfi: [own.rfi].filter(Boolean), nc: [own.nc].filter(Boolean) });
    if (sessions) await sessions.closeAll();
  });

  test('setup: the CI raises an RFI on BL07, the QI an NC on BL02', async () => {
    test.setTimeout(20 * 60 * 1000);
    const rfi = await createRfiWithAssignees(pages.CI, {
      form: { ...DATA.rfi.form, workArea: 'BL07' }, assignees: envAssignees(['EE', 'QI']),
    }, { role: 'Contractor Incharge' });
    own.rfi = await readRecordCode(pages.CI, 'rfi', rfi.id, rfi.code);
    const nc = await createNcWithAssignees(pages.QI, {
      form: { ...DATA.nc.form, workArea: 'BL02' },
    }, { creator: 'QI', assignees: envAssignees(['CI', 'EE']) }, { role: 'Quality Inspector' });
    own.nc = await readRecordCode(pages.QI, 'nc', nc.id, nc.code);
    console.log(`  raised ${own.rfi} and ${own.nc}`);
  });

  test('Admin, desktop: multi-select trash and a row Delete on every RFI / NC list', async () => {
    test.setTimeout(10 * 60 * 1000);
    for (const kind of ['rfi', 'nc']) {
      for (const tile of ADMIN_TILES) {
        const c = await deleteControlsDesktop(pages.admin, kind, tile);
        console.log(`  Admin ${kind} ${tile}: ${JSON.stringify(c)}`);
        expect(c.rows, `Admin ${kind} ${tile}: rows to read`).toBeGreaterThan(0);
        expect(c.bulk, `Admin ${kind} ${tile}: "Select ${kind === 'nc' ? 'NCs' : 'RFIs'} to delete"`).toBe(true);
        expect(c.rowView, `Admin ${kind} ${tile}: the Actions cell rendered`).toBe(true);
        expect(c.rowDelete, `Admin ${kind} ${tile}: Delete in the Actions cell`).toBe(true);
      }
    }
  });

  test('Admin, mobile: Delete on the card of every RFI / NC list', async () => {
    test.setTimeout(10 * 60 * 1000);
    for (const kind of ['rfi', 'nc']) {
      for (const tile of ADMIN_TILES) {
        const c = await deleteControlsMobile(pages.adminMobile, kind, tile);
        console.log(`  Admin mobile ${kind} ${tile}: ${JSON.stringify(c)}`);
        expect(c.cards, `Admin mobile ${kind} ${tile}: a card to read`).toBeGreaterThan(0);
        expect(c.delete, `Admin mobile ${kind} ${tile}: Delete on the card`).toBe(true);
      }
    }
  });

  for (const role of FLOW_ROLES) {
    test(`${role}, desktop: no Delete on any RFI / NC list`, async () => {
      test.setTimeout(10 * 60 * 1000);
      for (const kind of ['rfi', 'nc']) {
        let read = 0;
        for (const tile of FLOW_TILES) {
          const c = await deleteControlsDesktop(pages[role], kind, tile);
          console.log(`  ${role} ${kind} ${tile}: ${JSON.stringify(c)}`);
          expect(c.bulk, `${role} ${kind} ${tile}: no multi-select trash`).toBe(false);
          if (!c.rows) continue;
          read += 1;
          expect(c.rowView, `${role} ${kind} ${tile}: the Actions cell rendered`).toBe(true);
          expect(c.rowDelete, `${role} ${kind} ${tile}: no Delete in the Actions cell`).toBe(false);
        }
        expect(read, `${role}: at least one ${kind.toUpperCase()} list with rows (else nothing was proven)`).toBeGreaterThan(0);
      }
    });

    test(`${role}, mobile: no Delete on any RFI / NC card`, async () => {
      test.setTimeout(10 * 60 * 1000);
      for (const kind of ['rfi', 'nc']) {
        let read = 0;
        for (const tile of FLOW_TILES) {
          const c = await deleteControlsMobile(pages[`${role}Mobile`], kind, tile);
          console.log(`  ${role} mobile ${kind} ${tile}: ${JSON.stringify(c)}`);
          if (!c.cards) continue;
          read += 1;
          expect(c.view, `${role} mobile ${kind} ${tile}: the card expanded`).toBe(true);
          expect(c.delete, `${role} mobile ${kind} ${tile}: no Delete on the card`).toBe(false);
        }
        expect(read, `${role} mobile: at least one ${kind.toUpperCase()} list with cards (else nothing was proven)`).toBeGreaterThan(0);
      }
    });
  }

});
