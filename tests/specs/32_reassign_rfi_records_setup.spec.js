const { test, expect } = require('@playwright/test');
const { loginAsFlowUser } = require('../utils/helpers');
const { getProfile } = require('../config/projects');
const { fleetFor, PROJECTS } = require('../utils/reassign-fleet');
const {
  rfiPool, creatorKeyFor, recordsFor, recordRecord, resetPool,
} = require('../utils/reassign-records');
const { getVisibleCodeFor, discardCreateForm, fillPageOne } = require('../utils/rfi-dependency-flow');
const RFIChecklistPage = require('../pages/RFIChecklistPage');

// ===========================================================================
// SETUP — raises the cross-project pool of RFIs the reassignment specs act on.
// (REDESIGNED 2026-11-25 — see reassign-records.js's header for the full
// "why": the old 16-entry single-project pool is gone, replaced by one
// smaller pool PER PROJECT TYPE — Solar and Wind — built on the simplified
// fleet from spec 40.)
//
// NOT a behaviour test. Its assertions are about whether the SETUP succeeded,
// never about how reassignment behaves.
//
// App owner, 2026-09-20: *"create RFI by login users, don't wait — someone
// else will feed; specs design should be such kind: all RFI are being created
// first, then reassignment test starts."* So this stage owns record creation
// outright; the behaviour specs claim records from the store by purpose.
//
// RAISED BY EACH PROJECT'S OWN CI_1, not the .env one — the record's CI/EE/QI
// are snapshotted from WAM at creation, so raising it as CI_1 (mapped to that
// project's own ground) is what makes the record carry the fleet's own
// candidates, and Family H/C then ask whether CI_2/EE_2/QI_2 can take it over.
//
// IDEMPOTENT. A pool entry already recorded for this deployment is skipped.
// REASSIGN_POOL_RESET=1 clears this deployment's whole rfi+nc pool first
// (only 42 honours it; 43 must never wipe what 42 just raised).
//
// GROUND COST — REAL AND PERMANENT, same as spec 41: Wind's Work Sections are
// scarce (one per Work Area per checkpoint), so each Wind entry retries across
// the project's checkpoint chain rather than hardcoding the first one. Solar
// has no such limit.
//
// Usage:
//   $env:PULSE_ENV="dev"; $env:DRS_ENV="dev"
//   npx playwright test tests/specs/32_reassign_rfi_records_setup.spec.js --project=chromium --workers=1
// ===========================================================================
test.describe.configure({ mode: 'serial' });

const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;

let fleet, context;
const built = [];
const skipped = [];
const failed = [];

function note(msg) { console.log(`  ${msg}`); }

function member(project, roleKey, n) {
  return fleet[`${project.toUpperCase()}_${roleKey}_${n}`];
}

function baseDataFor(project, index = 0) {
  const profile = getProfile(PROJECTS[project].profileKey);
  const ground = PROJECTS[project];
  const cp = profile.rfi.checkpointChain[index];
  const data = {
    workLocation: ground.workLocation,
    workArea: ground.workArea,
    package: ground.package,
    subPackage: cp.subPackage || profile.rfi.subPackage,
    activity: cp.activity || profile.rfi.activity,
    subActivity: cp.subActivity,
    rfiQuantity: profile.rfi.rfiQuantity,
    unit: profile.rfi.unit,
    subContractor: profile.rfi.subContractor,
    assignees: { EE: member(project, 'EE', 1).name, QI: member(project, 'QI', 1).name },
  };
  const workSection = profile.workSectionGranularity === 'one-per-work-area' ? ground.workArea : null;
  return { data, checkpoint: { name: cp.checkpoint, checklist: cp.checklist }, workSection };
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(10 * 60 * 1000);
  expect(PASSWORD, 'BULK_USER_DEFAULT_PASSWORD must be set in .env').toBeTruthy();
  fleet = fleetFor();
  for (const project of Object.keys(PROJECTS)) {
    const ci = member(project, 'CI', 1);
    expect(ci && ci.email, `${creatorKeyFor(project, 'CI')} not in the fleet — run spec 40 first`).toBeTruthy();
    expect(ci.wamApplied, `${creatorKeyFor(project, 'CI')} has no WAM recorded`).toBeTruthy();
  }
  context = await browser.newContext({
    permissions: ['geolocation', 'camera'],
    geolocation: { latitude: 23.0225, longitude: 72.5714 },
  });
  console.log(`\n=== Reassignment RFI record pool (cross-project) on ${process.env.BASE_URL} ===\n`);
});

