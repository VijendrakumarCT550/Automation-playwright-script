const { test, expect } = require('@playwright/test');
const { drsEnv } = require('../../drs/utils/drs-ui');
const state = require('../../drs/utils/drs-state');
const { loginFreshUserSession } = require('../../utils/helpers');
const { discardCreateForm } = require('../../utils/rfi-dependency-flow');
const { cancelNcForm } = require('../../utils/create-data');
const MyTasksPage = require('../../pages/MyTasksPage');
const RFICreatePage = require('../../pages/RFICreatePage');
const NCCreatePage = require('../../pages/NCCreatePage');
const RFIListPage = require('../../pages/RFIListPage');
const RFIReviewPage = require('../../pages/RFIReviewPage');
const { createSmokeRfiTracker } = require('../../utils/smoke-tracker');
const MVG = require('./cr-mvg-data');
const { stateKey, currentProject } = require('./cr-mvg-state');
const { buildAllGroups } = require('./cr-mvg-matrix');

// ===========================================================================
// CR MULTI-VENDOR WA GROUND — 11. WAM SCOPE PROOF + RFI FORM FIELD CORRECTNESS.
// docs/cr-multi-vendor-wa-ground.md.
//
// App owner's question this spec answers: spec 09 proves a user's WAM CARD
// holds the right role + place + `only` exclusion after Save, and spec 10
// proves that user's OWN access works end to end — but neither ever opens an
// assignee-selection dropdown and checks WHO IS ACTUALLY OFFERED. With several
// CIs/EEs/QIs deliberately mapped to the SAME Work Location but DISJOINT
// package/Work-Area scopes (addPlace's `only`, spec 09), the real proof of
// "multiple CIs coexisting correctly, not leaking into each other's pickers"
// is that a scoped user's assignee dropdown shows ONLY the users mapped to
// THIS package + Work Area, and that a roster user excluded via `only`
// (same role, different scope) never appears.
//
// PART A (11a) — per Work Area group, read (never pick) the RFI form's EE/QI
// pickers and the NC form's CI/EE pickers after Work Location/Package/Work
// Area (+ NC's Vendor Name) are chosen, which is exactly as far as
// BasePage.selectAssignees says those pickers need: "enable once Location /
// Package / Area are chosen". The Work Section is NEVER touched (data.workSection
// '__skip__'/undefined and the form is abandoned via its own Cancel+Yes popup
// before reaching it) — see RFICreatePage.fillForm's header comment: selecting
// a Work Section is the irreversible half of this form, reading a dropdown's
// options is not. Zero ground consumed.
//
// Negative control: group[i]'s own OTHER package (where that exists — most
// groups split Civil/Electrical across different users) is not a safe
// universal negative control (WA n's one CI/EE/QI spans BOTH packages on
// purpose), so instead every check's negative control is group[i+1]'s own
// same-role user — guaranteed excluded, since addPlace's `only` scopes every
// roster user to THEIR OWN Work Area(s) only (spec 09).
//
// PART B (11b) — opens an RFI already created by spec 10's matrix (via the
// Approved tile — no new ground), and asserts the review page's "Project
// Name" and "Service Order" fields match this project and the SO that
// workAreaPlan actually configured for that Work Area/package/activity (the
// same resolver cr-mvg-matrix.js's own NC vendor lookup uses, generalized to
// any activity).
//
// Needs 09_wam (every roster user mapped) and 10 (at least one desktop run,
// so each group's RFI tracker has a 'done' TC to read back). Run:
//   npx cross-env DRS_ENV=dev PULSE_ENV=dev playwright test --project=chromium tests/specs/cr-multi-vendor-wa/11_wam_scope_and_rfi_form_fields.spec.js --workers=1
// ===========================================================================

const ENV = drsEnv();
const STATE_KEY = stateKey(ENV);
const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;

const PICKER_LABEL = {
  CI: /^\s*Contractor Incharge/i,
  EE: /^\s*AGEL Execution Engineer/i,
  QI: /^\s*AGEL Quality Inspector/i,
};

// Which half of a package's standard 4-activity list an SO Configuration
// entry covers — the same split cr-mvg-matrix.js/cr-mvg-data.js use.
const HALF = { all: (l) => l, first: (l) => l.slice(0, 2), second: (l) => l.slice(2, 4) };

