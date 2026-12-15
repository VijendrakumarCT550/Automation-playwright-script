// ONE PERSON, SEVERAL PULSE ROLES - the Pulse side of spec 74.
// docs/cr-drs-user-management-and-assignment-model.md §7; fixture
// tests/fixtures/drs/multi-role-users.json (`seed`, `hierarchy`).
//
// Switching role (measured live 2026-11-04, inspection/00_inspect_multi_role_switch):
// a user holding 2+ roles has a header button "Switch role" showing the
// current role; it opens a menu with one `menuitem` per role, and picking one
// POSTs /api/v1/auth/switch-role and reloads the app in that role. A fresh
// login lands on the user's first role (Admin for the AGEL user).
//
// Seeding: each record (RFI on rfiWorkArea, NC on ncWorkArea) is a list of
// steps by actor - CI / EE / QI - run in ROUNDS: every round takes each
// record's next step and runs them grouped by person and role, so a person
// logs in once (one session per person, kept open) and switches role only
// when the next group needs another role. The same person is EE in one pair
// and QI in the other ('split across records'), so they switch between them.
const { expect } = require('@playwright/test');
const { pulseLogin } = require('./drs-wam');
const { createData, createRfiWithAssignees, createNcWithAssignees, readRecordCode } = require('./create-data');
const DashboardPage = require('../pages/DashboardPage');
const NCListPage = require('../pages/NCListPage');
const RFIListPage = require('../pages/RFIListPage');
const RFICreatePage = require('../pages/RFICreatePage');
const RFIChecklistPage = require('../pages/RFIChecklistPage');
const DashboardFilterPage = require('../pages/DashboardFilterPage');
const RFIReviewPage = require('../pages/RFIReviewPage');
const NCReviewPage = require('../pages/NCReviewPage');
const NCResponsePage = require('../pages/NCResponsePage');
const ReassignPage = require('../pages/ReassignPage');

const ROLE = { CI: 'Contractor Incharge', EE: 'Execution Engineer', QI: 'Quality Inspector' };

// ---- Sessions and role switching ------------------------------------------

// One Pulse session per person, opened on first use and kept for the run.
class Sessions {
  constructor(browser, contextOptions = {}) { this.browser = browser; this.contextOptions = contextOptions; this.open = new Map(); }

  async page(user) {
    if (!this.open.has(user.email)) {
      const session = await pulseLogin(this.browser, user, this.contextOptions);
      expect(session.access, `${user.name} should get into Pulse (holds roles at A-06c)`).toBe(true);
      this.open.set(user.email, session);
    }
    return this.open.get(user.email).page;
  }

  async closeAll() {
    for (const { context } of this.open.values()) await context.close().catch(() => {});
    this.open.clear();
  }
}

const switchButton = (page) => page.getByRole('button', { name: 'Switch role' });

async function currentRole(page) {
  await switchButton(page).waitFor({ state: 'visible', timeout: 60000 });
  return (await switchButton(page).innerText()).trim();
}

// The roles listed under "Switch role" (menu opened, read, closed).
async function listedRoles(page) {
  await currentRole(page);
  await switchButton(page).click();
  const items = page.locator('[role="menuitem"]:visible');
  await items.first().waitFor({ state: 'visible', timeout: 15000 });
  const roles = (await items.allInnerTexts()).map((t) => t.trim()).filter(Boolean);
  await page.keyboard.press('Escape').catch(() => {});
  return roles;
}

// Makes `role` the current one (no-op when it already is), proven by the
// switch-role call succeeding and the header showing the role.
async function switchRole(page, role) {
  if ((await currentRole(page)) === role) return false;
  await switchButton(page).click();
  // CSS, not getByRole: an open menu hides the rest of the page from the
  // accessibility tree, and the menu sits in a portal.
  const item = page.locator('[role="menuitem"]:visible').filter({ hasText: new RegExp(`^\\s*${role}\\s*$`) }).first();
  await item.waitFor({ state: 'visible', timeout: 15000 });
  const call = page.waitForResponse((r) => /\/api\/v1\/auth\/switch-role/.test(r.url()) && r.request().method() === 'POST', { timeout: 60000 });
  await item.click();
  const res = await call;
  expect(res.status(), `switch-role to ${role}`).toBeLessThan(400);
  await expect(switchButton(page), `the header should show ${role} after switching`).toHaveText(new RegExp(`^\\s*${role}\\s*$`), { timeout: 60000 });
  await new DashboardPage(page).waitForContentOnly().catch(() => {});
  return true;
}

// ---- Records and their steps ------------------------------------------------

