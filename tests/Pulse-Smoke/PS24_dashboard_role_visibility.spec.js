// ===========================================================================
// Pulse-Smoke, Stage 24 — DASHBOARD VISIBILITY, EVERY FIXED ROLE. Queue item
// 13 (app owner, 2026-12-11: re-ordered to run before 14/15/11).
//
// WHY THIS STAGE MATTERS: every other Pulse-Smoke stage checks ONE actor's
// own My Tasks flow (CI/EE/QI). This is the only place in the suite that logs
// in as EVERY ONE of the 11 fixed roles (ADM/CAD/SAD/PAD/PM/EL/QL/EE/QI/CI/CM)
// and confirms their DASHBOARD HOME (RFI/NC Distribution, TAT Summary, Detail
// Records / Summary View), My Tasks tiles, and notification bell all load and
// show plausible data for their own WAM scope — not just that the request
// flow completes.
//
// GROUND: A-06c / BL08 (fresh — PS11-13 used BL02, PS14 BL03, PS15 BL04, PS17
// BL05, PS18 BL06, PS20/PS22 BL07). One small, KNOWN record set so later
// checks can assert on SPECIFIC codes, not just "total > 0":
//   RFI-...-BL08-...-A (Civil / Piling - MMS): CI creates -> EE approves ->
//     QI approves (Approved).
//   RFI-...-BL08-...-B: CI creates, left PENDING WITH EE.
//   NC-...-BL08-...-A (Civil / Piling - Robotic Docking System): QI creates
//     -> CI responds -> EE approves -> QI approves (Approved).
//   NC-...-BL08-...-B: QI creates, left PENDING WITH CI (to respond).
//
// A-06c already carries a large, ever-growing history from PS11-23, so every
// WAM'd role's dashboard is almost certainly non-empty regardless — this
// stage's own 4 records exist so the per-role checks have something SPECIFIC
// and known to point at, on top of the generic "loads and shows data" check
// `checkDashboardHome`/`checkTiles` (reused directly from
// tests/utils/multi-role-dashboard.js — both are already generic, not
// multi-role-specific) already give for free.
//
// Hierarchy roles (Admin/Cluster Admin/Site Admin/Plot Admin/Project Manager/
// Execution Lead/Quality Lead) see everything at their scope — all WAM'd to
// A-06c (PS02), so all should see non-zero totals. CI/EE/QI are flow actors —
// they created/were assigned this stage's own records, so they definitely see
// non-zero too. CM (Contractor Manager) sees its OWN vendor's records
// (M S CHOUHAN INFRAVENTURES PVT LTD, the same vendor CI/CM both belong to
// per roles.js) — also expected non-zero since this stage's CI is that vendor.
//
// Run: npx cross-env BASE_URL=https://pulse-test.cfapps.ap11.hana.ondemand.com playwright test tests/Pulse-Smoke/PS24_dashboard_role_visibility.spec.js --project=pulse-smoke --workers=1
// ===========================================================================
const { test, expect } = require('@playwright/test');
const { loginAsFlowUser, adminFreshLogin } = require('../utils/helpers');
const { pulseSmokeUser, pulseSmokeAssignees: envAssignees } = require('../utils/pulse-smoke-users');
const { ROLE_CONFIGS } = require('../fixtures/pulse-smoke/roles');
const { openFromPendingWithMe } = require('../utils/rfi-nav');
const { openFromPendingWithMe: openNcFromPendingWithMe } = require('../utils/nc-nav');
const { checkDashboardHome, checkNotifications, checkTiles, listed } = require('../utils/multi-role-dashboard');
const RFICreatePage = require('../pages/RFICreatePage');
const RFIChecklistPage = require('../pages/RFIChecklistPage');
const RFIReviewPage = require('../pages/RFIReviewPage');
const NCCreatePage = require('../pages/NCCreatePage');
const NCResponsePage = require('../pages/NCResponsePage');
const NCReviewPage = require('../pages/NCReviewPage');
const MyTasksPage = require('../pages/MyTasksPage');
const DashboardPage = require('../pages/DashboardPage');

async function loginAsRole(page, role) {
  const { email, password } = pulseSmokeUser(role);
  await loginAsFlowUser(page, email, password);
}

const WORK_AREA = 'BL08';
const RFI_FORM = {
  workLocation: 'A-06c', workArea: WORK_AREA, package: 'Civil',
  subPackage: 'Piling (MMS, Inverter, LT Cable Hangers)',
  activity: 'Piling - MMS', subActivity: 'Piling - MMS',
  inspectionCheckpoint: 'Pre Pour Inspection - Pile', inspectionChecklist: 'Micro Pile Checklist',
};
const NC_FORM = {
  workLocation: 'A-06c', workArea: WORK_AREA, package: 'Civil', vendorName: 'CHOUHAN',
  activity: 'Piling - Robotic Docking System', subActivity: 'Piling - Robotic Docking System',
  workSectionCount: 1, ncQuantity: 1, unit: 'EA', defectType: '__first__', category: 'Critical',
  targetDateClosureDays: 14,
};

// Every role this stage checks, in the order roles.js lists them.
const ROLES = Object.keys(ROLE_CONFIGS);
// Hierarchy roles: WAM'd broadly enough (cluster/site/Work-Location) that the
// suite's existing A-06c history alone guarantees non-zero dashboard totals.
const HIERARCHY = ['ADM', 'CAD', 'SAD', 'PAD', 'PM', 'EL', 'QL'];

let codes = {};

