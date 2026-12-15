const { test, expect } = require('@playwright/test');
const { getProfile } = require('../config/projects');
const {
  fleetFor, PROJECTS, CROSS_CI_WIND_GROUND, CROSS_CI_WIND_CHECKPOINT,
} = require('../utils/reassign-fleet');
const { createSessionFactory } = require('../utils/reassign-session');
const { fillPageOne } = require('../utils/rfi-dependency-flow');
const RFIChecklistPage = require('../pages/RFIChecklistPage');
const RFIReviewPage = require('../pages/RFIReviewPage');
const ReassignPage = require('../pages/ReassignPage');
const { BasePage } = require('../pages/BasePage');
const { openUserManagement, isMapped } = require('../utils/drs-wam');

// ===========================================================================
// A USER MAPPED ACROSS BOTH PROJECT TYPES — app owner, 2026-11-25: "person
// having mapping in different project types also able to submit/review
// request." NEW, not a redesign of an old spec.
// ===========================================================================
// 41/44/46/47/etc. all prove reassignment WITHIN one project type, with two
// separate candidates per role per project. This spec asks the orthogonal
// question: can ONE identity, mapped to BOTH Solar and Wind at once
// (reassign-fleet.js's crossList(), built by 40's second test), create and
// review on either ground without the two mappings interfering?
//
// CROSS_CI creates a real RFI on Solar ground, and CROSS_EE/CROSS_QI drive it
// all the way to Approved — the same two reviewer identities that are ALSO
// mapped to Wind, proving a cross-mapped trio can complete a flow on one
// project type with no interference from their other mapping.
//
// WHY ALL THE WAY TO APPROVED, not just "arrived": the app owner's own framing
// is "reassigned Request are properly getting approved / completed no user is
// getting stuck" — for a cross-mapped user the risk is a project-type mismatch
// silently stalling the record at EE or QI, not just a wrong landing queue.
//
// WIND HAS NO LIVE-FLOW TEST HERE — ground, not scope. CROSS_CI's Wind ground
// (CROSS_CI_WIND_GROUND, WTG-Khavda/KH 52, the only Khavda area confirmed to
// carry a CHOUHAN Service Order — CI is vendor-bound, so it needs a Chouhan-
// mapped location, not PROJECTS.wind's GODARA one) has exactly ONE Work
// Section for the whole area, and it was burned by two earlier failed setup
// attempts (selecting a Work Section, even without submitting, permanently
// consumes it). Finding a second Chouhan-mapped Khavda area would cost real
// exploration time flagged as scarce (feedback_wind_ground_minimal_cross_
// project.md). The Wind check below instead confirms the MAPPING itself
// (CROSS_CI/EE/QI really are WAM-mapped at WTG-Khavda) without creating a new
// record — proving the cross-project setup exists, short of driving a live
// Wind flow through it.
//
// Usage:
//   $env:PULSE_ENV="dev"; $env:DRS_ENV="dev"
//   npx playwright test tests/specs/73_reassign_cross_project_user.spec.js --project=chromium --workers=1
// ===========================================================================
test.describe.configure({ mode: 'serial' });

const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;
const RFI_APPROVED = '/my-tasks/rfi/list/approved';

let sessions, fleet, ci, ee, qi;
const findings = [];
function note(msg) { findings.push(msg); console.log(`  ${msg}`); }

// Solar uses the proven profile checkpoint chain; Wind (CI's own ground) uses
// the fixed, no-predecessor checkpoint CROSS_CI_WIND_GROUND's comment names.
function baseDataFor(project) {
  if (project === 'wind') {
    const g = CROSS_CI_WIND_GROUND;
    const cp = CROSS_CI_WIND_CHECKPOINT;
    return {
      data: {
        workLocation: g.workLocation,
        workArea: g.workArea,
        package: g.package,
        subPackage: cp.subPackage,
        activity: cp.activity,
        subActivity: cp.subActivity,
        rfiQuantity: null,
        unit: null,
        subContractor: null,
        assignees: { EE: ee.name, QI: qi.name },
      },
      checkpoint: { name: cp.checkpoint, checklist: cp.checklist },
      workSection: g.workArea, // wind: one Work Section per Work Area, named after it
      expectObservations: cp.expectObservations,
    };
  }

  const profile = getProfile(PROJECTS.solar.profileKey);
  const ground = PROJECTS.solar;
  const cp = profile.rfi.checkpointChain[0];
  return {
    data: {
      workLocation: ground.workLocation,
      workArea: ground.workArea,
      package: ground.package,
      subPackage: cp.subPackage || profile.rfi.subPackage,
      activity: cp.activity || profile.rfi.activity,
      subActivity: cp.subActivity,
      rfiQuantity: profile.rfi.rfiQuantity,
      unit: profile.rfi.unit,
      subContractor: profile.rfi.subContractor,
      assignees: { EE: ee.name, QI: qi.name },
    },
    checkpoint: { name: cp.checkpoint, checklist: cp.checklist },
    workSection: profile.workSectionGranularity === 'one-per-work-area' ? ground.workArea : null,
    expectObservations: true,
  };
}

