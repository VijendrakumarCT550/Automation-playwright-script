// "Pending with me" as a list of record codes, for routing checks (specs 60, 61).
//
// An ABSENCE is only worth something when the list is known to have loaded,
// so `waitForPendingWith(page, kind, mustHave)` polls until a record the user
// MUST have (a decoy raised for them) is listed, and returns every code then
// listed. A missing record is then missing from a list that demonstrably
// shows records - not from a list that simply rendered nothing (spec 60's
// first run read "0 rows" for the not-picked users, which proves little).
//
// Rows are read by scrolling the whole grid (ReassignPage.collectAllRowIds),
// and the NC list is first proven to BE the NC grid by its "NC ID" header
// (spec 48's guard: never read RFI rows as NC rows).
const DashboardPage = require('../pages/DashboardPage');
const ReassignPage = require('../pages/ReassignPage');

const PENDING_WITH_ME = {
  rfi: '/my-tasks/rfi/list/pending-with-me',
  nc: '/my-tasks/nc/list/pending-with-me',
  // The creator's side: records they raised that now wait on someone else
  // (02 v2 reads this instead of the tile's count badge, which reads 0).
  'rfi-others': '/my-tasks/rfi/list/pending-with-others',
};

async function readPendingWithMe(page, kind) {
  await new DashboardPage(page).goToDashboard().catch(() => {});
  await page.goto(`${process.env.BASE_URL}${PENDING_WITH_ME[kind]}`);
  await page.waitForLoadState('networkidle').catch(() => {});
  if (kind === 'nc') {
    await page.getByRole('columnheader', { name: /NC ID/i }).first().waitFor({ state: 'visible', timeout: 20000 })
      .catch(() => { throw new Error('the NC "Pending with me" grid never rendered (no "NC ID" header)'); });
  }
  const grid = new ReassignPage(page);
  if (!(await grid.waitForGrid().then(() => true).catch(() => false))) return [];
  await grid.waitForGridToSettle().catch(() => {});
  return grid.collectAllRowIds();
}

// Polls until `mustHave` is listed (reloading between looks); returns the codes then.
async function waitForPendingWith(page, kind, mustHave, { attempts = 8, settleMs = 5000 } = {}) {
  let codes = [];
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    codes = await readPendingWithMe(page, kind);
    if (codes.includes(mustHave)) return codes;
    await page.waitForTimeout(settleMs);
  }
  throw new Error(`${mustHave} never showed in the ${kind} list (last look: ${codes.length} rows)`);
}

// The users a record is routed to, as its list row shows them (desktop: the
// RFI view has no workflow strip, the lists do - app owner, 2026-11-03).
// `kind` is a PENDING_WITH_ME key: the creator finds a submitted RFI under
// 'rfi-others' (latest at the TOP), the EE / QI under 'rfi' (latest at the
// BOTTOM), so the row is looked for by scrolling the whole grid. The list is
// reloaded first (counts and lists are not kept locally). Columns are found by
// HEADER TEXT, never a fixed index. Returns { CI, EE, QI } as shown.
const ROUTING_COLUMNS = { CI: ['Contractor Incharge'], EE: ['Assigned EE', 'Execution Engineer'], QI: ['Assigned QI', 'Quality Inspector'] };

async function readRoutedUsers(page, kind, code) {
  await new DashboardPage(page).goToDashboard().catch(() => {});
  await page.goto(`${process.env.BASE_URL}${PENDING_WITH_ME[kind]}`);
  await page.waitForLoadState('networkidle').catch(() => {});
  const grid = new ReassignPage(page);
  await grid.waitForGrid();
  await grid.waitForGridToSettle().catch(() => {});
  await grid.scrollToRowById(code); // throws if the record is not in this list
  const users = {};
  for (const [role, headers] of Object.entries(ROUTING_COLUMNS)) {
    const colIndex = await grid.resolveColumnIndexByHeader(headers);
    if (!colIndex) throw new Error(`no ${headers.join(' / ')} column in the ${kind} list`);
    await grid.scrollGridToStart();
    const cell = await grid.scrollUntilColumnVisible(grid.getRowById(code).first(), colIndex);
    users[role] = (await cell.innerText()).replace(/\s+/g, ' ').trim();
  }
  return users;
}

module.exports = { PENDING_WITH_ME, readPendingWithMe, waitForPendingWith, readRoutedUsers };
