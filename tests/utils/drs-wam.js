// WAM ON THE NEW (CR2/CR3) MODEL - shared steps for specs 62-67, 70, 71.
// docs/cr-drs-user-management-and-assignment-model.md §7 ("WAM scenarios").
//
// WAM lives in User Management -> Pulse -> User Assignments (Role -> Place ->
// Users; per-package Work Area exclusions on each user's card). Its EFFECT is
// read in Pulse, on the create forms, where every list cascades from the
// creator's mapping:
//   * a user's OWN scope - which Packages / Work Areas their create form offers;
//   * whether a user is OFFERED to a creator - the form's CI / EE / QI pickers.
// Nothing is submitted by a probe: the form is cancelled and the cancel
// confirmed (a CI / EE / QI form autosaves a draft otherwise), and no Work
// Section is touched, so a probe consumes nothing.
//
// The WAM specs use the vendor-type users of spec 73 (AGELuser<role>,
// SCuser<CIC|CM>, TPIAuser<role>, TAuserQI; mapped at `place` by spec 57 with
// MAP_ONLY), listed in wam-scenarios.json `pulseUsers` (their effect is read in
// Pulse) and `drsOnlyUsers` (EL / QL / CM: no Pulse create form or picker is
// known for them, so only the saved exclusion is checked). Only a user listed
// under `create` (the inactive user, spec 71) is created here.
// Data: tests/fixtures/drs/wam-scenarios.json (keyed by DRS_ENV).
const { expect } = require('@playwright/test');
const { drsEnv, drsSuperAdmin } = require('../config/drs-environments');
const { nextBatchNumber, generateTypedUserIdentity, loadLastCreatedUsers, recordLastCreatedUser } = require('./user-counter-utils');
const { loginFreshRoleSession } = require('./helpers');
const LoginPage = require('../pages/LoginPage');
const DashboardPage = require('../pages/DashboardPage');
const { discardCreateForm } = require('./rfi-dependency-flow');
const { createData, cancelNcForm } = require('./create-data');
const UserAssignmentsPage = require('../drs/pages/UserAssignmentsPage');
const { placeMatches } = UserAssignmentsPage;
const UserManagementUsersPage = require('../drs/pages/UserManagementUsersPage');
const MyTasksPage = require('../pages/MyTasksPage');
const RFICreatePage = require('../pages/RFICreatePage');
const NCCreatePage = require('../pages/NCCreatePage');
const PLANS = require('../fixtures/drs/wam-scenarios.json');

const where = (p) => [p.cluster, p.site, p.workLocation].filter(Boolean).join(' > ');

function wamPlan() {
  return PLANS[drsEnv().key] || null;
}

// Every WAM spec starts with this: skip (with the reason) until the app owner
// has agreed the ground and users in wam-scenarios.json.
function skipUnlessConfirmed(test, plan = wamPlan()) {
  test.skip(!plan, `no wam-scenarios.json block for DRS_ENV=${drsEnv().key}`);
  test.skip(plan && !plan.confirmedByAppOwner,
    'wam-scenarios.json: confirmedByAppOwner is false - ground, users and expectations are a proposal until the app owner agrees them');
}

// ---- User Management side (auth-mgmt, Super Admin) ------------------------

// DRS / User Management's screens are DESKTOP ONLY, same as Pulse's old Admin
// screens were (see the pre-2026-11-25 ADMIN_DESKTOP_CONTEXT this replaces).
// Playwright applies the calling PROJECT's device settings even to a context a
// test creates itself, so calling this from a MOBILE flow stage (Pixel 7,
// smoke-solar-rfi-mobile / nc-mobile) opened User Assignments in the phone
// layout — confirmed live 2026-11-25 (screenshot: a squeezed single-column
// render of a table-heavy desktop screen). Forced here, once, so every caller
// (the WAM specs, already desktop-only chromium; smoke-users.js's self-heal;
// smoke-prereqs.js's prereq check, both callable from a mobile project) gets a
// real desktop session regardless of which project's `browser` it was given.
const { devices: __devices } = require('@playwright/test');
const DRS_DESKTOP_CONTEXT = {
  viewport: { width: 1600, height: 1000 },
  isMobile: false,
  hasTouch: false,
  deviceScaleFactor: 1,
  userAgent: __devices['Desktop Chrome'].userAgent,
};

// One page logged in to User Management; both page objects share its session.
async function openUserManagement(browser) {
  const env = drsEnv();
  const context = await browser.newContext(DRS_DESKTOP_CONTEXT);
  const page = await context.newPage();
  const ua = new UserAssignmentsPage(page, env.userManagementUrl);
  const um = new UserManagementUsersPage(page, env.userManagementUrl);
  await ua.login(drsSuperAdmin());
  return { context, page, ua, um };
}

