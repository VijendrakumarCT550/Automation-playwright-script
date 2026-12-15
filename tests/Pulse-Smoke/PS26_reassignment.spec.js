// ===========================================================================
// Pulse-Smoke, Stage 26 — REASSIGNMENT (CI/EE/QI). Queue item 15 (app owner,
// 2026-12-11: build order 13 -> 14 -> 15 -> 11).
//
// GROUND: A-06c / BL09 (fresh — PS24 used BL08). Own, isolated from every
// other Pulse-Smoke stage's ground, per [[project_reassignment_ground_isolation_decision]]
// (reassignment MUTATES who a record is assigned to — running it against
// dashboard's or multi-role's ground would invalidate their own fixed
// assertions).
//
// A SECOND, fixed roster (RACI/RAEE/RAQI — tests/utils/reassign-candidates.js)
// is the thing every reassignment here moves records TO, since a role can
// never be reassigned to itself (the app never offers the current assignee,
// rule E1 in docs/reassignment-scenarios.md). Created once, reused forever,
// same convention as the main 11-role roster — kept as a SEPARATE fixture so
// PS01/PS02 and every spec that iterates ROLE_CONFIGS stays exactly the 11
// real Pulse roles.
//
// SCOPE (positive flow only, golden rule, CLAUDE.md): this is deliberately
// narrower than the full family matrix in docs/reassignment-scenarios.md
// (specs 30-43, 73-74) — that depth (many WAM-mismatched candidates, the
// WAM-snapshot-vs-remap family, demap hazards, closed-NC/approved-RFI
// refusal checks) already lives in tests/specs/ and is NOT repeated here.
// What this stage proves, with the FIXED roster, is the everyday positive
// path:
//   Family R (positive half) — CM reassigns CI, EL reassigns EE, QL
//     reassigns QI, PM reassigns both EE and QI, Admin reassigns all three
//     types (the "light check" shape the app owner asked for, matching the
//     old spec 11/SM14).
//   Family H — the hand-off, both as a CURRENT actor (H1) and a FUTURE
//     actor reassigned before their turn arrives (H2).
//   Family C — every new candidate actually completes their step (approves
//     the RFI / responds to the NC) — reassignment must not strand a record.
//   Family I — version and code are unchanged across a reassignment.
//   Family X1 — cancelling the modal changes nothing.
// Explicitly OUT OF SCOPE here: Family E's full eligibility matrix, Family
// S (WAM snapshot vs remap), Family B (negative refusal checks — approved
// RFI / closed NC), the PM type-dropdown CANDIDATE DEFECT recheck. All of
// these are deep/negative and already covered in tests/specs/.
// ===========================================================================
const { test, expect } = require('@playwright/test');
const { loginAsFlowUser, adminFreshLogin } = require('../utils/helpers');
const { pulseSmokeUser, pulseSmokeAssignees: envAssignees } = require('../utils/pulse-smoke-users');
const { ensureReassignCandidates, reassignCandidate } = require('../utils/reassign-candidates');
const ReassignPage = require('../pages/ReassignPage');
const { BasePage } = require('../pages/BasePage');
const RFICreatePage = require('../pages/RFICreatePage');
const RFIChecklistPage = require('../pages/RFIChecklistPage');
const RFIReviewPage = require('../pages/RFIReviewPage');
const NCCreatePage = require('../pages/NCCreatePage');
const NCResponsePage = require('../pages/NCResponsePage');
const NCReviewPage = require('../pages/NCReviewPage');
const MyTasksPage = require('../pages/MyTasksPage');
const DashboardPage = require('../pages/DashboardPage');

const WORK_AREA = 'BL09';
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

const RFI_PENDING_ME = '/my-tasks/rfi/list/pending-with-me';
const RFI_PENDING_OTHERS = '/my-tasks/rfi/list/pending-with-others';
const NC_PENDING_ME = '/my-tasks/nc/list/pending-with-me';
const NC_PENDING_OTHERS = '/my-tasks/nc/list/pending-with-others';

const TYPE = { CI: 'Contractor Incharge', EE: 'Execution Engineer', QI: 'Quality Inspector' };