async function raiseAsCi(project) {
  const page = await sessions.actAs(ci.email, PASSWORD);
  const { data, checkpoint, workSection, expectObservations } = baseDataFor(project);
  const { rfiCreate } = await fillPageOne(page, data, checkpoint, workSection);
  const outcome = await rfiCreate.clickProceedAndCheckOutcome();
  expect(outcome.proceeded, `CROSS_CI could not raise an RFI on ${project} ground: ${outcome.toastText}`).toBeTruthy();

  const checklist = new RFIChecklistPage(page);
  if (expectObservations !== false) {
    await checklist.fillAllObservations('OK - cross-project user flow', true);
    await checklist.attachRequiredDocument().catch(() => {});
  }
  await checklist.submitRFI();
  const match = page.url().match(/\/rfi\/([a-f0-9-]+)\/view/i);
  expect(match, `${project}: no /view URL after submitting — got ${page.url()}`).toBeTruthy();
  const code = await new BasePage(page).getVisibleCode();
  expect(code, `${project}: the new RFI needs a real visible code`).toBeTruthy();
  note(`${project}: CROSS_CI (${ci.name}) raised ${code} (${match[1]})`);
  return { id: match[1], code };
}

async function approvedListHas(code) {
  const page = sessions.current();
  await page.goto(`${process.env.BASE_URL}${RFI_APPROVED}`);
  await page.waitForLoadState('networkidle').catch(() => {});
  const grid = new ReassignPage(page);
  const ok = await grid.waitForGrid().then(() => true).catch(() => false);
  if (!ok) return false;
  await grid.waitForGridToSettle().catch(() => {});
  const ids = await grid.collectAllRowIds();
  return ids.includes(code);
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(10 * 60 * 1000);
  expect(PASSWORD, 'BULK_USER_DEFAULT_PASSWORD must be set in .env').toBeTruthy();
  fleet = fleetFor();
  ci = fleet.CROSS_CI;
  ee = fleet.CROSS_EE;
  qi = fleet.CROSS_QI;
  expect(
    ci && ee && qi && ci.email && ee.email && qi.email,
    'CROSS_CI, CROSS_EE and CROSS_QI must all be in the fleet — run spec 40 first (the cross-project test).'
  ).toBeTruthy();
  sessions = createSessionFactory(browser, { log: () => {} });
  console.log(
    `\n=== A user mapped across Solar AND Wind, on ${process.env.BASE_URL} ===\n` +
    `    CI=${ci.name}  EE=${ee.name}  QI=${qi.name}\n`
  );
});

test.afterAll(async () => {
  console.log('\n--- cross-project findings ---');
  for (const f of findings) console.log(`  ${f}`);
  if (sessions) await sessions.close();
});

test('cross-project (solar): CI creates, EE and QI (both cross-mapped) approve it to completion', async () => {
  test.setTimeout(30 * 60 * 1000);

  const { id, code } = await raiseAsCi('solar');

  const eePage = await sessions.actAs(ee.email, PASSWORD);
  await eePage.goto(`${process.env.BASE_URL}/my-tasks/rfi/${id}/view`);
  await eePage.waitForLoadState('networkidle').catch(() => {});
  const eeReview = new RFIReviewPage(eePage);
  await eeReview.expandAllChecklist().catch(() => {});
  await eeReview.approve();
  note(`solar: CROSS_EE (${ee.name}) approved ${code}`);

  const qiPage = await sessions.actAs(qi.email, PASSWORD);
  await qiPage.goto(`${process.env.BASE_URL}/my-tasks/rfi/${id}/view`);
  await qiPage.waitForLoadState('networkidle').catch(() => {});
  const qiReview = new RFIReviewPage(qiPage);
  await qiReview.expandAllChecklist().catch(() => {});
  await qiReview.approve();
  note(`solar: CROSS_QI (${qi.name}) approved ${code}`);

  await sessions.actAsAdmin();
  const approved = await approvedListHas(code);
  expect(
    approved,
    `solar: ${code} did not reach the Approved list after both cross-mapped reviewers approved — ` +
    `it is stuck somewhere.`
  ).toBeTruthy();
  note(`solar: PASS — ${code} reached Approved, driven entirely by the cross-project user trio`);
});

test('cross-project (wind): CI, EE and QI are all WAM-mapped at WTG-Khavda', async ({ browser }) => {
  test.setTimeout(10 * 60 * 1000);
  const place = {
    cluster: CROSS_CI_WIND_GROUND.cluster, site: CROSS_CI_WIND_GROUND.site, workLocation: CROSS_CI_WIND_GROUND.workLocation,
  };
  const { context, ua } = await openUserManagement(browser);
  try {
    for (const [member, role] of [[ci, 'Contractor Incharge'], [ee, 'Execution Engineer'], [qi, 'Quality Inspector']]) {
      const mapped = await isMapped(ua, { ...member, role }, place);
      expect(mapped, `wind: ${member.name} (${role}) should be WAM-mapped at WTG-Khavda`).toBe(true);
      note(`wind: ${member.name} (${role}) confirmed mapped at WTG-Khavda`);
    }
  } finally {
    await context.close();
  }
});
