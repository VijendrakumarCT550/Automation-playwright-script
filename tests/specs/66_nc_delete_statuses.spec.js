// ===========================================================================
// 78 — NC DELETION IN EVERY STATUS (N2).
// docs/request-deletion-test-scenarios.md (app owner, 2026-11-05): the Admin can
// delete an NC whatever its status - Raised, In Review - EE, In Review - QI, Sent
// for Rework, Approved. Deletes ONLY the NCs this run raises.
//   1. the .env QI raises five NCs on A-06c / BL02, picking the .env CI / EE, and
//      they are taken to one status each:
//        RAISED   - as raised (with the CI);
//        EE       - the CI responds (In Review - EE);
//        QI       - the CI responds, the EE approves (In Review - QI);
//        REWORK   - the CI responds, the EE rejects (Sent for Rework);
//        APPROVED - the CI responds, the EE and the QI approve;
//      each status is read from the Admin's row before anything is deleted;
//   2. desktop row: the Admin deletes RAISED;
//   3. desktop multi-select: the Admin deletes EE, QI and REWORK together;
//   4. mobile card: the Admin deletes APPROVED;
//   after each, the NCs are in none of the CI / EE / QI lists.
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/66_nc_delete_statuses.spec.js --project=chromium --workers=1
// ===========================================================================
const { test, expect } = require('@playwright/test');
const { createData, envAssignees, createNcWithAssignees, readRecordCode } = require('../utils/create-data');
const { openFromList } = require('../utils/multi-role-flow');
const NCResponsePage = require('../pages/NCResponsePage');
const NCReviewPage = require('../pages/NCReviewPage');
const {
  openSessions, whereListed, topCodes, rowText, deleteFromRow, deleteSelected, deleteFromCard, cleanupOwn,
} = require('../utils/request-delete');

const DATA = createData() || {};
test.skip(!DATA.nc, 'needs nc for this PULSE_ENV in tests/fixtures/pulse-create-data.json');

const WORK_AREA = 'BL02'; // NC-only ground (app owner, 2026-11-05)
const ALL_TILES = ['pending-with-me', 'pending-with-others', 'approved'];
const FLOW_ROLES = ['CI', 'EE', 'QI'];
// Each NC's steps after the QI raises it, the Admin list it ends on, its status.
const PLAN = {
  RAISED:   { steps: [], tile: 'pending-with-others', status: /raised/i },
  // The app writes these "In-Review (EE)" / "In-Review (QI)" (spec 78 run 1).
  EE:       { steps: ['CI:respond'], tile: 'pending-with-others', status: /in-review \(EE\)/i },
  QI:       { steps: ['CI:respond', 'EE:approve'], tile: 'pending-with-others', status: /in-review \(QI\)/i },
  REWORK:   { steps: ['CI:respond', 'EE:reject'], tile: 'pending-with-others', status: /sent for rework/i },
  APPROVED: { steps: ['CI:respond', 'EE:approve', 'QI:approve'], tile: 'approved', status: /approved/i },
};

