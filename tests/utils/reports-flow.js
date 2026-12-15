// Shared mechanics for the Reports module Group A specs (docs/reports-module-automation.md,
// one spec per report: 85 RFI status, 87 NC status, 88 SO mapping, 89 WAM, 90 User Login — 86
// went to the A-06c ground-reset spec instead, see tests/specs/86_reports_ground_a06c_reset.spec.js).
const ReportsPage = require('../pages/ReportsPage');

// ALWAYS bounce through Dashboard between two loads of a Reports page in the SAME session —
// confirmed live (82_reports_ground_users.spec.js's first attempt) that clicking a report's
// own nav item when ALREADY on that report is a no-op, which can leave a stale filter/download
// state behind and make the Filter button unresolvable afterwards. Going via Dashboard first
// forces a real route change every time, regardless of whether a download happened in between.
async function openReport(dashboard, page, reportName) {
  await dashboard.goToDashboard();
  await dashboard.revealNavIfCollapsed('Dashboard');
  await dashboard.navItem('Reports').click();
  await page.waitForTimeout(500);
  await dashboard.navItem(reportName).click();
  const reports = new ReportsPage(page);
  await reports.waitForLoad(20000);
  return reports;
}

// Opens `fieldLocator`'s dropdown and picks `preferred` if it's on offer, else the FIRST
// available option — returns the option's own label (trimmed, checkmark stripped), so a
// caller can assert the download matches whatever was actually picked, never a guessed value
// it didn't verify was actually selected.
async function pickFirstOption(reports, fieldLocator, preferred = null) {
  const listbox = await reports.openDropdown(fieldLocator);
  let option = listbox.locator('[role="option"]').first();
  if (preferred) {
    const match = listbox.locator('[role="option"]').filter({ hasText: preferred }).first();
    if (await match.isVisible({ timeout: 2000 }).catch(() => false)) option = match;
  }
  await option.waitFor({ state: 'visible', timeout: 10000 });
  const text = (await option.innerText()).replace(/\s*✓\s*$/, '').trim();
  await option.click();
  await reports.page.waitForTimeout(250);

  // MULTI-select fields (confirmed live, 2026-12-01: Project Type's listbox carries
  // aria-multiselectable="true") don't auto-close on a pick the way single-select ones do —
  // left open, the listbox sits on top of the Apply button and blocks it. Close it if it's
  // still open; a single-select field that already auto-closed has nothing here to close,
  // so this is a safe no-op for it.
  if (await listbox.isVisible({ timeout: 500 }).catch(() => false)) {
    await reports.page.keyboard.press('Escape').catch(() => {});
    await listbox.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
  }
  return text;
}