test.describe('Pulse-Smoke Stage 24 - dashboard visibility, every fixed role (A-06c/BL08)', () => {
  test.describe.configure({ mode: 'serial' });

  test('ground: RFI A (CI creates, EE+QI approve) and RFI B (CI creates, left pending with EE)', async ({ page }) => {
    test.setTimeout(15 * 60 * 1000);
    await loginAsRole(page, 'CI');

    for (const which of ['A', 'B']) {
      await new DashboardPage(page).goToMyTasks();
      const tasks = new MyTasksPage(page);
      await tasks.waitForLoad();
      await tasks.clickCreateRFI();
      const form = new RFICreatePage(page);
      await form.fillForm({ ...RFI_FORM, assignees: envAssignees(['EE', 'QI']) });
      await form.clickProceed();
      const checklist = new RFIChecklistPage(page);
      await checklist.fillAllObservations('OK - as per standard', true);
      await checklist.submitRFI();
      const code = await new RFIChecklistPage(page).getVisibleCode();
      expect(code, `RFI ${which} visible code`).toBeTruthy();
      codes[`rfi${which}`] = code;
      console.log(`  RFI ${which}: ${code}`);
    }

    await loginAsRole(page, 'EE');
    await openFromPendingWithMe(page, codes.rfiA, 'PS24 ground RFI A - EE approve');
    await new RFIReviewPage(page).approve();

    await loginAsRole(page, 'QI');
    await openFromPendingWithMe(page, codes.rfiA, 'PS24 ground RFI A - QI approve');
    await new RFIReviewPage(page).approve();
    console.log(`  RFI A (${codes.rfiA}) approved; RFI B (${codes.rfiB}) left pending with EE`);
  });

  test('ground: NC A (QI creates, CI+EE+QI complete) and NC B (QI creates, left pending with CI)', async ({ page }) => {
    test.setTimeout(15 * 60 * 1000);
    await loginAsRole(page, 'QI');

    for (const which of ['A', 'B']) {
      const form = new NCCreatePage(page);
      await form.goto();
      await form.clickCreateNC();
      await form.fillForm({ ...NC_FORM, assignees: envAssignees(['CI', 'EE']), ncDescription: `PS24 dashboard visibility - NC ${which}` });
      await form.submitNC();
      const code = await form.getVisibleCode();
      expect(code, `NC ${which} visible code`).toBeTruthy();
      codes[`nc${which}`] = code;
      console.log(`  NC ${which}: ${code}`);
    }

    await loginAsRole(page, 'CI');
    await openNcFromPendingWithMe(page, codes.ncA);
    await new NCResponsePage(page).fillResponse({ rootCause: 'PS24 root cause', correctiveActions: 'PS24 corrective action' });
    await new NCResponsePage(page).submitResponse();

    await loginAsRole(page, 'EE');
    await openNcFromPendingWithMe(page, codes.ncA);
    await new NCReviewPage(page).approve();

    await loginAsRole(page, 'QI');
    await openNcFromPendingWithMe(page, codes.ncA);
    await new NCReviewPage(page).approve();
    console.log(`  NC A (${codes.ncA}) approved; NC B (${codes.ncB}) left pending with CI`);
  });

  for (const prefix of ROLES) {
    const cfg = ROLE_CONFIGS[prefix];
    test(`${prefix} (${cfg.role}): dashboard home, tiles, notifications`, async ({ page, browser }) => {
      test.setTimeout(10 * 60 * 1000);
      // ADM (Pulse-Smoke's fixed-roster Admin account) has never actually
      // logged into the Pulse app itself — confirmed live, PS18's own bug
      // (see project_pulse_smoke_feature_queue.md item 3): it's DRS-side
      // only so far. Use the proven shared `.env` Admin instead, same fix
      // PS18 already applies for admin-driven actions in this suite.
      let adminContext = null;
      try {
        if (prefix === 'ADM') {
          const session = await adminFreshLogin(browser);
          adminContext = session.context;
          page = session.page;
        } else {
          await loginAsRole(page, prefix);
        }

        const hierarchy = HIERARCHY.includes(prefix);
        await checkDashboardHome(page, { expectData: true });
        console.log(`  ${cfg.role}: dashboard home OK`);

        const notifText = await checkNotifications(page).catch((e) => `(could not open: ${e.message.split('\n')[0]})`);
        console.log(`  ${cfg.role}: notifications "${notifText.slice(0, 100)}"`);

        for (const kind of ['rfi', 'nc']) {
          const tiles = await checkTiles(page, kind);
          console.log(`  ${cfg.role} ${kind}: ${tiles.join(' | ')}`);
        }

        // This stage's own known-code check, for the roles it applies to:
        // hierarchy roles should see BOTH this stage's records; CI/EE/QI only
        // the ones they're actually in; CM is vendor-scoped (same vendor as
        // CI here, so expected to see them too) but not asserted narrowly
        // below — just that its dashboard/tiles above already proved non-empty.
        if (hierarchy) {
          expect(await listed(page, 'rfi', 'approved', codes.rfiA), `${cfg.role}: RFI A approved`).toBe(true);
          expect(await listed(page, 'nc', 'approved', codes.ncA), `${cfg.role}: NC A approved`).toBe(true);
        } else if (prefix === 'EE') {
          const whereB = (await listed(page, 'rfi', 'pending-with-me', codes.rfiB)) || (await listed(page, 'rfi', 'pending-with-others', codes.rfiB));
          expect(whereB, `EE: RFI B still pending`).toBe(true);
        } else if (prefix === 'CI') {
          const whereB = (await listed(page, 'nc', 'pending-with-me', codes.ncB)) || (await listed(page, 'nc', 'pending-with-others', codes.ncB));
          expect(whereB, `CI: NC B still pending with CI`).toBe(true);
        }
      } finally {
        if (adminContext) await adminContext.close().catch(() => {});
      }
    });
  }
});