let runBatch = null; // one batch number per run for every user created in it

// The recorded user for `prefix`. A user listed under the plan's `create`
// (spec 71's inactive user) is created if missing; any other comes from spec 73.
async function ensureWamUser(um, prefix, plan = wamPlan()) {
  const spec = (plan.create || {})[prefix];
  const recorded = loadLastCreatedUsers({ env: plan.pulseEnv })[prefix];
  if (recorded && (!spec || recorded.role === spec.role)) return recorded;
  if (!spec) throw new Error(`${prefix} is not recorded for PULSE_ENV=${plan.pulseEnv} - run spec 73 (create) and spec 57 with MAP_ONLY (map) first`);
  if (runBatch == null) runBatch = nextBatchNumber();
  // namePrefix keeps the naming convention for a user recorded under its own
  // key (the inactive AGELuserEE is recorded as AGELuserEE_INACTIVE).
  const identity = generateTypedUserIdentity(spec.namePrefix || prefix, runBatch);
  const res = await um.createUser({ userType: spec.userType, vendor: spec.vendor || null, status: spec.status || 'Active', ...identity });
  expect(res.status, `create ${prefix} (${identity.email})`).toBeLessThan(400);
  const row = await um.findUser(identity.email, { status: 'All' }); // the list shows Active only by default
  expect(row, `${identity.email} should be listed in Users after the create`).not.toBeNull();
  const user = {
    ...identity, role: spec.role, kind: spec.kind, userType: spec.userType, vendor: spec.vendor || null,
    status: spec.status || 'Active',
    baseUrl: process.env.BASE_URL,
    createdIn: `drs-${drsEnv().key} user management (WAM specs)`,
    roleGranted: false,
    createdAt: new Date().toISOString(),
  };
  recordLastCreatedUser(prefix, user);
  console.log(`  created ${prefix}: ${user.name} <${user.email}> (${spec.role}, ${user.status})`);
  return user;
}

// { prefix: user } for every prefix given.
async function ensureWamUsers(um, prefixes, plan = wamPlan()) {
  const out = {};
  for (const prefix of prefixes) out[prefix] = await ensureWamUser(um, prefix, plan);
  return out;
}

// Is `role` held at exactly `place` already? (readRolesHeld() + the UI-label
// vs our-join-format normalizer, both on UserAssignmentsPage.)
function holdsPlace(held, role, place) {
  return (held[role] || []).some((p) => placeMatches(p, place));
}

// REWORKED 2026-11-23 (round 34): User Assignments is a per-USER modal now,
// not a page kept open on one role+place. Every ensure* function opens the
// ONE user it is given, does ONE thing, Saves from the popup's own Save
// button, and closes - never two roles/places staged in one session (the
// app owner's reported bug: an incomplete second role/place can still be
// Saved and the API then fails - this module simply never creates that
// situation, see UserAssignmentsPage's class comment).

// The user holds their role at `place` (added + Saved if not), proven by
// reopening. Admin / Super Admin are NOT offered (round 34, kept as a
// documented failing case) - pickRole() throws, and that throw is left to
// propagate so the caller's assertion fails loudly, exactly as intended.
async function ensureMapped(ua, user, place) {
  await ua.openUser(user.email);
  if (holdsPlace(await ua.readRolesHeld(), user.role, place)) {
    await ua.closeModal();
    return false;
  }
  await ua.pickRole(user.role);
  await ua.addPlace(place);
  const res = await ua.save();
  expect(res.status, `save ${user.name} @ ${where(place)}`).toBeLessThan(400);
  await ua.closeModal();
  await ua.openUser(user.email);
  expect(holdsPlace(await ua.readRolesHeld(), user.role, place),
    `${user.name} should hold ${user.role} @ ${where(place)} after Save`).toBe(true);
  await ua.closeModal();
  return true;
}

async function ensureNotMapped(ua, user, place) {
  await ua.openUser(user.email);
  if (!holdsPlace(await ua.readRolesHeld(), user.role, place)) {
    await ua.closeModal();
    return false;
  }
  await ua.openHeldPlace(user.role, place);
  await ua.removeFromPlace();
  const res = await ua.save();
  expect(res.status, `save the removal of ${user.name} @ ${where(place)}`).toBeLessThan(400);
  await ua.closeModal();
  await ua.openUser(user.email);
  expect(holdsPlace(await ua.readRolesHeld(), user.role, place),
    `${user.name} should no longer hold ${user.role} @ ${where(place)}`).toBe(false);
  await ua.closeModal();
  return true;
}

