const { test, expect } = require('@playwright/test');
const { loginAsFlowUser } = require('../utils/helpers');
const { fleetFor, PROJECTS } = require('../utils/reassign-fleet');
const { getProfile } = require('../config/projects');
const {
  ncPool, creatorKeyFor, recordsFor, recordRecord,
} = require('../utils/reassign-records');
const { readNcCode } = require('../utils/smoke-nc-turns');
const NCCreatePage = require('../pages/NCCreatePage');

// ===========================================================================
// SETUP — raises the pool of NCs the reassignment specs act on.
// ===========================================================================
// REDESIGNED 2026-11-25 for the simplified fleet (see reassign-fleet.js's
// header). SOLAR ONLY — WIND_E2E.nc is deliberately null in
// tests/config/projects.js: the Wind NC create form has never been opened or
// confirmed for that project type, so there is no ground to raise a Wind NC
// pool on. RFI stays cross-project; NC does not, until that changes.
//
// The NC half of 32_reassign_rfi_records_setup, and deliberately a SEPARATE
// FILE with its own data constant, its own page object and its own loop, per
// the standing rule that NC files never share code with RFI ones.
//
// App owner, 2026-09-20: *"same applies for NC also — specs of reassignment
// should start from NC creation first."* NCs are created up front here, and
// the reassignment specs claim them from the store.
//
// RUN THIS AFTER 42. A non-approved NC BLOCKS RFI create for the same
// (inspection checkpoint, work section) — rule R2a. With every RFI raised
// first, these NCs cannot get in their way.
//
// RAISED BY SOLAR'S QI_1, NOT THE .env ONE — an NC is created by the QUALITY
// INSPECTOR, the reverse of RFI. QI_1 is the fleet member mapped to Solar's
// ground, so the records carry the fleet's own candidates as their assignees
// (CR5: the QI creating picks CI + EE).
//
// IDEMPOTENT: a pool entry already recorded for this deployment is skipped.
//
// Usage:
//   $env:PULSE_ENV="dev"; $env:DRS_ENV="dev"
//   npx playwright test tests/specs/33_reassign_nc_records_setup.spec.js --project=chromium --workers=1
// ===========================================================================
test.describe.configure({ mode: 'serial' });

const PROJECT = 'solar';
const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;

function member(roleKey, n) {
  return fleetFor()[`${PROJECT.toUpperCase()}_${roleKey}_${n}`];
}

// 14_nc_create_qi / 39_nc_bulk_create_qi's proven-live combination, on the
// fleet's own ground so the two can never drift apart.
function ncDataFor() {
  const ground = PROJECTS[PROJECT];
  return {
    workLocation:     ground.workLocation,
    workArea:         ground.workArea,
    vendorName:       'CHOUHAN',
    package:          ground.package,
    activity:         'Piling - Robotic Docking System',
    subActivity:      'Piling - Robotic Docking System',
    workSectionCount: 2,
    ncQuantity:       2,
    unit:             'EA',
    defectType:       '__first__',
    category:         'Critical',
    targetDateClosureDays: 14,
    // CR5: the QI creating the NC picks CI + EE — see docs/cr-drs-user-
    // management-and-assignment-model.md §7.
    assignees: { CI: member('CI', 1).name, EE: member('EE', 1).name },
  };
}

let context, page, ncCreate, creator;
const built = [];
const skipped = [];
const failed = [];

test.beforeAll(async ({ browser }) => {
  test.setTimeout(15 * 60 * 1000);
  expect(PASSWORD, 'BULK_USER_DEFAULT_PASSWORD must be set in .env').toBeTruthy();

  creator = member('QI', 1);
  expect(
    creator && creator.email,
    `${creatorKeyFor(PROJECT, 'QI')} is not in the fleet for this deployment — run spec 40 first.`
  ).toBeTruthy();

  context = await browser.newContext({
    permissions: ['geolocation', 'camera'],
    geolocation: { latitude: 23.0225, longitude: 72.5714 },
  });
  page = await context.newPage();

  await loginAsFlowUser(page, creator.email, PASSWORD);
  ncCreate = new NCCreatePage(page);

  console.log(
    `\n=== Reassignment NC record pool (Solar only) on ${process.env.BASE_URL} ===\n` +
    `    raising as ${creatorKeyFor(PROJECT, 'QI')} (${creator.name}) on ` +
    `${PROJECTS[PROJECT].workLocation}/${PROJECTS[PROJECT].package}/${PROJECTS[PROJECT].workArea}\n`
  );
});

