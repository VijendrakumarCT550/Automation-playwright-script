const { test, expect } = require('../config/test-base');
const { loginAsUser } = require('../utils/helpers');
const { openReport, pickFirstOption, WAM_FIELDS } = require('../utils/reports-flow');
const { ensurePulseSmokeWam } = require('../utils/pulse-smoke-wam');
const { loadUsers } = require('../utils/pulse-smoke-users');
const { ROLE_CONFIGS } = require('../fixtures/pulse-smoke/roles');

const WORK_LOCATIONS = ['S05b', 'A-06c'];
// Roles reaching Work-Location granularity - the WAM report's Work Location
// filter only applies to these (CAD/SAD are above it, ADM has no place at
// all) - same scope PS06 checks for CI/EE/QI, extended to every other
// workLocation-level role.
const REPORT_ROLES = Object.entries(ROLE_CONFIGS).filter(([, cfg]) => cfg.placeLevel === 'workLocation');
const workLocationField = WAM_FIELDS.find((f) => f.key === 'workLocation');
const roleField = WAM_FIELDS.find((f) => f.key === 'role');

// ===========================================================================
// Pulse-Smoke, stage 2 — USER ASSIGNMENTS (WAM), all 11 Pulse roles from PS01
// (app owner, 2026-12-09).
//
// Grants every Pulse-Smoke role its Pulse role at the right place(s) — see
// tests/fixtures/pulse-smoke/roles.js's placeLevel table — at BOTH S05b
// (flow ground) and A-06c (record-state ground) for every role that reaches
// Work-Location granularity. IDEMPOTENT: isMapped() short-circuits any place
// already held, so re-running this after it has already succeeded does
// nothing — these users are FIXED and permanent, never remapped from
// scratch like spec 45's always-latest-CR-batch model.
//
// ADM (Admin) is skipped — full access, no place to grant (DRS's User
// Assignments screen has no Admin/Super Admin option).
//
// NAVIGATION (app owner, 2026-12-09): reached by logging into PULSE itself as
// Admin and clicking the "Users" sidebar item, which opens DRS User
// Management in a new tab (tests/utils/pulse-smoke-drs-nav.js) — not a direct
// DRS URL hit.
//
// VERIFICATION, TWO INDEPENDENT READS (app owner, 2026-12-09): the live
// isMapped()/ensureMapped() checks above (DRS User Assignments screen itself,
// reached through that same Pulse "Users" tab), PLUS a second test below that
// downloads Pulse's own WAM report (same mechanism PS06 uses for CI/EE/QI)
// and confirms every Work-Location-level role shows up there too, with
// BL01-BL20 covered.
// ===========================================================================
// Own describe block (serial), a SIBLING of the report-check block below —
// NOT a shared file-level configure, so the report-check block's own
// 'parallel' mode is never nested inside a 'serial' one (Playwright refuses
// that combination).
test.describe('PS02 mapping', () => {
  test.describe.configure({ mode: 'serial' });

  test('PS02: every Pulse-Smoke role holds its Pulse role at S05b + A-06c', async ({ browser }) => {
    test.setTimeout(40 * 60 * 1000);

    const before = loadUsers();
    for (const role of Object.keys(ROLE_CONFIGS)) {
      if (role === 'ADM') continue;
      expect(before[role], `role ${role} must be created by PS01 first`).toBeTruthy();
    }

    const results = await ensurePulseSmokeWam(browser);

    for (const [role, placeResults] of Object.entries(results)) {
      expect(placeResults.length, `role ${role} should have at least one place to hold`).toBeGreaterThan(0);
      for (const { place } of placeResults) {
        expect(place, `role ${role} should resolve a real place`).toBeTruthy();
      }
    }

    console.log('\n=== Pulse-Smoke WAM summary ===');
    for (const [role, placeResults] of Object.entries(results)) {
      console.log(`  ${role}: ${placeResults.map((r) => (r.changed ? 'mapped' : 'already held')).join(', ')}`);
    }
  });
});

