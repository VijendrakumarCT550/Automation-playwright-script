const { expect } = require('@playwright/test');
const { loginAsUser, loginAsFlowUser } = require('./helpers');

// STAGE PREREQUISITES — each stage provisions what it needs instead of hoping an
// earlier stage left it behind.
//
// App owner, 2026-09-25, after a full run: "if spec will not fulfill its
// prerequisite who the hell will do for you???" Two concrete failures prompted
// it:
//
//   * SM24 (bulk RFI): the CI could not create an RFI because its OWN WAM did
//     not cover the area it was creating on. ensureSmokeUsers() only WAMs a user
//     it has just CREATED; a user that already existed in the record was trusted
//     to be mapped, which is only true if SM03 ran, passed, and nothing later
//     moved the row. Running one stage with --no-deps (the normal way to iterate
//     here) skips SM03 entirely.
//
//   * EL / QL dashboards were EMPTY. SM04 maps them onto BL06 and SM13 onto
//     BL08/BL09, and no stage ever raises an RFI or NC on any of those before the
//     dashboards are looked at — so the dashboard checks were looking at nothing
//     and passing anyway.
//
// So this module has two jobs.

// ---------------------------------------------------------------------------
// 1. ensureWorkAreaMapping — "is my own actor mapped on my own ground?"
// ---------------------------------------------------------------------------
// REWORKED 2026-11-25 (CR set 2026-10-27): grants each role's place in DRS's
// "Pulse -> User Assignments" screen (drs-wam.js's ensureMapped, the same
// helper the WAM specs use) rather than Admin's old Pulse WAM dialog, which no
// longer exists. A row that already holds the user is left alone (ensureMapped
// is idempotent), so on a healthy chain this is a READ: one DRS Super Admin
// login plus one user-modal open per role.
//
// GRANULARITY CHANGED WITH IT. The old dialog assigned one WORK AREA row at a
// time (single-assignee, so an assign replaced the incumbent); CR2 makes a
// role cover every Work Area of every package at a Work Location unless
// explicitly excluded, so there is no per-area row any more — one grant at
// profile.workLocations[0] already covers every `areas` entry the caller
// named. `areas` is kept as a parameter for every call site's own
// documentation/logging of WHICH areas it actually needs covered, and this
// still fails loudly if none are given, but the grant itself no longer
// iterates them. The old Project-Manager special case (its row was a WORK
// LOCATION, not a work area) is gone for the same reason — every role is
// now mapped at the work-location granularity.
//
// SMOKE_GROUND_GUARD=0 turns it off, for a run that must not touch WAM at all.
async function ensureWorkAreaMapping(browser, profile, users, { roles, areas, label = 'prereq' }) {
  const wanted = (areas || []).filter(Boolean);
  if (!wanted.length) throw new Error(`${label}: ensureWorkAreaMapping was given no work areas`);
  const missingUsers = roles.filter((r) => !users[r]);
  if (missingUsers.length) {
    throw new Error(`${label}: no resolved user for ${missingUsers.join(', ')} — pass them to ensureSmokeUsers first`);
  }
  if (process.env.SMOKE_GROUND_GUARD === '0') {
    console.log(`    ${label}: SMOKE_GROUND_GUARD=0 — trusting ${roles.join('/')} are mapped on ${wanted.join(', ')}`);
    return { assigned: [] };
  }

  const { openUserManagement, ensureMappedAnyCluster } = require('./drs-wam');
  const { requireDrsPulsePairing } = require('./smoke-users');
  requireDrsPulsePairing();

  console.log(`\n--- ${label}: checking WAM for ${roles.join(', ')} covers ${wanted.join(', ')} (via Work Location, CR2) ---`);
  const assigned = [];
  const { context, ua } = await openUserManagement(browser);
  try {
    for (const roleKey of roles) {
      const user = users[roleKey];
      // The place cascade DEPTH is fixed per role (tests/fixtures/drs/
      // pulse-user-assignments.json's own readme): Cluster Admin -> { cluster }
      // only; Site Admin / Site Head -> { cluster, site }; every other role
      // (Plot Admin, Project Manager, CI/CM/EE/EL/QI/QL) -> the full
      // { cluster, site, workLocation }. Passing the full triple to a
      // Cluster/Site-only role stages the WRONG place entirely - the app
      // simply never shows those deeper fields for that role, so the place
      // card that appears is titled by the SHALLOWER value the role actually
      // got, and addPlace()'s own card-visibility check (looking for the
      // deeper label) times out instead of finding it.
      const place = /^Cluster Admin$/.test(user.role)
        ? { cluster: profile.cluster }
        : /^Site (Admin|Head)$/.test(user.role)
          ? { cluster: profile.cluster, site: profile.site }
          : { cluster: profile.cluster, site: profile.site, workLocation: profile.workLocations[0] };
      const where = [place.cluster, place.site, place.workLocation].filter(Boolean).join(' > ');
      const changed = await ensureMappedAnyCluster(ua, user, place);
      if (changed) {
        assigned.push(roleKey);
        console.log(`    ${roleKey} "${user.name}": mapped @ ${where}`);
      } else {
        console.log(`    ${roleKey} "${user.name}": already mapped @ ${where}`);
      }
    }
  } finally {
    await context.close();
  }
  console.log(`--- ${label}: WAM ok${assigned.length ? ` (assigned ${assigned.join(', ')})` : ' (nothing to change)'} ---\n`);
  return { assigned };
}