test.afterAll(async () => {
  console.log('\n=== NC record pool summary ===');
  for (const r of built) console.log(`  BUILT   ${r.key.padEnd(20)} ${r.code}`);
  for (const k of skipped) console.log(`  SKIP    ${k.padEnd(20)} already recorded`);
  for (const f of failed) console.log(`  FAILED  ${f.key.padEnd(20)} ${f.error}`);
  console.log(`\n  built ${built.length}, skipped ${skipped.length}, failed ${failed.length}`);
  if (context) await context.close();
});

test(`raise the Solar NC pool for the reassignment specs`, async () => {
  const pool = ncPool().filter((e) => e.key.startsWith('SOLAR_'));
  test.setTimeout(Math.max(45, pool.length * 6) * 60 * 1000);

  const already = recordsFor().nc;

  for (const entry of pool) {
    const recorded = already[entry.key];

    const finalized = (c) => /-\d+$/.test(String(c || '').trim()) && !/draft/i.test(String(c || ''));
    if (recorded && recorded.id && !finalized(recorded.code)) {
      try {
        const code = await readNcCode(page, recorded.id, { log: (m) => console.log(m) }, entry.key);
        const fixed = recordRecord('nc', entry.key, { ...recorded, code, repairedFrom: recorded.code });
        built.push(fixed);
        console.log(`  ${entry.key}: repaired ${recorded.code} -> ${code}`);
      } catch (err) {
        const msg = String(err.message || err).split(/\r?\n/)[0];
        failed.push({ key: entry.key, error: `repair failed: ${msg}` });
        console.log(`  ${entry.key}: REPAIR FAILED — ${msg}`);
      }
      continue;
    }

    if (recorded && recorded.code) {
      skipped.push(entry.key);
      console.log(`  ${entry.key}: already recorded as ${recorded.code} — skipped`);
      continue;
    }

    const marker = `Reassignment pool ${entry.key} - ${entry.purpose}`;
    console.log(`\n  ${entry.key}: raising — ${entry.purpose}`);

    try {
      await page.goto(`${process.env.BASE_URL}/my-tasks?type=nc`);
      await page.waitForTimeout(1000);
      await ncCreate.closeAnyOpenListbox();
      await ncCreate.closeAnyOpenDialog();

      await ncCreate.goto();
      await ncCreate.clickCreateNC();

      const workSections = await ncCreate.fillForm({ ...ncDataFor(), ncDescription: marker });
      await ncCreate.submitNC();

      const match = page.url().match(/nc\/([a-f0-9-]+)$/i);
      expect(match, `could not read an NC id from the post-submit URL: ${page.url()}`).toBeTruthy();

      const version = await ncCreate.getVersionBadge();
      expect(version.toLowerCase(), `${entry.key} (${match[1]}) should start at V1`).toBe('v1');

      const code = await readNcCode(page, match[1], { log: (m) => console.log(m) }, entry.key);
      expect(code, 'the NC view must show a visible code to address the record by').toBeTruthy();

      const saved = recordRecord('nc', entry.key, {
        id: match[1],
        code,
        purpose: entry.purpose,
        mutated: entry.mutated,
        project: PROJECT,
        ground: PROJECTS[PROJECT],
        description: marker,
        workSections: workSections || null,
        createdBy: { key: creatorKeyFor(PROJECT, 'QI'), name: creator.name, email: creator.email },
      });

      built.push(saved);
      console.log(`  ${entry.key}: ${code} (${match[1]}) at ${version}`);
    } catch (err) {
      const msg = String(err.message || err).split(/\r?\n/)[0];
      failed.push({ key: entry.key, error: msg });
      console.log(`  ${entry.key}: FAILED — ${msg}`);
    }
  }

  expect(
    built.length + skipped.length,
    `No NC could be raised. Failures: ${JSON.stringify(failed.map((f) => `${f.key}: ${f.error}`), null, 2)}`
  ).toBeGreaterThan(0);
});