// The user's `pkg` exclusions at `place` end up with every area in `areas`
// excluded (want=true) or included (want=false); proven by reopening.
// areas = 'ALL': every Work Area of the package (package-level exclusion).
async function ensureExclusion(ua, user, place, pkg, areas, want) {
  await ua.openUser(user.email);
  const label = await ua.openHeldPlace(user.role, place);
  const clicked = await ua.setExclusions(label, pkg, areas, want);
  if (clicked.length) {
    const res = await ua.save();
    expect(res.status, `save ${user.name}'s ${pkg} exclusions @ ${where(place)}`).toBeLessThan(400);
  }
  await ua.closeModal();
  await ua.openUser(user.email);
  const label2 = await ua.openHeldPlace(user.role, place);
  const { all, excluded } = await ua.readExclusions(label2, pkg);
  for (const area of areas === 'ALL' ? all : areas) {
    expect(excluded.includes(area), `${user.name} @ ${where(place)}: ${pkg} ${area} should be ${want ? 'EXCLUDED' : 'included'} after Save (excluded now: ${excluded.join(', ') || 'none'})`).toBe(want);
  }
  await ua.closeModal();
  console.log(`  ${user.name} @ ${where(place)} ${pkg}: ${want ? 'excluded' : 'included'} ${areas === 'ALL' ? `ALL (${all.length})` : areas.join(', ')}; changed ${clicked.length}`);
  return clicked;
}

// Whether the user currently holds their role at exactly `place` (read-only;
// spec 66 uses this to prove none of several same-role users evicted another).
async function isMapped(ua, user, place) {
  await ua.openUser(user.email);
  const held = holdsPlace(await ua.readRolesHeld(), user.role, place);
  await ua.closeModal();
  return held;
}

// Reads a held place's `pkg` exclusions without changing anything (spec 63
// uses this once to find an Electrical Work Area to probe with).
async function readExclusions(ua, user, place, pkg) {
  await ua.openUser(user.email);
  const label = await ua.openHeldPlace(user.role, place);
  const result = await ua.readExclusions(label, pkg);
  await ua.closeModal();
  return result;
}

// ---- Pulse side: what the create forms offer ------------------------------

const FORM_OF = { 'Contractor Incharge': 'rfi', 'Execution Engineer': 'nc', 'Quality Inspector': 'nc' };
const ROLE_KEY = { 'Contractor Incharge': 'CI', 'Execution Engineer': 'EE', 'Quality Inspector': 'QI' };
// A picker is found by the role in its label: the AGEL ones read "AGEL
// Execution Engineer" / "AGEL Quality Inspector"; a TPIA / TA user may sit in
// another picker of the same role, so every picker naming the role is read.
const PICKER_ROLE = { CI: /Contractor Incharge/i, EE: /Execution Engineer/i, QI: /Quality Inspector/i };
// Who reads a picker: the .env QI on the NC form picks CI + EE; the .env CI on
// the RFI form picks EE + QI (used for QI).
const CREATOR_OF = { CI: 'QI', EE: 'QI', QI: 'CI' };

async function openCreateForm(page, kind) {
  if (kind === 'rfi') {
    const tasks = new MyTasksPage(page);
    await tasks.waitForLoad();
    await tasks.clickCreateRFI();
    return new RFICreatePage(page);
  }
  const nc = new NCCreatePage(page);
  await nc.goto();
  await nc.clickCreateNC();
  return nc;
}

async function closeCreateForm(page, kind) {
  if (kind === 'rfi') await discardCreateForm(page).catch(() => {});
  else await cancelNcForm(page).catch(() => {});
}

const open = (form, dropdown) => (form._openDropdown ? form._openDropdown(dropdown) : form.openDropdown(dropdown));
const choose = (form, dropdown, value) => (form.selectOption ? form.selectOption(dropdown, value) : form._selectScrollableOption(dropdown, value));

// Every option of a listbox, scrolled to the end (long lists render lazily).
async function allOptions(form, dropdown) {
  const listbox = await open(form, dropdown);
  await listbox.locator('[role="option"]').first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
  const seen = new Set();
  for (let i = 0; i < 30; i += 1) {
    for (const t of await listbox.locator('[role="option"]').allInnerTexts()) {
      const text = t.replace(/\s*✓\s*$/, '').trim();
      if (text) seen.add(text);
    }
    const atEnd = await listbox.evaluate((el) => {
      const before = el.scrollTop;
      el.scrollTop = el.scrollHeight;
      return el.scrollTop === before;
    }).catch(() => true);
    if (atEnd) break;
    await form.page.waitForTimeout(300);
  }
  await form.page.keyboard.press('Escape').catch(() => {});
  return [...seen];
}