// Every record the seed describes: { key, kind, stage, pair, ends, ci, ee, qi, steps, id, code }.
function planRecords(seed, users) {
  const records = [];
  for (const kind of ['rfi', 'nc']) {
    for (const [pair, who] of Object.entries(seed.pairs)) {
      for (const [stage, s] of Object.entries(seed.stages)) {
        // RFI: the CI raises it. NC: the pair's QI raises it, the CI responds.
        const opening = kind === 'rfi' ? ['CI:create'] : ['QI:create', 'CI:respond'];
        // On an NC the CI's resubmit IS a new response.
        const steps = [...opening, ...s.steps.map((st) => (kind === 'nc' ? st.replace('CI:resubmit', 'CI:respond') : st))];
        records.push({
          key: `${kind.toUpperCase()} ${stage} (${pair})`, kind, stage, pair, ends: s.ends,
          ci: users[seed.ci], ee: users[who.EE], qi: users[who.QI],
          steps, done: 0, id: null, code: null,
        });
      }
    }
  }
  return records;
}

// Opens a record from its "Pending with me" LIST, reached by URL and proven by
// the grid's ID header - never by clicking through My Tasks. Two traps the
// shared navigators (rfi-nav / nc-nav) hit with a multi-role user (spec 74,
// 2026-11-04):
//   * nc-nav's NC-tab locator, `button:has-text("NC")`, is a case-insensitive
//     substring match; for a multi-role CI the first such button is the
//     header's "Switch role" (Contractor I-nc-harge), so it opened the role
//     menu and read the RFI grid (runs 1 and 3; linked-nc-flow.js documents the
//     same trap; NCTasksPage itself left unchanged);
//   * goToMyTasks does not move a page already under /my-tasks/..., so after
//     an NC step rfi-nav's "Pending with me" click hit the NC list's own tab
//     and never reached the RFI list (run 4).
async function openFromList(page, kind, code) {
  const List = kind === 'nc' ? NCListPage : RFIListPage;
  const header = kind === 'nc' ? /NC ID/i : /RFI ID/i;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    await new DashboardPage(page).goToDashboard().catch(() => {});
    await page.goto(`${process.env.BASE_URL}/my-tasks/${kind}/list/pending-with-me`);
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.getByRole('columnheader', { name: header }).first().waitFor({ state: 'visible', timeout: 30000 });
    const list = new List(page);
    await list.waitForGrid();
    if (await list.openRowByCode(code).then(() => true).catch(() => false)) return;
    console.log(`  [observe] ${code} not openable from ${kind.toUpperCase()} Pending with me (attempt ${attempt}) - reloading`);
    await page.waitForTimeout(15000);
  }
  throw new Error(`${code} never became openable from the ${kind.toUpperCase()} "Pending with me" list`);
}
const openNc = (page, code) => openFromList(page, 'nc', code);
const openRfi = (page, code) => openFromList(page, 'rfi', code);

// The CI's resubmit after a Page-1 rejection (the steps of rfi-flow-turns'
// resubmitRfi, opened through openRfi above). Returns the new record's id:
// a resubmit creates a new child record.
async function resubmitRfiFromList(page, code) {
  await openRfi(page, code);
  if (!page.url().includes('/re-submit')) {
    const resubmit = page.getByRole('button', { name: /resubmit|edit/i }).first();
    await resubmit.waitFor({ state: 'visible', timeout: 15000 });
    await resubmit.click();
    await page.waitForLoadState('networkidle');
  }
  const form = new RFICreatePage(page);
  expect(await form.isFirstPageLocked(), `${code}: Page 1 should be editable after a Page-1 rejection`).toBe(false);
  await form.clickProceed();
  const checklist = new RFIChecklistPage(page);
  await checklist.fillAllObservations('OK - as per standard', true);
  await checklist.submitRFI();
  const id = (page.url().match(/rfi\/([a-f0-9-]+)\/view/i) || [])[1];
  if (!id) throw new Error(`Could not read the new RFI id after resubmitting ${code} (url ${page.url()})`);
  return id;
}

const nextStep = (r) => (r.done < r.steps.length ? r.steps[r.done] : null);
const actorOf = (r, actor) => ({ CI: r.ci, EE: r.ee, QI: r.qi })[actor];

async function runStep(page, r, actor, action, data, seed) {
  const note = `Automated ${actor} ${action} - spec 74 ${r.key}`;
  if (r.kind === 'rfi') {
    if (action === 'create') {
      const made = await createRfiWithAssignees(page, {
        form: { ...data.rfi.form, workLocation: seed.workLocation, workArea: seed.rfiWorkArea },
        assignees: { EE: r.ee.name, QI: r.qi.name },
      }, { role: ROLE.CI });
      r.id = made.id;
      r.code = await readRecordCode(page, 'rfi', made.id, made.code);
      return;
    }
    if (action === 'resubmit') {
      const newRfiId = await resubmitRfiFromList(page, r.code);
      r.id = newRfiId;
      r.code = await readRecordCode(page, 'rfi', newRfiId);
      return;
    }
    await openRfi(page, r.code);
    const review = new RFIReviewPage(page);
    await review.expandAllChecklist();
    if (action === 'approve') await review.approve();
    else await review.rejectFromFirstPage(note);
    return;
  }
  // NC
  if (action === 'create') {
    const made = await createNcWithAssignees(page, {
      form: { ...data.nc.form, workLocation: seed.workLocation, workArea: seed.ncWorkArea },
    }, { creator: 'QI', assignees: { CI: r.ci.name, EE: r.ee.name } }, { role: ROLE.QI });
    r.id = made.id;
    r.code = await readRecordCode(page, 'nc', made.id, made.code);
    return;
  }
  await openNc(page, r.code);
  if (action === 'respond') {
    const response = new NCResponsePage(page);
    await response.fillResponse({ rootCause: `${note} (root cause)`, correctiveActions: `${note} (corrective actions)` });
    await response.submitResponse();
    return;
  }
  const review = new NCReviewPage(page);
  if (action === 'approve') await review.approve();
  else await review.reject(note);
}

