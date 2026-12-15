const { test, expect } = require('../config/test-base');
const { loginAsUser } = require('../utils/helpers');
const { openReport, pickFirstOption, WAM_FIELDS } = require('../utils/reports-flow');
const { pulseSmokeUser } = require('../utils/pulse-smoke-users');

// ===========================================================================
// Pulse-Smoke, Stage 6 — WAM REPORT CHECK.
//
// WAM report is DENIED to CI/EE/QI themselves (docs/reports-module-automation.md
// §2.2, confirmed live) — only Admin (and other AGEL hierarchy roles) can see
// it, so this stage is driven entirely by Admin.
//
// Confirmed live (probe, 2026-12-09): the WAM report has one row per
// (Personnel, Role, Package) - its "Work Area" column is a COMMA-SEPARATED
// LIST of every Work Area that Personnel/Role/Package is mapped to, not one
// row per Work Area. Columns: Personnel, Cluster, Site, Project, Work
// Location, Work Area, Service Order, Package, Role.
//
// SCOPE, same shape as PS05 (app owner, 2026-12-09): the one thing that can
// actually BLOCK the RFI/NC flow is Pulse-Smoke's own fixed CI/EE/QI user
// (PS01/PS02) NOT being mapped at all for a Work Location this chain uses -
// that is the hard failure.
// Given they ARE mapped, this also confirms their mapped Work Area list
// covers BL01-BL20 (same minimum block range PS03b checked for SO mapping),
// since a flow that draws from that range needs the SAME range covered here
// too, or it would stall on a block the SO is mapped for but the actor isn't.
//
// READ-ONLY: this does not change any mapping, only reports on what is
// already there.
// ===========================================================================

const WORK_LOCATIONS = ['S05b', 'A-06c'];
const EXPECTED_BLOCKS = Array.from({ length: 20 }, (_, i) => `BL${String(i + 1).padStart(2, '0')}`);

// Pulse-Smoke role -> the role label the report's Role filter offers. The
// display name is resolved LAZILY inside each test (not here at module
// scope) — the fixture this reads from is only populated once PS01 has
// actually run, and collection (`--list`, or just loading this file) must
// never fail before any test body runs.
const ROLES = [
  { key: 'CI', roleLabel: 'Contractor Incharge' },
  { key: 'EE', roleLabel: 'Execution Engineer' },
  { key: 'QI', roleLabel: 'Quality Inspector' },
];

const workLocationField = WAM_FIELDS.find((f) => f.key === 'workLocation');
const roleField = WAM_FIELDS.find((f) => f.key === 'role');

// Best-effort name for the test TITLE only (collection happens before PS01
// may have run, so this must never throw) — the test body re-reads the
// fixture live and asserts the real thing.
function titleNameFor(key) {
  try { return pulseSmokeUser(key).name; } catch { return 'NOT YET CREATED'; }
}

test.describe('Pulse-Smoke Stage 6 - WAM report, fixed CI/EE/QI mapping check', () => {
  for (const workLocation of WORK_LOCATIONS) {
    for (const role of ROLES) {
      test(`${workLocation}: ${role.key} (${titleNameFor(role.key)}) is mapped, BL01-BL20 covered`, async ({ browser }) => {
        test.setTimeout(3 * 60 * 1000);
        const name = pulseSmokeUser(role.key).name;
        expect(name, `role ${role.key} should have a name recorded`).toBeTruthy();

        const context = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
        const page = await context.newPage();
        const dashboard = await loginAsUser(page, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);

        const reports = await openReport(dashboard, page, 'WAM report');
        await reports.openFilter();
        const pickedWL = await pickFirstOption(reports, workLocationField.locator(reports), workLocation);
        expect(pickedWL, `Work Location filter should have picked "${workLocation}"`).toBe(workLocation);
        const pickedRole = await pickFirstOption(reports, roleField.locator(reports), role.roleLabel);
        expect(pickedRole, `Role filter should have picked an option containing "${role.roleLabel}"`).toContain(role.roleLabel);
        await reports.clickApply();
        const total = await reports.waitForRealTotalCount();

        const { rowCount, rows, headers, emptyReport } = await reports.downloadAndParse(`ps06_wam_${workLocation}_${role.key}`);
        console.log(`\n${workLocation} / ${role.roleLabel}: Total Count=${total}, downloaded rowCount=${rowCount}`);
        expect(rowCount, `${workLocation} / ${role.roleLabel}: downloaded row count should equal Total Count`).toBe(total);
        for (const col of ['Personnel', 'Work Area', 'Role']) {
          expect(headers, `${workLocation} / ${role.roleLabel}: downloaded report should have a "${col}" column`).toContain(col);
        }

        const ownRows = emptyReport ? [] : rows.filter((r) => String(r.Personnel || '').trim() === name.trim());
        expect(
          ownRows.length,
          `${workLocation}: ${role.key} "${name}" should be mapped as ${role.roleLabel} - ` +
          `NOT FOUND in the WAM report, which would block the RFI/NC flow`
        ).toBeGreaterThan(0);

        const areas = new Set();
        for (const r of ownRows) {
          for (const a of String(r['Work Area'] || '').split(',')) {
            const trimmed = a.trim();
            if (trimmed && trimmed !== 'N/A') areas.add(trimmed);
          }
        }
        const missing = EXPECTED_BLOCKS.filter((bl) => !areas.has(bl));
        console.log(`  ${name}: mapped Work Areas (${areas.size}): ${[...areas].sort().join(', ')}`);
        if (missing.length) console.log(`  [MISSING] ${missing.join(', ')}`);

        expect(missing, `${workLocation}: ${role.key} "${name}" should have BL01-BL20 all mapped`).toEqual([]);
        await context.close();
      });
    }
  }
});
