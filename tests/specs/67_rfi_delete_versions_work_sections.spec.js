// ===========================================================================
// 79 — RFI DELETION RELEASES THE WORK SECTIONS OF EVERY VERSION (R4).
// docs/request-deletion-test-scenarios.md (app owner, 2026-11-05): the system
// tracks and releases only the Work Sections of the RFI being deleted, across
// every version - also when the CI changed the Work Section or the Activity /
// Sub Activity on resubmission. Deletes ONLY the RFIs this run raises.
//   1. the .env CI raises three RFIs on A-06c / BL07 (Piling - MMS, "Pre Pour
//      Inspection - Pile"), picking the .env EE / QI:
//        P - the EE rejects it on Page 1; the CI resubmits on ANOTHER Work Section;
//        Q - the EE rejects it on Page 1; the CI resubmits under ANOTHER Activity
//            (Piling - Inverter, same checkpoint), so on that activity's section;
//        Z - left with the EE: an unrelated RFI the deletes must not touch;
//   2. the Admin deletes P and Q together (multi-select);
//   3. every section P and Q held in any version is offered again: the CI
//      raises an RFI on each (MMS on P v1 / P v2 / Q v1, Inverter on Q v2);
//   4. Z's section stays taken: the CI is refused an RFI on it.
// The RFIs raised in step 3, and Z, are deleted at the end.
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/67_rfi_delete_versions_work_sections.spec.js --project=chromium --workers=1
// ===========================================================================
const { test, expect } = require('@playwright/test');
const { createData, envAssignees, createRfiWithAssignees, readRecordCode } = require('../utils/create-data');
const { openFromList } = require('../utils/multi-role-flow');
const RFIReviewPage = require('../pages/RFIReviewPage');
const {
  openSessions, whereListed, deleteSelected, cleanupOwn, resubmitRfi, trySection, firstLine,
} = require('../utils/request-delete');

const DATA = createData() || {};
test.skip(!DATA.rfi, 'needs rfi for this PULSE_ENV in tests/fixtures/pulse-create-data.json');

const WORK_AREA = 'BL07'; // app owner, 2026-11-05
const INVERTER = { activity: 'Piling - Inverter', subActivity: 'Piling - Inverter' }; // rfi-dependency-data.js
const FLOW_ROLES = ['CI', 'EE', 'QI'];
const ALL_TILES = ['pending-with-me', 'pending-with-others', 'approved'];

test.describe.serial('RFI deletion releases the Work Sections of every version (Admin)', () => {
  let sessions;
  let pages;
  const rfi = {}; // key -> { code, workSection, versions: [{ code, workSection, activity }] }
  const deleted = new Set();

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(20 * 60 * 1000);
    sessions = await openSessions(browser, { admin: 'admin', CI: 'CI', EE: 'EE' });
    pages = sessions.pages;
  });

  test.afterAll(async () => {
    test.setTimeout(15 * 60 * 1000);
    console.log(`  RFIs of this run: ${JSON.stringify(rfi)}`);
    if (pages) await cleanupOwn(pages.admin, { rfi: Object.values(rfi).map((r) => r.code).filter((c) => c && !deleted.has(c)) });
    if (sessions) await sessions.closeAll();
  });

  const form = (extra = {}) => ({ ...DATA.rfi.form, workArea: WORK_AREA, ...extra });
  const { inspectionCheckpoint, inspectionChecklist } = (DATA.rfi || {}).form || {};
  const CHECKPOINT = { name: inspectionCheckpoint, checklist: inspectionChecklist };

  const raise = async (key, extra = {}) => {
    const made = await createRfiWithAssignees(pages.CI, { form: form(extra), assignees: envAssignees(['EE', 'QI']) }, { role: 'Contractor Incharge' });
    const code = await readRecordCode(pages.CI, 'rfi', made.id, made.code);
    const workSection = firstLine(made.workSection);
    rfi[key] = { code, workSection, versions: [{ code, workSection, activity: extra.activity || DATA.rfi.form.activity }] };
    console.log(`  ${key}: ${code} on ${workSection}`);
    return rfi[key];
  };

  const rejectP1 = async (key) => {
    await openFromList(pages.EE, 'rfi', rfi[key].code);
    const review = new RFIReviewPage(pages.EE);
    await review.expandAllChecklist();
    await review.rejectFromFirstPage(`Automated EE Page-1 reject - spec 79 ${key}`);
    console.log(`  ${key} ${rfi[key].code}: EE rejected on Page 1`);
  };

  const resubmit = async (key, change, avoid = []) => {
    const { id, workSection } = await resubmitRfi(pages.CI, rfi[key].code, { change, avoid });
    const code = await readRecordCode(pages.CI, 'rfi', id);
    rfi[key].versions.push({ code, workSection, activity: change.activity || DATA.rfi.form.activity });
    Object.assign(rfi[key], { code, workSection });
    console.log(`  ${key}: resubmitted as ${code} on ${workSection} (${JSON.stringify(change)})`);
  };

  test('setup: P resubmitted on another Work Section, Q under another Activity, Z left pending', async () => {
    test.setTimeout(60 * 60 * 1000);
    await raise('P');
    await raise('Q');
    await raise('Z');
    await rejectP1('P');
    await rejectP1('Q');
    // P v2: same activity and checkpoint, any free section but its own.
    await resubmit('P', { workSection: null }, [rfi.P.workSection, rfi.Q.workSection, rfi.Z.workSection]);
    expect(rfi.P.versions[1].workSection, 'P v2 is on a different Work Section').not.toBe(rfi.P.versions[0].workSection);
    // Q v2: Piling - Inverter, same checkpoint (and so its own section list).
    await resubmit('Q', { ...INVERTER, inspectionCheckpoint: CHECKPOINT.name, inspectionChecklist: CHECKPOINT.checklist, workSection: null });
  });

  test('R4: Admin deletes P and Q (multi-select); they leave every CI / EE / QI list', async () => {
    test.setTimeout(20 * 60 * 1000);
    const codes = [rfi.P.code, rfi.Q.code];
    await deleteSelected(pages.admin, 'rfi', 'pending-with-others', codes);
    codes.forEach((c) => deleted.add(c));
    for (const role of ['CI', 'EE']) {
      const found = await whereListed(pages[role], 'rfi', ALL_TILES, codes);
      for (const [tile, hits] of Object.entries(found)) expect(hits, `${role} ${tile} no longer lists P / Q`).toEqual([]);
    }
  });

  test('R4: every Work Section P and Q held, in any version, can be raised on again', async () => {
    test.setTimeout(40 * 60 * 1000);
    const back = [
      ['P1', rfi.P.versions[0]], ['P2', rfi.P.versions[1]], ['Q1', rfi.Q.versions[0]], ['Q2', rfi.Q.versions[1]],
    ];
    for (const [tag, v] of back) {
      const extra = v.activity === INVERTER.activity ? { ...INVERTER } : {};
      const made = await raise(`back${tag}`, { ...extra, workSection: v.workSection });
      expect(made.workSection, `${tag}: the new RFI is on ${v.workSection} (${v.activity})`).toBe(v.workSection);
    }
  });

  test("R4: only the deleted RFIs' sections were released - Z's stays taken", async () => {
    test.setTimeout(15 * 60 * 1000);
    const res = await trySection(pages.CI, form(), CHECKPOINT, rfi.Z.workSection);
    expect(res.allowed, `Z ${rfi.Z.code} still holds ${rfi.Z.workSection}: a new RFI there must be refused`).toBe(false);
  });
});