// Fills Work Location -> Package (-> Work Area -> Vendor for NC) as far as given.
async function fillScope(form, kind, { workLocation, pkg, workArea }) {
  await choose(form, form.workLocationDropdown, workLocation);
  await choose(form, form.packageDropdown, pkg);
  if (!workArea) return;
  await choose(form, form.workAreaDropdown, workArea);
  if (kind === 'nc') await choose(form, form.vendorNameDropdown, (createData().nc || {}).form.vendorName);
}

// A user holding NO place at all is refused by Pulse after login: "You do not
// have access to this application. Please contact the administrator ... for
// access." (app owner, 2026-11-04: expected). The app's own content never
// comes, so the dashboard wait would sit out its 5 minutes.
const NO_ACCESS = /You do not have access to this application/i;

// A fresh Pulse login as the user, racing the app's content against the
// no-access page: { context, page, access: true | false }. With access, the
// session is taken on to My Tasks like loginFreshUserSession.
async function pulseLogin(browser, user, contextOptions = {}) {
  const context = await browser.newContext({
    permissions: ['geolocation', 'camera'],
    geolocation: { latitude: 23.0225, longitude: 72.5714 },
    ...contextOptions,
  });
  try {
    const page = await context.newPage();
    const login = new LoginPage(page);
    await login.goto();
    await login.login(user.email, process.env.BULK_USER_DEFAULT_PASSWORD);
    const denied = page.getByText(NO_ACCESS).first();
    const dashboard = new DashboardPage(page);
    // The same two signals DashboardPage.waitForLoad races (app content, or
    // the PWA install spinner at 100%), plus the refusal.
    const allowed = dashboard.appReadyContent().or(page.locator('text=100%'));
    const winner = await Promise.race([
      denied.waitFor({ state: 'visible', timeout: 600000 }).then(() => 'denied').catch(() => 'timeout'),
      allowed.first().waitFor({ state: 'visible', timeout: 600000 }).then(() => 'allowed').catch(() => 'timeout'),
    ]);
    if (winner === 'denied') return { context, page, access: false };
    if (winner === 'timeout') throw new Error(`${user.name}: neither Pulse nor the no-access page appeared within 10 min of login`);
    await dashboard.waitForLoad();
    await dashboard.resolveIncompleteDownloadBanner();
    await dashboard.goToMyTasks();
    return { context, page, access: true };
  } catch (err) {
    await context.close().catch(() => {});
    throw err;
  }
}

// Whether the user can get into Pulse at all (a fresh login). Any role.
async function pulseAccess(browser, user) {
  const { context, access } = await pulseLogin(browser, user);
  await context.close().catch(() => {});
  console.log(`  ${user.name} (${user.role}): Pulse ${access ? 'access' : 'NO ACCESS ("You do not have access to this application")'}`);
  return access;
}

// The user's OWN scope at `workLocation`, read from their create form (CI:
// RFI, EE / QI: NC): { access, workLocations, packages, areas: { pkg: [..] | null } }.
// access is false (and the rest empty) when Pulse refuses the user; packages
// is null when the Work Location is not offered; areas[pkg] is null when the
// package is not offered. A fresh login, so the newest mapping is read.
async function ownScope(browser, user, plan, { workLocation = plan.place.workLocation, packages = plan.packages } = {}) {
  const kind = FORM_OF[user.role];
  if (!kind) throw new Error(`ownScope: no Pulse create form is known for ${user.role}`);
  const { context, page, access } = await pulseLogin(browser, user);
  if (!access) {
    await context.close().catch(() => {});
    console.log(`  ${user.name} (${user.role}): Pulse NO ACCESS ("You do not have access to this application")`);
    return { access: false, workLocations: [], packages: null, areas: {} };
  }
  try {
    const form = await openCreateForm(page, kind);
    const workLocations = await allOptions(form, form.workLocationDropdown);
    let offeredPackages = null;
    const areas = {};
    if (workLocations.some((w) => w.includes(workLocation))) {
      await choose(form, form.workLocationDropdown, workLocation);
      offeredPackages = await allOptions(form, form.packageDropdown);
      for (const pkg of packages) {
        if (!offeredPackages.some((p) => p.includes(pkg))) { areas[pkg] = null; continue; }
        await choose(form, form.packageDropdown, pkg);
        areas[pkg] = await allOptions(form, form.workAreaDropdown);
      }
    }
    await closeCreateForm(page, kind);
    console.log(`  ${user.name} (${user.role}): Work Locations [${workLocations.join(', ')}]; packages at ${workLocation}: ${offeredPackages ? `[${offeredPackages.join(', ')}]` : '(location not offered)'}`);
    for (const [pkg, list] of Object.entries(areas)) console.log(`    ${pkg}: ${list ? `${list.length} areas [${list.join(', ')}]` : '(package not offered)'}`);
    return { access: true, workLocations, packages: offeredPackages, areas };
  } finally {
    await context.close().catch(() => {});
  }
}