// SECOND, INDEPENDENT READ — same mechanism PS06 uses for CI/EE/QI, extended
// to every Work-Location-level role (PAD/PM/EL/QL/EE/QI/CI/CM). Deliberately
// its own test per (workLocation, role): one failure should not hide the
// others, same reasoning as PS06.
const EXPECTED_BLOCKS = Array.from({ length: 20 }, (_, i) => `BL${String(i + 1).padStart(2, '0')}`);

test.describe('PS02 report check - WAM report, every Work-Location-level role', () => {
  // Overrides the file-level serial mode above — these are independent reads
  // (own browser context each), same parallel shape PS06 already runs with.
  test.describe.configure({ mode: 'parallel' });
  for (const workLocation of WORK_LOCATIONS) {
  for (const [role, cfg] of REPORT_ROLES) {
    test(`${workLocation} / ${role} is mapped${['PAD', 'PM'].includes(role) ? '' : ', BL01-BL20 covered'}`, async ({ browser }) => {
      test.setTimeout(3 * 60 * 1000);
      const user = loadUsers()[role];
      expect(user, `role ${role} should be recorded (PS01)`).toBeTruthy();

      const context = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
      const page = await context.newPage();
      const dashboard = await loginAsUser(page, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);

      const reports = await openReport(dashboard, page, 'WAM report');
      await reports.openFilter();
      const pickedWL = await pickFirstOption(reports, workLocationField.locator(reports), workLocation);
      expect(pickedWL, `Work Location filter should have picked "${workLocation}"`).toBe(workLocation);
      const pickedRole = await pickFirstOption(reports, roleField.locator(reports), cfg.role);
      expect(pickedRole, `Role filter should have picked an option containing "${cfg.role}"`).toContain(cfg.role);
      await reports.clickApply();
      const total = await reports.waitForRealTotalCount();

      const { rowCount, rows, headers, emptyReport } = await reports.downloadAndParse(`ps02_wam_${workLocation}_${role}`);
      console.log(`\n${workLocation} / ${cfg.role}: Total Count=${total}, downloaded rowCount=${rowCount}`);
      expect(rowCount, `${workLocation} / ${cfg.role}: downloaded row count should equal Total Count`).toBe(total);
      for (const col of ['Personnel', 'Work Area', 'Role']) {
        expect(headers, `${workLocation} / ${cfg.role}: downloaded report should have a "${col}" column`).toContain(col);
      }

      const ownRows = emptyReport ? [] : rows.filter((r) => String(r.Personnel || '').trim() === user.name.trim());
      expect(
        ownRows.length,
        `${workLocation}: Pulse-Smoke ${role} "${user.name}" should be mapped as ${cfg.role} - ` +
        `NOT FOUND in the WAM report`
      ).toBeGreaterThan(0);

      // PAD/PM hold their role at Work-Location granularity only - no
      // per-Work-Area row at all, confirmed live: their report rows read
      // "Work Area": "N/A" (one row per Package, never per block). Only the
      // package/Work-Area-level roles (CI/CM/EE/QI/EL/QL) have blocks to
      // cover, so the BL01-BL20 check below applies to those only.
      const checksBlocks = !['PAD', 'PM'].includes(role);

      const areas = new Set();
      for (const r of ownRows) {
        for (const a of String(r['Work Area'] || '').split(',')) {
          const trimmed = a.trim();
          if (trimmed && trimmed !== 'N/A') areas.add(trimmed);
        }
      }
      const missing = checksBlocks ? EXPECTED_BLOCKS.filter((bl) => !areas.has(bl)) : [];
      console.log(`  ${user.name}: mapped Work Areas (${areas.size}): ${[...areas].sort().join(', ')}`);
      if (missing.length) console.log(`  [MISSING] ${missing.join(', ')}`);

      expect(missing, `${workLocation}: ${role} "${user.name}" should have BL01-BL20 all mapped`).toEqual([]);
      await context.close();
    });
  }
  }
});