// The SO key (e.g. "SO1") that workAreaPlan actually wired to `activity` in
// `pkg` at `wa` — generalizes cr-mvg-matrix.js's own ncVendor lookup (which
// only ever resolves the NC package's first SO entry) to any activity.
function soKeyForActivity(wa, pkg, activity) {
  const entries = (MVG.workAreaPlan[wa] || []).filter((e) => e.pkg === pkg);
  const all = MVG.activities[pkg];
  const entry = entries.find((e) => HALF[e.activities](all).includes(activity));
  return entry && entry.so;
}

async function readPickerOptions(form, page, role) {
  const combo = page.getByRole('combobox', { name: PICKER_LABEL[role] }).first();
  if (!(await combo.count())) return null; // this form doesn't show this picker at all
  await expect(combo, `${role} picker should enable once Location / Package / Area are chosen`)
    .toBeEnabled({ timeout: 15000 });
  return form.getDropdownOptions(combo);
}

test('11a. assignee dropdowns offer only this package/Work-Area\'s scoped users', async ({ browser }) => {
  test.setTimeout(60 * 60 * 1000);
  const project = currentProject(ENV);
  expect(project, `no project recorded for ${STATE_KEY} - run 01_project_setup first`).toBeTruthy();
  const recordedUsers = state.envRecord(STATE_KEY).users || {};
  expect(Object.keys(recordedUsers).length, `no users recorded for ${STATE_KEY} - run 08_users first`).toBeGreaterThan(0);

  const groups = buildAllGroups(project, recordedUsers);
  const failures = [];

  for (let i = 0; i < groups.length; i += 1) {
    const group = groups[i];
    const other = groups[(i + 1) % groups.length]; // a DIFFERENT Work Area - guaranteed excluded by `only`

    // --- RFI form: the CI picks EE + QI ---
    {
      const { context, page } = await loginFreshUserSession(browser, group.rfiUsers.CI.email, PASSWORD);
      try {
        const tasks = new MyTasksPage(page);
        await tasks.waitForLoad();
        await tasks.clickCreateRFI();
        const form = new RFICreatePage(page);
        const rfi = group.rfiProfile.rfi;
        if (await form.isPackageBeforeWorkArea(form.packageDropdown, form.workAreaDropdown)) {
          await form.selectOption(form.packageDropdown, rfi.package);
          await form.selectOption(form.workAreaDropdown, rfi.workArea);
        } else {
          await form.selectOption(form.workAreaDropdown, rfi.workArea);
          await form.selectOption(form.packageDropdown, rfi.package);
        }

        for (const role of ['EE', 'QI']) {
          try {
            const options = await readPickerOptions(form, page, role);
            if (options === null) continue; // picker not shown on this form
            const expectedName = group.rfiUsers[role].name;
            const excludedName = other.rfiUsers[role].name;
            expect(options, `${group.workArea} RFI ${role} picker should offer "${expectedName}" (scoped here) - got ${JSON.stringify(options)}`)
              .toContain(expectedName);
            expect(options, `${group.workArea} RFI ${role} picker should NOT offer "${excludedName}" (scoped to ${other.workArea} only) - got ${JSON.stringify(options)}`)
              .not.toContain(excludedName);
          } catch (e) {
            failures.push(`${group.workArea}/RFI/${role}: ${e.message.split('\n')[0]}`);
          }
        }
      } finally {
        await discardCreateForm(page).catch(() => {});
        await context.close();
      }
    }

    // --- NC form: the QI picks CI + EE ---
    {
      const { context, page } = await loginFreshUserSession(browser, group.ncUsers.QI.email, PASSWORD);
      try {
        const form = new NCCreatePage(page);
        await form.goto();
        await form.clickCreateNC();
        const nc = group.ncProfile.nc;
        if (await form.isPackageBeforeWorkArea(form.packageDropdown, form.workAreaDropdown)) {
          await form._selectScrollableOption(form.packageDropdown, nc.package);
          await form._selectScrollableOption(form.workAreaDropdown, nc.workArea);
          await form._selectScrollableOption(form.vendorNameDropdown, nc.vendorName);
        } else {
          await form._selectScrollableOption(form.workAreaDropdown, nc.workArea);
          await form._selectScrollableOption(form.vendorNameDropdown, nc.vendorName);
          await form._selectScrollableOption(form.packageDropdown, nc.package);
        }

        for (const role of ['CI', 'EE']) {
          try {
            const options = await readPickerOptions(form, page, role);
            if (options === null) continue;
            const expectedName = group.ncUsers[role].name;
            const excludedName = other.ncUsers[role].name;
            expect(options, `${group.workArea} NC ${role} picker should offer "${expectedName}" (scoped here) - got ${JSON.stringify(options)}`)
              .toContain(expectedName);
            expect(options, `${group.workArea} NC ${role} picker should NOT offer "${excludedName}" (scoped to ${other.workArea} only) - got ${JSON.stringify(options)}`)
              .not.toContain(excludedName);
          } catch (e) {
            failures.push(`${group.workArea}/NC/${role}: ${e.message.split('\n')[0]}`);
          }
        }
      } finally {
        await cancelNcForm(page).catch(() => {});
        await context.close();
      }
    }

    console.log(`  ${group.workArea}: scope-dropdown checks done`);
  }

  if (failures.length) console.log(`\n  failures:\n    ${failures.join('\n    ')}`);
  expect(failures, `${failures.length} scope-dropdown check(s) failed:\n${failures.join('\n')}`).toEqual([]);
});