// Whether each user is offered in a picker of their role at each probe
// ({ pkg, workArea }), read by one creator on one form:
// { 'pkg/area': { userName: '<picker label>' | false } }. Every user given
// must be read by `creator` (CREATOR_OF their role).
async function offeredInPickers(browser, creator, users, probes, plan, { workLocation = plan.place.workLocation } = {}) {
  const kind = creator === 'CI' ? 'rfi' : 'nc';
  const { context, page } = await loginFreshRoleSession(browser, creator);
  const out = {};
  try {
    const form = await openCreateForm(page, kind);
    for (const { pkg, workArea } of probes) {
      await fillScope(form, kind, { workLocation, pkg, workArea });
      const result = {};
      for (const user of users) {
        const roleKey = ROLE_KEY[user.role];
        const combos = page.getByRole('combobox', { name: PICKER_ROLE[roleKey] });
        await expect(combos.first(), `a ${roleKey} picker should enable once Location / Package / Area are chosen`).toBeEnabled({ timeout: 15000 });
        result[user.name] = false;
        for (let i = 0; i < await combos.count() && !result[user.name]; i += 1) {
          const combo = combos.nth(i);
          if (!(await combo.isEnabled().catch(() => false))) continue;
          const label = (await combo.getAttribute('aria-label')) || `${roleKey} picker #${i + 1}`;
          const listbox = await open(form, combo);
          await listbox.locator('[role="option"]').first().waitFor({ state: 'attached', timeout: 15000 }).catch(() => {});
          if ((await listbox.getByRole('option', { name: user.name, exact: true }).count()) > 0) result[user.name] = label;
          await page.keyboard.press('Escape').catch(() => {});
        }
      }
      out[`${pkg}/${workArea}`] = result;
      console.log(`  pickers at ${workLocation}/${pkg}/${workArea} (${creator} creating): ${JSON.stringify(result)}`);
    }
    await closeCreateForm(page, kind);
    return out;
  } finally {
    await context.close().catch(() => {});
  }
}

// offeredInPickers for users of any role: one creator login per creator role.
async function offeredToCreators(browser, users, probes, plan) {
  const byCreator = {};
  for (const user of users) {
    const creator = CREATOR_OF[ROLE_KEY[user.role]];
    (byCreator[creator] = byCreator[creator] || []).push(user);
  }
  const out = {};
  for (const [creator, list] of Object.entries(byCreator)) {
    const part = await offeredInPickers(browser, creator, list, probes, plan);
    for (const [probe, result] of Object.entries(part)) out[probe] = { ...(out[probe] || {}), ...result };
  }
  return out;
}

// ensureMapped(), but `place.cluster` may be a candidate LIST (e.g. this
// suite's own CLUSTER_CANDIDATES) rather than one exact string — some
// deployments have been seen rendering "Gujarat" vs "Khavda" for what is
// meant to be the same location (tests/config/projects.js). addPlace()'s own
// fillPlaceChain only ever matches one exact option, so this tries each
// candidate in turn, closing the modal between attempts since a failed
// fillPlaceChain can leave it open.
async function ensureMappedAnyCluster(ua, user, place) {
  const candidates = [].concat(place.cluster).filter(Boolean);
  let lastErr;
  for (const cluster of candidates) {
    try {
      return await ensureMapped(ua, user, { ...place, cluster });
    } catch (e) {
      lastErr = e;
      await ua.closeModal().catch(() => {});
    }
  }
  throw lastErr || new Error('ensureMappedAnyCluster: no cluster candidate given');
}

module.exports = {
  wamPlan, skipUnlessConfirmed, where,
  openUserManagement, ensureWamUser, ensureWamUsers, ensureMapped, ensureMappedAnyCluster, ensureNotMapped, ensureExclusion, readExclusions, isMapped,
  pulseLogin, pulseAccess, ownScope, offeredInPickers, offeredToCreators, ROLE_KEY,
  DRS_DESKTOP_CONTEXT,
};