// Every filter field the RFI status report exposes, in DOM order (confirmed live,
// 00_inspect_rfi_status_report_fields.spec.js, 2026-12-01). `prereq` is another field's key
// that must be picked first (Work Area needs Work Location; Sub-Activity needs Activity) —
// everything else is independently selectable. `excelColumns` are candidate header names to
// check the downloaded row values against; the FIRST one present in the actual download's
// headers is used, and none matching is not a failure (not every filter maps to one visible
// column 1:1 — e.g. Project Type / Sub-Package narrow the data without their own column).
// CONFIRMED LIVE 2026-12-01 (85's first run): the combobox's real accessible name is NOT
// literally "Select X" — `getFilterFieldExact()` matched NOTHING for every field except Work
// Location (which goes through `placeholder`, not accessible name), 11/12 tests failing on the
// very first `openDropdown()` wait. Reverted to SUBSTRING regex (what the original, proven
// `rfiStatusField = getFilterField(/status/i)` already used) — exact-name matching was the bug,
// not a real field-naming mismatch. Package/Sub-Package and Project/Project Type need lookaround
// to avoid one matching inside the other's name.
const RFI_STATUS_FIELDS = [
  { key: 'cluster', label: 'Cluster', locator: (r) => r.getFilterField(/cluster/i), excelColumns: ['Cluster'] },
  { key: 'site', label: 'Site', locator: (r) => r.getFilterField(/site/i), excelColumns: ['Site'], prereq: 'cluster' },
  { key: 'projectType', label: 'Project Type', locator: (r) => r.getFilterField(/project type/i), excelColumns: [] },
  { key: 'package', label: 'Package', locator: (r) => r.getFilterField(/(?<!sub-)package/i), excelColumns: ['Package'] },
  { key: 'subPackage', label: 'Sub-Package', locator: (r) => r.getFilterField(/sub-?package/i), excelColumns: ['Sub-Package', 'Sub Package'] },
  { key: 'project', label: 'Project', locator: (r) => r.getFilterField(/project(?! type)/i), excelColumns: ['Project Name', 'Project'] },
  // "Contractor Name" (confirmed live, 2026-12-01) holds the Contractor Incharge's own PERSON
  // name, not the vendor/company — a real but different data item, not a looser phrasing of
  // the same one. Only "Vendor Name" is a genuine candidate; if that header isn't present
  // either, this field correctly reports no column to check rather than a false mismatch.
  { key: 'vendor', label: 'Vendor', locator: (r) => r.getFilterField(/vendor/i), excelColumns: ['Vendor Name'] },
  { key: 'workLocation', label: 'Work Location', locator: (r) => r.getFilterFieldByPlaceholder('Select Work Location'), excelColumns: ['Work Location'] },
  { key: 'workArea', label: 'Work Area', locator: (r) => r.getFilterFieldByPlaceholder('Work Area'), excelColumns: ['Work Area'], prereq: 'workLocation' },
  { key: 'activity', label: 'Activity', locator: (r) => r.getFilterField(/(?<!sub-)activity/i), excelColumns: ['Activity'] },
  // Sub-Activity has NEITHER an accessible name NOR a placeholder, even once Activity is
  // picked (confirmed live, 2026-12-01 follow-up recon) — reached by its fixed position
  // instead (11th combobox, 0-indexed 10 — see ReportsPage.getFilterFieldByIndex's comment).
  { key: 'subActivity', label: 'Sub-Activity', locator: (r) => r.getFilterFieldByIndex(10), excelColumns: ['Sub-Activity', 'Sub Activity'], prereq: 'activity' },
  { key: 'status', label: 'Status', locator: (r) => r.getFilterField(/status/i), excelColumns: ['RFI Status', 'Status'] },
];

// Runs ONE field's filter check in a FRESH report load (openReport), picking that field's
// (and its prereq's, if any) first option, Apply, then asserting: (a) the download's row
// count equals the on-screen Total Count (Excel matches what's shown — §4 of the plan doc),
// and (b) if a matching Excel column is found, every row's value for it equals the picked
// label. Returns a result row for the caller to log/assert on.
async function checkField(dashboard, page, reportName, fieldDefs, field, { ground } = {}) {
  const reports = await openReport(dashboard, page, reportName);
  await reports.openFilter();

  // Narrow to the Reports ground's own Cluster/Site — Admin sees the WHOLE deployment, and an
  // admin-wide export of tens of thousands of rows can genuinely take well over 90s to
  // generate server-side (confirmed live, 2026-12-01: Cluster alone, with NO narrowing,
  // timed out at totalCountOnScreen=54471). Scoping every field's own check to a small, known
  // region keeps the download fast AND is more representative of real usage than an unbounded
  // admin-wide pick. The field UNDER TEST, if it's Cluster or Site itself, picks the ground's
  // own value too (via `preferred`) rather than skipping ground-narrowing for it — both still
  // get set, just via the one pick instead of two.
  const clusterField = fieldDefs.find((f) => f.key === 'cluster');
  const siteField = fieldDefs.find((f) => f.key === 'site');
  const workLocationField = fieldDefs.find((f) => f.key === 'workLocation');
  const isWorkArea = field.key === 'workArea';
  let picked;

  // CONFIRMED LIVE 2026-12-01: Cluster/Site/Project Type are each too broad on their own to
  // export quickly EVEN narrowed to one Cluster+Site (Gujarat>Khavda alone still ran ~40,780
  // rows) — so every field test is ALSO narrowed to the ground's own Work Location (S05b),
  // not just Cluster/Site, unless the field under test IS Work Location or Work Area (those
  // handle it via their own selection/prereq instead).
  if (ground) {
    if (field.key === 'cluster') picked = await pickFirstOption(reports, field.locator(reports), ground.cluster);
    else if (clusterField) await pickFirstOption(reports, clusterField.locator(reports), ground.cluster);

    if (field.key === 'site') picked = await pickFirstOption(reports, field.locator(reports), ground.site);
    else if (siteField) await pickFirstOption(reports, siteField.locator(reports), ground.site);

    if (field.key === 'workLocation') picked = await pickFirstOption(reports, field.locator(reports), ground.workLocation);
    else if (!isWorkArea && workLocationField) await pickFirstOption(reports, workLocationField.locator(reports), ground.workLocation);
  }

  if (picked === undefined) {
    if (field.prereq) {
      const prereqField = fieldDefs.find((f) => f.key === field.prereq);
      await pickFirstOption(reports, prereqField.locator(reports), ground ? ground[field.prereq] : null);
    }
    picked = await pickFirstOption(reports, field.locator(reports));
  }
  await reports.clickApply();
  const total = await reports.waitForRealTotalCount();

  const { rowCount, rows, headers, emptyReport } = await reports.downloadAndParse(`field_${field.key}`);
  const matchingColumn = field.excelColumns.find((c) => headers.includes(c));
  const columnMismatches = matchingColumn
    ? rows.filter((r) => String(r[matchingColumn] || '').trim() !== picked).length
    : null;

  return {
    field: field.label, picked, total, rowCount,
    countsMatch: emptyReport ? total === 0 : rowCount === total,
    matchingColumn, columnMismatches,
  };
}