// Runs every record to its last step, round by round. Returns the records.
async function seedRecords(sessions, records, seed, { log = console.log } = {}) {
  const data = createData();
  for (let round = 1; records.some(nextStep); round += 1) {
    expect(round, 'seeding should finish within 12 rounds').toBeLessThanOrEqual(12);
    const groups = new Map(); // "email|role" -> { user, role, items: [{ r, actor, action }] }
    for (const r of records) {
      const step = nextStep(r);
      if (!step) continue;
      const [actor, action] = step.split(':');
      const user = actorOf(r, actor);
      const k = `${user.email}|${ROLE[actor]}`;
      if (!groups.has(k)) groups.set(k, { user, role: ROLE[actor], items: [] });
      groups.get(k).items.push({ r, actor, action });
    }
    log(`  round ${round}: ${[...groups.values()].map((g) => `${g.user.name} as ${g.role} x${g.items.length}`).join('; ')}`);
    for (const g of groups.values()) {
      const page = await sessions.page(g.user);
      await switchRole(page, g.role);
      for (const { r, actor, action } of g.items) {
        await runStep(page, r, actor, action, data, seed);
        r.done += 1;
        log(`    ${r.key}: ${actor} ${action} -> ${r.code}`);
      }
    }
  }
  return records;
}

// ---- What a role sees -------------------------------------------------------

const LIST = { pending: 'pending-with-me', approved: 'approved' };

// Record codes in one of My Tasks' lists for the current role.
async function readList(page, kind, list) {
  await new DashboardPage(page).goToDashboard().catch(() => {});
  await page.goto(`${process.env.BASE_URL}/my-tasks/${kind}/list/${LIST[list]}`);
  await page.waitForLoadState('networkidle').catch(() => {});
  if (kind === 'nc') {
    await page.getByRole('columnheader', { name: /NC ID/i }).first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
  }
  const grid = new ReassignPage(page);
  if (!(await grid.waitForGrid().then(() => true).catch(() => false))) return [];
  await grid.waitForGridToSettle().catch(() => {});
  return grid.collectAllRowIds();
}

// The dashboard's RFI and NC Distribution totals (as numbers).
async function dashboardTotals(page) {
  const texts = await page.locator('text=TOTAL').evaluateAll((els) => els.map((e) => (e.parentElement || e).innerText));
  const n = (t) => Number(((t || '').match(/[\d,]+/) || ['NaN'])[0].replace(/,/g, ''));
  return { rfi: n(texts[0]), nc: n(texts[1]) };
}

// The dashboard filtered to `scope` ({ cluster, site, workLocation, workArea }),
// then its totals and (optionally) the Detail Records codes of `kind`.
async function filteredDashboard(page, scope, { kind = null } = {}) {
  const filter = new DashboardFilterPage(page);
  await filter.goto();
  await filter.openFilter();
  if (scope.cluster) await filter.selectField(filter.clusterField, scope.cluster);
  if (scope.site) await filter.selectField(filter.siteField, scope.site);
  if (scope.workLocation) await filter.selectField(filter.workLocationField, scope.workLocation);
  if (scope.workArea) await filter.selectField(filter.workAreaField, scope.workArea);
  await filter.clickApply();
  await filter.closeFilter();
  const totals = await dashboardTotals(page);
  if (!kind) return { totals, codes: null };
  // The Detail Records grid's own RFI / NC toggle - the LAST one on the page.
  // DashboardFilterPage.switchToNC takes the FIRST, which is the TAT Summary
  // card's, and left Detail Records on RFI (spec 74 run 5: every seeded NC
  // "missing" while the NC Distribution showed them). Proven by the grid's
  // "NC ID" / "RFI ID" header.
  await page.locator('button, div').filter({ hasText: kind === 'nc' ? /^\s*NC\s*$/ : /^\s*RFI\s*$/ }).last().click();
  await page.getByRole('columnheader', { name: kind === 'nc' ? /NC ID/i : /RFI ID/i }).first()
    .waitFor({ state: 'visible', timeout: 30000 });
  const grid = new ReassignPage(page);
  const codes = (await grid.waitForGrid().then(() => true).catch(() => false)) ? await grid.collectAllRowIds() : [];
  return { totals, codes };
}

module.exports = {
  ROLE, Sessions, currentRole, listedRoles, switchRole,
  planRecords, seedRecords, readList, dashboardTotals, filteredDashboard, openFromList,
};
