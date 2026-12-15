// ===========================================================================
// 81 — DELETING AN UNAPPROVED NC NO LONGER BLOCKS THE RFI (N3).
// docs/request-deletion-test-scenarios.md (app owner, 2026-11-05): deleting an
// unapproved NC, whatever its status, does not prevent raising an RFI for the
// same details. A non-approved NC blocks an RFI on the same (activity,
// checkpoint, Work Section) (docs/smoke-e2e-framework.md, rule R2a), so the NC
// is raised on the RFI's own ground: A-06c / BL07, Piling - MMS (app owner,
// 2026-11-05). Deletes ONLY the records this run raises.
//   1. the CI finds two Work Sections free for "Pre Pour Inspection - Pile";
//   2. the .env QI raises an NC pinned to each, picking the .env CI / EE:
//        RAISED - left as raised;  REWORK - the CI responds, the EE rejects;
//   3. the CI is refused an RFI on both sections (the NCs block them);
//   4. the Admin deletes both NCs (multi-select);
//   5. the CI raises an RFI on each section.
// The two RFIs are deleted at the end.
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/69_nc_delete_unblocks_rfi.spec.js --project=chromium --workers=1
// ===========================================================================
const { test, expect } = require('@playwright/test');
const { createData, envAssignees, createRfiWithAssignees, createNcWithAssignees, readRecordCode } = require('../utils/create-data');
const { openFromList } = require('../utils/multi-role-flow');
const NCResponsePage = require('../pages/NCResponsePage');
const NCReviewPage = require('../pages/NCReviewPage');
const {
  openSessions, topCodes, deleteSelected, cleanupOwn, trySection, freeSections, firstLine,
} = require('../utils/request-delete');

const DATA = createData() || {};
test.skip(!DATA.rfi || !DATA.nc, 'needs rfi and nc for this PULSE_ENV in tests/fixtures/pulse-create-data.json');

const WORK_AREA = 'BL07'; // app owner, 2026-11-05: N3 on the RFI ground
const KEYS = ['RAISED', 'REWORK'];

test.describe.serial('Deleting an unapproved NC no longer blocks the RFI (Admin)', () => {
  let sessions;
  let pages;
  const section = {}; // key -> Work Section
  const nc = {}; // key -> code
  const rfi = {}; // key -> code
  const deleted = new Set();

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(20 * 60 * 1000);
    sessions = await openSessions(browser, { admin: 'admin', CI: 'CI', EE: 'EE', QI: 'QI' });
    pages = sessions.pages;
  });

  test.afterAll(async () => {
    test.setTimeout(15 * 60 * 1000);
    console.log(`  records of this run: ${JSON.stringify({ section, nc, rfi })}`);
    if (pages) {
      await cleanupOwn(pages.admin, {
        nc: Object.values(nc).filter((c) => !deleted.has(c)), rfi: Object.values(rfi),
      });
    }
    if (sessions) await sessions.closeAll();
  });

  const rfiForm = { ...(DATA.rfi || {}).form, workArea: WORK_AREA };
  const CHECKPOINT = { name: rfiForm.inspectionCheckpoint, checklist: rfiForm.inspectionChecklist };

  test('setup: two free sections; the QI raises an NC on each (one Raised, one Sent for Rework)', async () => {
    test.setTimeout(60 * 60 * 1000);
    const free = await freeSections(pages.CI, rfiForm, CHECKPOINT, 2);
    KEYS.forEach((k, i) => { section[k] = free[i]; });
    for (const key of KEYS) {
      const made = await createNcWithAssignees(pages.QI, {
        form: {
          ...DATA.nc.form, workArea: WORK_AREA, activity: rfiForm.activity, subActivity: rfiForm.subActivity,
          preferredWorkSections: [section[key]],
        },
      }, { creator: 'QI', assignees: envAssignees(['CI', 'EE']) }, { role: 'Quality Inspector' });
      nc[key] = await readRecordCode(pages.QI, 'nc', made.id, made.code);
      console.log(`  ${key}: ${nc[key]} on ${section[key]}`);
    }
    await openFromList(pages.CI, 'nc', nc.REWORK);
    const response = new NCResponsePage(pages.CI);
    await response.fillResponse({ rootCause: 'Automated CI root cause - spec 81', correctiveActions: 'Automated CI corrective actions - spec 81' });
    await response.submitResponse();
    await openFromList(pages.EE, 'nc', nc.REWORK);
    await new NCReviewPage(pages.EE).reject('Automated EE reject - spec 81 REWORK');
  });

  test('before the delete: the CI is refused an RFI on both sections', async () => {
    test.setTimeout(20 * 60 * 1000);
    for (const key of KEYS) {
      const res = await trySection(pages.CI, rfiForm, CHECKPOINT, section[key]);
      expect(res.allowed, `${key} NC ${nc[key]} on ${section[key]} should block the RFI (rule R2a)`).toBe(false);
    }
  });

  test('N3: Admin deletes both NCs (multi-select)', async () => {
    test.setTimeout(15 * 60 * 1000);
    const codes = KEYS.map((k) => nc[k]);
    await deleteSelected(pages.admin, 'nc', 'pending-with-others', codes);
    codes.forEach((c) => deleted.add(c));
    const top = await topCodes(pages.admin, 'nc', 'pending-with-others');
    for (const c of codes) expect(top, `Admin NC Pending with others no longer lists ${c}`).not.toContain(c);
  });

  test('N3: the CI raises an RFI on each section the deleted NCs held', async () => {
    test.setTimeout(30 * 60 * 1000);
    for (const key of KEYS) {
      const made = await createRfiWithAssignees(pages.CI, {
        form: { ...rfiForm, workSection: section[key] }, assignees: envAssignees(['EE', 'QI']),
      }, { role: 'Contractor Incharge' });
      rfi[key] = await readRecordCode(pages.CI, 'rfi', made.id, made.code);
      console.log(`  RFI ${rfi[key]} on ${firstLine(made.workSection)} (was ${key} NC ${nc[key]})`);
      expect(firstLine(made.workSection), `the RFI is on ${section[key]}`).toBe(section[key]);
    }
  });
});