// ---------------------------------------------------------------------------
// 2. Dashboard data — "does this role's dashboard have something to show?"
// ---------------------------------------------------------------------------
// Reads a role's own RFI / NC Distribution totals. Online roles (EL, QL, PM and
// the admin tiers) log in in seconds, so this is cheap.
async function readDashboardTotals(browser, user, password, { wantNonZero = true, timeout = 30000 } = {}) {
  const context = await browser.newContext({
    permissions: ['geolocation'],
    geolocation: { latitude: 23.0225, longitude: 72.5714 },
  });
  const page = await context.newPage();
  try {
    const dashboard = await loginAsUser(page, user.email, password);
    await dashboard.goToDashboard();
    // Let the first data fetch land before the cards are read (see
    // DashboardPage.getDistributionTotal's settle window).
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(2000);
    const rfi = await dashboard.getDistributionTotal('RFI Distribution', { wantNonZero, timeout });
    const nc = await dashboard.getDistributionTotal('NC Distribution', { wantNonZero, timeout });
    return { rfi, nc };
  } finally {
    await context.close();
  }
}

// Creates ONE submitted RFI as the CI on `workArea`, using profile.rfi's proven
// combination with a fresh ('__random__') work section. Solar has ~264-490
// sections per area, so one per run is nothing.
async function createSeedRfi(browser, profile, ci, password, workArea) {
  const { resolveRfiFixture } = require('./smoke-rfi-fixture');
  const { createAndSubmitCheckpoint, resetToMyTasks } = require('./rfi-dependency-flow');
  const fixture = resolveRfiFixture(profile, { workArea });

  const context = await browser.newContext({
    permissions: ['geolocation', 'camera'],
    geolocation: { latitude: 23.0225, longitude: 72.5714 },
  });
  const page = await context.newPage();
  try {
    await loginAsFlowUser(page, ci.email, password);
    const result = await createAndSubmitCheckpoint(page, fixture.baseData, fixture.checkpoint, '__random__');
    await resetToMyTasks(page);
    return result;
  } finally {
    await context.close();
  }
}

// Creates ONE NC as the QI on `workArea` from profile.nc — the same proven data
// SM26 uses, with only the area and description changed. Uses profile.nc's
// activity, which is deliberately NOT profile.rfi's, so this NC can never block
// an RFI on the same ground (a non-approved NC blocks RFI only on the same
// activity/checkpoint/work-section triple).
async function createSeedNc(browser, profile, qi, password, workArea, description) {
  const NCCreatePage = require('../pages/NCCreatePage');
  const nc = profile.nc;
  const context = await browser.newContext({
    permissions: ['geolocation', 'camera'],
    geolocation: { latitude: 23.0225, longitude: 72.5714 },
  });
  const page = await context.newPage();
  try {
    await loginAsFlowUser(page, qi.email, password);
    const ncCreate = new NCCreatePage(page);
    await ncCreate.goto();
    await ncCreate.clickCreateNC();
    await ncCreate.fillForm({
      workLocation: nc.workLocation,
      workArea,
      vendorName: nc.vendorName,
      package: nc.package,
      activity: nc.activity,
      subActivity: nc.subActivity,
      workSectionCount: nc.workSectionCount,
      ncQuantity: nc.ncQuantity,
      unit: nc.unit,
      ncDescription: description,
      defectType: nc.defectType,
      category: nc.category,
      targetDateClosureDays: nc.targetDateClosureDays,
    });
    await ncCreate.submitNC();
    const match = page.url().match(/nc\/([a-f0-9-]+)$/i);
    expect(match, `Seed NC: no NC id in the post-submit URL "${page.url()}"`).toBeTruthy();
    return { ncId: match[1] };
  } finally {
    await context.close();
  }
}

module.exports = {
  ensureWorkAreaMapping,
  readDashboardTotals,
  createSeedRfi,
  createSeedNc,
};