// NC status report: same field set as RFI status, PLUS a Category field at the end
// (confirmed live in the original 5-report recon). No "Project Type" column nuance checked
// yet for NC specifically — reuses RFI's candidate list, which is harmless (checkField only
// asserts a column match when one is actually found in the download's headers).
const NC_STATUS_FIELDS = [
  ...RFI_STATUS_FIELDS.map((f) => ({ ...f })),
  // Category's REAL accessible name is "Severity" (confirmed live, 2026-12-02) — the visible
  // label reads "Select Category" but the underlying field wasn't renamed to match, so
  // /category/i never matched anything. Reached by position instead (13th/last combobox, same
  // "not every field has a usable accessible name" family as Sub-Activity above).
  { key: 'category', label: 'Category', locator: (r) => r.getFilterFieldByIndex(12), excelColumns: ['Category'] },
];

// SO mapping report: narrow field set (confirmed live, 2026-12-01 recon) — no date range, no
// package/activity. Work Location has no accessible name either (same shape as RFI's), hence
// the placeholder-based locator.
const SO_MAPPING_FIELDS = [
  { key: 'cluster', label: 'Cluster', locator: (r) => r.getFilterField(/cluster/i), excelColumns: ['Cluster'] },
  { key: 'site', label: 'Site', locator: (r) => r.getFilterField(/site/i), excelColumns: ['Site'], prereq: 'cluster' },
  { key: 'project', label: 'Project', locator: (r) => r.getFilterField(/project/i), excelColumns: ['Project Name', 'Project'] },
  { key: 'workLocation', label: 'Work Location', locator: (r) => r.getFilterFieldByPlaceholder('Work Location'), excelColumns: ['Work Location'] },
  { key: 'serviceOrder', label: 'Service Order', locator: (r) => r.getFilterField(/service order/i), excelColumns: ['Service Order'] },
];

// WAM report: same narrow shape as SO mapping, with Role instead of Service Order.
const WAM_FIELDS = [
  { key: 'cluster', label: 'Cluster', locator: (r) => r.getFilterField(/cluster/i), excelColumns: ['Cluster'] },
  { key: 'site', label: 'Site', locator: (r) => r.getFilterField(/site/i), excelColumns: ['Site'], prereq: 'cluster' },
  { key: 'project', label: 'Project', locator: (r) => r.getFilterField(/project/i), excelColumns: ['Project Name', 'Project'] },
  { key: 'workLocation', label: 'Work Location', locator: (r) => r.getFilterFieldByPlaceholder('Work Location'), excelColumns: ['Work Location'] },
  { key: 'role', label: 'Role', locator: (r) => r.getFilterField(/role/i), excelColumns: ['Role'] },
];

// User Login Report: narrowest of all five — User, Role, plus a From/To date range (checked
// separately, not a combobox — see checkDateRange below).
const USER_LOGIN_FIELDS = [
  { key: 'user', label: 'User', locator: (r) => r.getFilterField(/user/i), excelColumns: ['User', 'Name'] },
  { key: 'role', label: 'Role', locator: (r) => r.getFilterField(/role/i), excelColumns: ['Role'] },
];

module.exports = {
  openReport, pickFirstOption, checkField,
  RFI_STATUS_FIELDS, NC_STATUS_FIELDS, SO_MAPPING_FIELDS, WAM_FIELDS, USER_LOGIN_FIELDS,
};