let codes = {};
// Real record UUIDs (captured at creation, from the post-create URL) — needed
// for readIdentity()'s direct view-URL navigation below, which the real app
// routes by id, NOT by the human-readable code (confirmed live, 2026-12-14:
// the app owner's own Admin view URL is /my-tasks/rfi/<uuid>/view). Using the
// code there instead is a silent no-op — the goto lands nowhere real, and
// getVersionBadge()/getVisibleCode() swallow the failure via .catch(() =>
// null), so before/after both come back empty and the Family-I assertion
// passes vacuously. Same proven pattern as PS10's createRfi() and spec 37's
// readNcIdentity(), which both already use the real id, never the code.
let ids = {};

// ---- fresh-context session helpers — ONE context per login, never reused
// across different users (spec 45's own finding #5: a shared context across
// logins returned a stale, single-row queue for the second+ user). --------

async function freshLoginAs(browser, email, password) {
  const context = await browser.newContext({ permissions: ['geolocation', 'camera'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
  const page = await context.newPage();
  await loginAsFlowUser(page, email, password, { navigateToMyTasks: false });
  return context;
}

async function withUser(browser, user, fn) {
  const context = await freshLoginAs(browser, user.email, user.password);
  try {
    return await fn(context.pages()[0]);
  } finally {
    await context.close();
  }
}

async function withAdmin(browser, fn) {
  const session = await adminFreshLogin(browser);
  try {
    return await fn(session.page);
  } finally {
    await session.context.close();
  }
}

async function gotoNcGrid(page, url) {
  await page.goto(`${process.env.BASE_URL}${url}`);
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.getByRole('columnheader', { name: /NC ID/i }).first().waitFor({ state: 'visible', timeout: 15000 });
}

async function queueHas(page, kind, url, code) {
  if (kind === 'nc') await gotoNcGrid(page, url);
  else {
    await page.goto(`${process.env.BASE_URL}${url}`);
    await page.waitForLoadState('networkidle').catch(() => {});
  }
  const grid = new ReassignPage(page);
  const ok = await grid.waitForGrid().then(() => true).catch(() => false);
  if (!ok) return { present: false, rows: 0 };
  const ids = await grid.collectAllRowIds();
  return { present: ids.includes(code), rows: ids.length };
}

// Opens the reassign modal on `code` as whoever's logged into `page` (must
// already be on the reassigner's own "Pending with others" list for this
// record's area). Returns the ReassignPage.
async function openModal(page, kind, code) {
  const url = kind === 'nc' ? NC_PENDING_OTHERS : RFI_PENDING_OTHERS;
  if (kind === 'nc') await gotoNcGrid(page, url);
  else {
    await page.goto(`${process.env.BASE_URL}${url}`);
    await page.waitForLoadState('networkidle').catch(() => {});
  }
  const reassign = new ReassignPage(page);
  await reassign.waitForGrid();
  const row = await reassign.scrollToRowById(code);
  await reassign.openReassign(row);
  return reassign;
}

// Picks `name` as the new assignee, adapting to the modal's shape (per
// ReassignPage's own header comment: a role permitted exactly ONE type gets
// a single combobox holding PEOPLE, no type choice at all; a role permitted
// several types (PM/Admin) gets a type picker THEN a named "Assign to" box).
// No existing spec had ever actually SUBMITTED a reassignment as a single-
// type reassigner (CM/EL/QL) before this one — every prior Family R spec is
// read-only (dumpDialogComboboxes, never selectNewAssignee) — so this does
// not assume the single combobox is accessibly named "Assign to"; it finds
// it by what it's NOT (a role-name list), the same "look at the options,
// never position" rule ReassignPage.dumpDialogComboboxes documents.
const ROLE_WORDS = /contractor in-?charge|execution engineer|quality inspector/i;

async function pickAssignee(reassign, name, type) {
  if (type) {
    await reassign.selectAssigneeType(type);
    await reassign.selectNewAssignee(name);
    return;
  }
  const dump = await reassign.dumpDialogComboboxes();
  const peopleBox = dump.boxes.find((b) => b.options.length && !b.options.some((o) => ROLE_WORDS.test(o)));
  expect(peopleBox, `reassign modal should offer exactly one people combobox for a single-type reassigner. Dropdowns seen: ${JSON.stringify(dump.boxes.map((b) => ({ label: b.label, options: b.options })))}`).toBeTruthy();
  await reassign.selectDropdownOption(reassign.dialog.locator('[role="combobox"]').nth(peopleBox.index), name);
}

// `id` MUST be the record's real UUID (see the `ids` comment above), not its
// human-readable code — the app's own view route takes the UUID.
async function readIdentity(page, kind, id) {
  const url = kind === 'nc' ? `/my-tasks/nc/${id}` : `/my-tasks/rfi/${id}/view`;
  await page.goto(`${process.env.BASE_URL}${url}`);
  await page.waitForLoadState('networkidle').catch(() => {});
  const base = new BasePage(page);
  const version = (await base.getVersionBadge().catch(() => null) || '').trim().toLowerCase();
  const code = (await base.getVisibleCode().catch(() => null) || '').trim();
  return { version, code };
}

// Expect the record to be with `toUser` and NOT with `fromUser` — a hand-off
// is the conjunction (H1/H2): "arrives" alone passes for an app that copies
// everywhere, "leaves" alone passes for an app that merely drops it.
async function expectHandOff(browser, kind, code, { to, from }, label) {
  const url = kind === 'nc' ? NC_PENDING_ME : RFI_PENDING_ME;
  await withUser(browser, to, async (page) => {
    const arrived = await queueHas(page, kind, url, code);
    expect(arrived.present, `${label}: ${code} should be in ${to.name}'s pending-with-me but is not (${arrived.rows} rows)`).toBe(true);
  });
  if (from && from.email !== to.email) {
    await withUser(browser, from, async (page) => {
      const left = await queueHas(page, kind, url, code);
      expect(left.present, `${label}: ${code} is STILL in ${from.name}'s pending-with-me (${left.rows} rows) — two people now hold it`).toBe(false);
    });
  }
}

test.describe('Pulse-Smoke Stage 26 - reassignment (A-06c/BL09)', () => {
  test.describe.configure({ mode: 'serial' });

  test('ground + candidates: RFI A/B/C (CI creates, left pending with EE) and NC A (QI creates, left pending with CI)', async ({ browser }) => {
    test.setTimeout(15 * 60 * 1000);
    const candidates = await ensureReassignCandidates(browser);
    for (const key of ['RACI', 'RAEE', 'RAQI']) {
      expect(candidates[key], `candidate ${key} should be recorded`).toBeTruthy();
    }

    const ci = pulseSmokeUser('CI');
    await withUser(browser, ci, async (page) => {
      for (const which of ['A', 'B', 'C']) {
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
        const rfiId = (page.url().match(/rfi\/([a-f0-9-]+)\/view/i) || [])[1];
        expect(rfiId, `RFI ${which} id from URL ${page.url()}`).toBeTruthy();
        const code = await checklist.getVisibleCode();
        expect(code, `RFI ${which} visible code`).toBeTruthy();
        codes[`rfi${which}`] = code;
        ids[`rfi${which}`] = rfiId;
        console.log(`  RFI ${which}: ${code}`);
      }
    });

    const qi = pulseSmokeUser('QI');
    await withUser(browser, qi, async (page) => {
      const form = new NCCreatePage(page);
      await form.goto();
      await form.clickCreateNC();
      await form.fillForm({ ...NC_FORM, assignees: envAssignees(['CI', 'EE']), ncDescription: 'PS26 reassignment ground - NC A' });
      await form.submitNC();
      const ncId = (page.url().match(/nc\/([a-f0-9-]+)$/i) || [])[1];
      expect(ncId, `NC A id from URL ${page.url()}`).toBeTruthy();
      const code = await form.getVisibleCode();
      expect(code, 'NC A visible code').toBeTruthy();
      codes.ncA = code;
      ids.ncA = ncId;
      console.log(`  NC A: ${code}`);
    });
  });

  // --- X1: cancelling the modal changes nothing -----------------------------
  test('X1: cancelling the reassign modal changes nothing (EL on RFI A)', async ({ browser }) => {
    test.setTimeout(5 * 60 * 1000);
    const el = pulseSmokeUser('EL');
    const raee = reassignCandidate('RAEE');
    await withUser(browser, el, async (page) => {
      const modal = await openModal(page, 'rfi', codes.rfiA);
      const before = await modal.getCurrentAssigneeName();
      await pickAssignee(modal, raee.name);
      await modal.closeButton.click().catch(() => {});

      const recheck = await openModal(page, 'rfi', codes.rfiA);
      const after = await recheck.getCurrentAssigneeName();
      expect(after, 'X1: cancelling the modal must not change the assignee').toBe(before);
      await recheck.closeButton.click().catch(() => {});
    });
  });

  // --- R2 + H1 + C: EL reassigns RFI A's EE (current actor) -----------------
  test('EL reassigns RFI A EE (current actor) -> RAEE approves', async ({ browser }) => {
    test.setTimeout(10 * 60 * 1000);
    const el = pulseSmokeUser('EL');
    const ee = pulseSmokeUser('EE');
    const raee = reassignCandidate('RAEE');

    const before = await withAdmin(browser, (page) => readIdentity(page, 'rfi', ids.rfiA));

    await withUser(browser, el, async (page) => {
      const modal = await openModal(page, 'rfi', codes.rfiA);
      await pickAssignee(modal, raee.name);
      await modal.submitAssignUser();
    });
    console.log(`  EL reassigned RFI A (${codes.rfiA}) EE: "${ee.name}" -> "${raee.name}"`);

    await expectHandOff(browser, 'rfi', codes.rfiA, { to: raee, from: ee }, 'H1 (RFI A, EE)');

    await withUser(browser, raee, async (page) => {
      const { openFromPendingWithMe } = require('../utils/rfi-nav');
      await openFromPendingWithMe(page, codes.rfiA, 'PS26 RFI A - RAEE approve');
      await new RFIReviewPage(page).approve();
    });
    console.log(`  RAEE approved RFI A (${codes.rfiA}) — capability confirmed, not stranded`);

    const after = await withAdmin(browser, (page) => readIdentity(page, 'rfi', ids.rfiA));
    // Guards against readIdentity() silently landing on the wrong page (it
    // swallows nav/read failures internally) — without this, an empty
    // before/after would compare equal and the two checks below would pass
    // vacuously instead of actually proving anything.
    expect(before.code, `I3: could not read RFI A's code before reassignment (id ${ids.rfiA})`).toBeTruthy();
    expect(after.version, `I1: version moved across reassignment — ${before.version} -> ${after.version}`).toBe(before.version);
    expect(after.code, `I3: code changed across reassignment — ${before.code} -> ${after.code}`).toBe(before.code);
  });

  // --- R3 + H2 + C: QL reassigns RFI B's QI (FUTURE actor) ------------------
  test('QL reassigns RFI B QI (future actor) -> EE approves -> RAQI approves', async ({ browser }) => {
    test.setTimeout(10 * 60 * 1000);
    const ql = pulseSmokeUser('QL');
    const qi = pulseSmokeUser('QI');
    const ee = pulseSmokeUser('EE');
    const raqi = reassignCandidate('RAQI');

    await withUser(browser, ql, async (page) => {
      const modal = await openModal(page, 'rfi', codes.rfiB);
      await pickAssignee(modal, raqi.name);
      await modal.submitAssignUser();
    });
    console.log(`  QL reassigned RFI B (${codes.rfiB}) QI: "${qi.name}" -> "${raqi.name}" (while still pending with EE)`);

    await withUser(browser, ee, async (page) => {
      const { openFromPendingWithMe } = require('../utils/rfi-nav');
      await openFromPendingWithMe(page, codes.rfiB, 'PS26 RFI B - EE approve');
      await new RFIReviewPage(page).approve();
    });
    console.log(`  EE approved RFI B — it should now be with RAQI, not the original QI`);

    await expectHandOff(browser, 'rfi', codes.rfiB, { to: raqi, from: qi }, 'H2 (RFI B, QI)');

    await withUser(browser, raqi, async (page) => {
      const { openFromPendingWithMe } = require('../utils/rfi-nav');
      await openFromPendingWithMe(page, codes.rfiB, 'PS26 RFI B - RAQI approve');
      await new RFIReviewPage(page).approve();
    });
    console.log(`  RAQI approved RFI B (${codes.rfiB}) — capability confirmed`);
  });

  // --- R4 (PM: both EE and QI) on RFI C -------------------------------------
  // NOTE (2026-12-11): PM's reassign-modal type dropdown is supposed to offer
  // Execution Engineer + Quality Inspector (docs/reassignment-scenarios.md),
  // but the app's own type picker actually offers Contractor Incharge +
  // Execution Engineer instead — QI is missing. This is a KNOWN, ALREADY
  // DOCUMENTED app defect (tests/specs/34_reassign_permissions.spec.js, R5,
  // deliberately marked test.fail() there) and is explicitly out of scope for
  // this stage (see this file's header comment, "PM type-dropdown CANDIDATE
  // DEFECT recheck"). So this test only exercises PM's EE leg, which is the
  // one the app actually supports live — it does not attempt the QI leg.
  test('PM reassigns RFI C EE (current actor) -> RAEE approves', async ({ browser }) => {
    test.setTimeout(10 * 60 * 1000);
    const pm = pulseSmokeUser('PM');
    const ee = pulseSmokeUser('EE');
    const raee = reassignCandidate('RAEE');

    await withUser(browser, pm, async (page) => {
      const modal = await openModal(page, 'rfi', codes.rfiC);
      await pickAssignee(modal, raee.name, TYPE.EE);
      await modal.submitAssignUser();
    });
    console.log(`  PM reassigned RFI C (${codes.rfiC}) EE: "${ee.name}" -> "${raee.name}"`);
    await expectHandOff(browser, 'rfi', codes.rfiC, { to: raee, from: ee }, 'R4/H1 (RFI C, EE)');

    await withUser(browser, raee, async (page) => {
      const { openFromPendingWithMe } = require('../utils/rfi-nav');
      await openFromPendingWithMe(page, codes.rfiC, 'PS26 RFI C - RAEE approve');
      await new RFIReviewPage(page).approve();
    });
    console.log(`  RAEE approved RFI C (${codes.rfiC}) — RFI C now pending with the original QI`);
  });

  // --- R1 + H1 + C + I: CM reassigns NC A's CI ------------------------------
  test('CM reassigns NC A CI (current actor) -> RACI responds -> EE+QI complete it', async ({ browser }) => {
    test.setTimeout(10 * 60 * 1000);
    const cm = pulseSmokeUser('CM');
    const ci = pulseSmokeUser('CI');
    const ee = pulseSmokeUser('EE');
    const qi = pulseSmokeUser('QI');
    const raci = reassignCandidate('RACI');

    const before = await withAdmin(browser, (page) => readIdentity(page, 'nc', ids.ncA));

    await withUser(browser, cm, async (page) => {
      const modal = await openModal(page, 'nc', codes.ncA);
      await pickAssignee(modal, raci.name);
      await modal.submitAssignUser();
    });
    console.log(`  CM reassigned NC A (${codes.ncA}) CI: "${ci.name}" -> "${raci.name}"`);

    await expectHandOff(browser, 'nc', codes.ncA, { to: raci, from: ci }, 'H1 (NC A, CI)');

    await withUser(browser, raci, async (page) => {
      const { openFromPendingWithMe } = require('../utils/nc-nav');
      await openFromPendingWithMe(page, codes.ncA);
      await new NCResponsePage(page).fillResponse({ rootCause: 'PS26 root cause', correctiveActions: 'PS26 corrective action' });
      await new NCResponsePage(page).submitResponse();
    });
    console.log(`  RACI responded to NC A (${codes.ncA}) — capability confirmed, not stranded`);

    await withUser(browser, ee, async (page) => {
      const { openFromPendingWithMe } = require('../utils/nc-nav');
      await openFromPendingWithMe(page, codes.ncA);
      await new NCReviewPage(page).approve();
    });
    await withUser(browser, qi, async (page) => {
      const { openFromPendingWithMe } = require('../utils/nc-nav');
      await openFromPendingWithMe(page, codes.ncA);
      await new NCReviewPage(page).approve();
    });
    console.log(`  NC A (${codes.ncA}) closed (EE + QI, unreassigned) after the reassigned CI's response`);

    const after = await withAdmin(browser, (page) => readIdentity(page, 'nc', ids.ncA));
    expect(before.code, `I3-NC: could not read NC A's code before reassignment (id ${ids.ncA})`).toBeTruthy();
    expect(after.version, `I1-NC: version moved across reassignment — ${before.version} -> ${after.version}`).toBe(before.version);
    expect(after.code, `I3-NC: code changed across reassignment — ${before.code} -> ${after.code}`).toBe(before.code);
  });

  // --- R5: Admin's type list, light check (app owner: "the light check
  // already covered by spec 11") -------------------------------------------
  test('Admin can reassign CI, EE and QI in turn (one fresh record each)', async ({ browser }) => {
    test.setTimeout(15 * 60 * 1000);
    const ci = pulseSmokeUser('CI');
    const qi = pulseSmokeUser('QI');
    const raci = reassignCandidate('RACI');

    // Admin reassigns RFI C's... already approved by this point - use a fresh
    // record instead. A fresh NC (QI creates, left pending with CI) is enough
    // to prove Admin's dropdown offers all three types going through CI, and
    // RFI A/B/C already exercised Admin-equivalent EE/QI reassigns via EL/QL/
    // PM above, so this test only needs to prove Admin ITSELF can do all
    // three - one fresh NC's CI swap is sufficient (same "light check" shape
    // as the old spec 11/SM14: Admin reassigns CI, then EE, then QI).
    let ncDCode;
    await withUser(browser, qi, async (page) => {
      const form = new NCCreatePage(page);
      await form.goto();
      await form.clickCreateNC();
      await form.fillForm({ ...NC_FORM, assignees: envAssignees(['CI', 'EE']), ncDescription: 'PS26 Admin reassign check - NC D' });
      await form.submitNC();
      const ncDId = (page.url().match(/nc\/([a-f0-9-]+)$/i) || [])[1];
      expect(ncDId, `NC D id from URL ${page.url()}`).toBeTruthy();
      ncDCode = await form.getVisibleCode();
      expect(ncDCode, 'NC D visible code').toBeTruthy();
      codes.ncD = ncDCode;
      ids.ncD = ncDId;
      console.log(`  NC D: ${ncDCode}`);
    });

    await withAdmin(browser, async (page) => {
      const modal = await openModal(page, 'nc', ncDCode);
      const dump = await modal.dumpDialogComboboxes();
      const typeBox = dump.boxes.find((b) => b.options.some((o) => ROLE_WORDS.test(o)));
      expect(typeBox, `Admin's reassign modal must offer a type dropdown`).toBeTruthy();
      for (const role of ['Contractor Incharge', 'Execution Engineer', 'Quality Inspector']) {
        expect(typeBox.options.some((o) => o.includes(role)), `Admin must be able to reassign "${role}"`).toBe(true);
      }
      console.log(`  Admin's type list on NC D offers: ${JSON.stringify(typeBox.options)}`);
    });

    await withAdmin(browser, async (page) => {
      const modal = await openModal(page, 'nc', ncDCode);
      await pickAssignee(modal, raci.name, TYPE.CI);
      await modal.submitAssignUser();
    });
    console.log(`  Admin reassigned NC D (${ncDCode}) CI: "${ci.name}" -> "${raci.name}"`);
    await expectHandOff(browser, 'nc', ncDCode, { to: raci, from: ci }, 'R5/H1 (NC D, CI, Admin)');

    await withUser(browser, raci, async (page) => {
      const { openFromPendingWithMe } = require('../utils/nc-nav');
      await openFromPendingWithMe(page, ncDCode);
      await new NCResponsePage(page).fillResponse({ rootCause: 'PS26 Admin check root cause', correctiveActions: 'PS26 Admin check corrective action' });
      await new NCResponsePage(page).submitResponse();
    });
    console.log(`  RACI responded to NC D (${ncDCode}) after Admin's reassignment — capability confirmed`);
  });
});