test.describe.serial('NC deletion in every status (Admin)', () => {
  let sessions;
  let pages;
  const nc = {}; // key -> code

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(20 * 60 * 1000);
    sessions = await openSessions(browser, { admin: 'admin', adminMobile: 'adminMobile', CI: 'CI', EE: 'EE', QI: 'QI' });
    pages = sessions.pages;
  });

  const deleted = new Set();

  // Cleanup even when a step failed: the Admin deletes this run's NCs that a test
  // did not delete, plus earlier runs' leftovers (request-delete-leftovers.json).
  test.afterAll(async () => {
    test.setTimeout(15 * 60 * 1000);
    console.log(`  NCs of this run: ${JSON.stringify(nc)}`);
    if (pages) await cleanupOwn(pages.admin, { nc: Object.values(nc).filter((c) => !deleted.has(c)) });
    if (sessions) await sessions.closeAll();
  });

  const step = async (key, actorAction) => {
    const [actor, action] = actorAction.split(':');
    const page = pages[actor];
    await openFromList(page, 'nc', nc[key]);
    const note = `Automated ${actor} ${action} - spec 78 ${key}`;
    if (action === 'respond') {
      const response = new NCResponsePage(page);
      await response.fillResponse({ rootCause: `${note} (root cause)`, correctiveActions: `${note} (corrective actions)` });
      await response.submitResponse();
    } else if (action === 'approve') {
      await new NCReviewPage(page).approve();
    } else {
      await new NCReviewPage(page).reject(note);
    }
    console.log(`  ${key} ${nc[key]}: ${actor} ${action}`);
  };

  const flowListing = async (codes) => {
    const found = {};
    for (const role of FLOW_ROLES) found[role] = await whereListed(pages[role], 'nc', ALL_TILES, codes);
    console.log(`  listed: ${JSON.stringify(found)}`);
    return found;
  };
  const expectGone = async (codes) => {
    for (const [role, byTile] of Object.entries(await flowListing(codes))) {
      for (const [tile, hits] of Object.entries(byTile)) {
        expect(hits, `${role} ${tile} should no longer list ${codes.join(', ')}`).toEqual([]);
      }
    }
  };
  const expectAdminGone = async (key) => {
    expect(await topCodes(pages.admin, 'nc', PLAN[key].tile), `Admin ${PLAN[key].tile} no longer lists ${key} ${nc[key]}`).not.toContain(nc[key]);
  };

  test('setup: the QI raises five NCs on BL02 and each is taken to its status', async () => {
    test.setTimeout(60 * 60 * 1000);
    for (const key of Object.keys(PLAN)) {
      const made = await createNcWithAssignees(pages.QI, {
        form: { ...DATA.nc.form, workArea: WORK_AREA },
      }, { creator: 'QI', assignees: envAssignees(['CI', 'EE']) }, { role: 'Quality Inspector' });
      nc[key] = await readRecordCode(pages.QI, 'nc', made.id, made.code);
      console.log(`  ${key}: ${nc[key]}`);
    }
    // Step by step across the NCs, so each person does their turn in one go.
    for (let i = 0; i < 3; i += 1) {
      for (const [key, p] of Object.entries(PLAN)) if (p.steps[i]) await step(key, p.steps[i]);
    }
  });

  test('every NC shows its status on the Admin list before the delete', async () => {
    test.setTimeout(15 * 60 * 1000);
    for (const [key, p] of Object.entries(PLAN)) {
      const text = await rowText(pages.admin, 'nc', p.tile, nc[key]);
      console.log(`  ${key} ${nc[key]}: ${text.slice(0, 160)}`);
      expect.soft(text, `${key} ${nc[key]} status on the Admin's ${p.tile} row`).toMatch(p.status);
    }
  });

  test('desktop row: Admin deletes the Raised NC', async () => {
    test.setTimeout(15 * 60 * 1000);
    await deleteFromRow(pages.admin, 'nc', PLAN.RAISED.tile, nc.RAISED);
    deleted.add(nc.RAISED);
    await expectAdminGone('RAISED');
    await expectGone([nc.RAISED]);
  });

  test('desktop multi-select: Admin deletes the In Review - EE, In Review - QI and Sent for Rework NCs', async () => {
    test.setTimeout(20 * 60 * 1000);
    const keys = ['EE', 'QI', 'REWORK'];
    await deleteSelected(pages.admin, 'nc', 'pending-with-others', keys.map((k) => nc[k]));
    keys.forEach((k) => deleted.add(nc[k]));
    for (const k of keys) await expectAdminGone(k);
    await expectGone(keys.map((k) => nc[k]));
  });

  test('mobile card: Admin deletes the Approved NC', async () => {
    test.setTimeout(15 * 60 * 1000);
    await deleteFromCard(pages.adminMobile, 'nc', 'approved', nc.APPROVED);
    deleted.add(nc.APPROVED);
    await expectAdminGone('APPROVED');
    await expectGone([nc.APPROVED]);
  });
});