test('11b. RFI form shows the correct Project Name + Service Order for its activity', async ({ browser }) => {
  test.setTimeout(30 * 60 * 1000);
  const project = currentProject(ENV);
  expect(project, `no project recorded for ${STATE_KEY} - run 01_project_setup first`).toBeTruthy();
  const recordedUsers = state.envRecord(STATE_KEY).users || {};
  expect(Object.keys(recordedUsers).length, `no users recorded for ${STATE_KEY} - run 08_users first`).toBeGreaterThan(0);
  // Scoped to THIS project, not the shared env record - see
  // 02_vendors_and_service_orders.spec.js's comment on the 2026-11-30 bug.
  const recordedSOs = project.serviceOrders || {};

  const groups = buildAllGroups(project, recordedUsers);
  const failures = [];

  for (const group of groups) {
    try {
      const rfi = group.rfiProfile.rfi;
      const soKey = soKeyForActivity(group.workArea, rfi.package, rfi.activity);
      expect(soKey, `${group.workArea}: could not resolve which SO covers ${rfi.package}/${rfi.activity} from workAreaPlan`).toBeTruthy();
      const expectedSoNumber = recordedSOs[soKey] && recordedSOs[soKey].number;
      expect(expectedSoNumber, `${group.workArea}: no recorded SO number for "${soKey}" - run 02_vendors_and_service_orders first`).toBeTruthy();

      const { tracker } = createSmokeRfiTracker({ profileKey: group.rfiProfile.key, viewport: 'desktop' });
      const t = tracker.load();
      const done = Object.values(t).find((tc) => tc.status === 'done' && tc.rfiCode);
      expect(done, `${group.workArea}: no 'done' RFI TC with a recorded code on desktop - run 10_rfi_nc_matrix (desktop) first`).toBeTruthy();

      const { context, page } = await loginFreshUserSession(browser, group.rfiUsers.CI.email, PASSWORD);
      try {
        const tasks = new MyTasksPage(page);
        await tasks.waitForTasksReady();
        await tasks.rfiTab.click().catch(() => {});
        await tasks.clickApproved();
        const list = new RFIListPage(page);
        await list.openRowByCode(done.rfiCode, { exact: true });

        const review = new RFIReviewPage(page);
        const projectName = await review.getFieldValue('Project Name');
        const serviceOrder = await review.getFieldValue('Service Order');

        expect(projectName, `${group.workArea}/${done.rfiCode}: Project Name should read "${project.name}", got "${projectName}"`)
          .toBe(project.name);
        expect(serviceOrder, `${group.workArea}/${done.rfiCode}: Service Order should read "${expectedSoNumber}" (${soKey}, per workAreaPlan for ${rfi.package}/${rfi.activity}), got "${serviceOrder}"`)
          .toBe(expectedSoNumber);

        console.log(`  ${group.workArea}/${done.rfiCode}: Project Name="${projectName}", Service Order="${serviceOrder}" (expected ${soKey}=${expectedSoNumber}) - OK`);
      } finally {
        await context.close();
      }
    } catch (e) {
      failures.push(`${group.workArea}: ${e.message.split('\n')[0]}`);
    }
  }

  if (failures.length) console.log(`\n  failures:\n    ${failures.join('\n    ')}`);
  expect(failures, `${failures.length} group(s) failed the Project Name / Service Order check:\n${failures.join('\n')}`).toEqual([]);
});