test.afterAll(async () => {
  console.log('\n=== RFI record pool summary ===');
  for (const r of built) console.log(`  BUILT   ${r.key.padEnd(24)} ${r.code}`);
  for (const k of skipped) console.log(`  SKIP    ${k.padEnd(24)} already recorded`);
  for (const f of failed) console.log(`  FAILED  ${f.key.padEnd(24)} ${f.error}`);
  console.log(`\n  built ${built.length}, skipped ${skipped.length}, failed ${failed.length}`);
  if (context) await context.close();
});

test(`raise the cross-project RFI pool for the reassignment specs`, async () => {
  test.setTimeout(45 * 60 * 1000);

  if (process.env.REASSIGN_POOL_RESET === '1') {
    const dropped = resetPool();
    console.log(`  REASSIGN_POOL_RESET=1: cleared ${dropped.rfi} RFI and ${dropped.nc} NC pool entr${dropped.rfi + dropped.nc === 1 ? 'y' : 'ies'} for this deployment`);
  }
  const already = recordsFor().rfi;

  for (const project of Object.keys(PROJECTS)) {
    const ci = member(project, 'CI', 1);
    const p = await context.newPage();
    try {
      await loginAsFlowUser(p, ci.email, PASSWORD);
      const profile = getProfile(PROJECTS[project].profileKey);
      const chainLen = profile.rfi.checkpointChain.length;

      for (const entry of rfiPool().filter((e) => e.key.startsWith(project.toUpperCase()))) {
        const recorded = already[entry.key];
        if (recorded && recorded.code) {
          skipped.push(entry.key);
          note(`${entry.key}: already recorded as ${recorded.code} — skipped`);
          continue;
        }

        note(`${entry.key}: raising (${project}) — ${entry.purpose}`);
        try {
          let rfiId = null;
          let photos = null;
          let lastErr = null;
          for (let index = 0; index < chainLen && !rfiId; index += 1) {
            const { data, checkpoint, workSection } = baseDataFor(project, index);
            try {
              const { rfiCreate } = await fillPageOne(p, data, checkpoint, workSection);
              const outcome = await rfiCreate.clickProceedAndCheckOutcome();
              if (!outcome.proceeded) throw new Error(`blocked at Proceed: ${outcome.toastText}`);

              const checklist = new RFIChecklistPage(p);
              const observation = entry.observation || 'OK - as per standard';
              await checklist.fillAllObservations(observation, true);
              await checklist.attachRequiredDocument();
              if (entry.attachPhoto) {
                const attach = await checklist.attachPhotoToFirstItem();
                expect(attach.imagesAfter, `${entry.key}: the photo did not attach`).toBeGreaterThan(attach.imagesBefore);
                photos = attach.imagesAfter;
              }
              await checklist.submitRFI();

              const match = p.url().match(/\/rfi\/([a-f0-9-]+)\/view/i);
              if (!match) throw new Error(`could not read an RFI id from the post-submit URL: ${p.url()}`);
              rfiId = match[1];
            } catch (err) {
              lastErr = err;
              if (!(err && err.workSectionNotFound)) throw err;
              await discardCreateForm(p).catch(() => {});
            }
          }
          if (!rfiId) throw lastErr || new Error('no checkpoint had a free Work Section');

          const code = await getVisibleCodeFor(p, rfiId);
          expect(code, `${entry.key}: visible code after submit`).toBeTruthy();
          expect(code, `${entry.key} read back as a DRAFT placeholder (${code})`).not.toMatch(/DRAFT/i);

          const saved = recordRecord('rfi', entry.key, {
            id: rfiId,
            code,
            purpose: entry.purpose,
            mutated: entry.mutated,
            project,
            ground: PROJECTS[project],
            ...(entry.observation ? { observation: entry.observation } : {}),
            ...(photos != null ? { photos } : {}),
            createdBy: { key: creatorKeyFor(project, 'CI'), name: ci.name, email: ci.email },
          });
          built.push(saved);
          note(`  ${code} (${rfiId})`);
        } catch (err) {
          const msg = String(err.message || err).split(/\r?\n/)[0];
          failed.push({ key: entry.key, error: msg });
          note(`  FAILED — ${msg}`);
          // Keep going: one exhausted Work Section must not cost the whole pool.
        }
      }
    } finally {
      await p.close();
    }
  }

  expect(
    built.length + skipped.length,
    `No RFI could be raised. Failures: ${JSON.stringify(failed.map((f) => `${f.key}: ${f.error}`), null, 2)}`
  ).toBeGreaterThan(0);
});
