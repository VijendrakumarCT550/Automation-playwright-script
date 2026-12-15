const { test, expect } = require('@playwright/test');
const path = require('path');
const { drsEnv } = require('../config/drs-environments');
const { environmentKey } = require('../config/environments');
const { loadLastCreatedUsers } = require('../utils/user-counter-utils');
const { Sessions, switchRole, listedRoles } = require('../utils/multi-role-flow');
const {
  loadSeeded, visibility, listPage, checkDashboardHome, checkNotifications, checkTiles,
  listed, listCodes, readRow, downloadFromRow, clickAndSave, cardFor, expandCard,
} = require('../utils/multi-role-dashboard');
const PLAN = require('../fixtures/drs/multi-role-users.json');

// ===========================================================================
// Pulse-Smoke, Stage 23 — ONE PERSON, SEVERAL PULSE ROLES - DASHBOARD, MY
// TASKS, NOTIFICATIONS, DOWNLOADS. Queue item 8's 2nd half, ported UNCHANGED
// from tests/specs/63_drs_pulse_multi_role_dashboard.spec.js (see PS22's own
// header — this feature is DRS-environment-scoped, not Pulse-Smoke-roster-
// scoped). Reads what PS22 left behind: the three fresh users
// (last-created-users.json) and the 32 seeded RFIs / NCs
// (fixtures/drs/multi-role-seeded-records.json). Creates nothing, changes nothing.
//
// WHY THIS STAGE (and PS22) MATTER (app owner, 2026-12-10): this is the only
// place in the suite checking what an AGEL / SC / TPIA person sees on their
// dashboard, tiles and downloads once they hold SEVERAL roles across
// different user types — not just that the request flow completes (PS22),
// but that each role they switch into shows exactly the right records and
// data for THAT role. Every other dashboard-adjacent check in this suite
// runs on Pulse-Smoke's single-role fixed CI/EE/QI, which never exercises
// role-switching at all.
//
// For every person, in every role they hold (Switch role):
//   * the dashboard home loads (RFI / NC Distribution, TAT Summary, Detail
//     Records / Summary View; real totals for the hierarchy roles);
//   * every My Tasks tile, RFI and NC, opens its list (a single-number tile
//     equals the list's total);
//   * the notification bell opens the Notifications panel;
//   * the seeded records the role must see are listed - hierarchy roles see all
//     of them, CI / EE / QI only the ones they are in (their lists hold nothing
//     else of the seed);
//   * an approved RFI downloads its inspection checklist (PDF), an approved NC
//     its report, from the Actions column's download icon.
// Then, as the SC user's Contractor Incharge: every approved RFI / NC row shows all its data
// on desktop, and on a phone-sized screen every approved card shows its header
// and every field with a working Download button.
// Run PS22 first (fresh users + seeded records, ~1 h), then:
// npx cross-env DRS_ENV=dev playwright test tests/Pulse-Smoke/PS23_multi_role_dashboard.spec.js --project=pulse-smoke --workers=3
// ===========================================================================

const ENV = drsEnv();
const USERS = ((PLAN[ENV.key] || {}).users) || {};
const SEED = (PLAN[ENV.key] || {}).seed;
const EXPECT = ((PLAN[ENV.key] || {}).dashboard) || {};
const MOBILE = { viewport: { width: 430, height: 932 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const sq = (s) => String(s || '').replace(/\s+/g, '').toLowerCase();

// One window per person, in parallel (app owner, 2026-11-05): each person's
// roles run in order inside their own worker and Pulse login, the three people
// side by side. The desktop-row and mobile-card tests ride with the SC user
// (shortest queue; the Contractor Incharge is in every seeded record, so sees
// every approved one). Use --workers=3.
const CARD_USER = 'SCuserMULTI';

test.describe(`One person, several Pulse roles - dashboard (${ENV.key}) (75)`, () => {
  test.describe.configure({ mode: 'parallel' });
  const outDir = (...p) => path.resolve(__dirname, '../../test-results/75-downloads', ...p);

  for (const [prefix, spec] of Object.entries(USERS)) {
    test.describe(`${prefix}`, () => {
      test.describe.configure({ mode: 'serial' });
      let users, seeded, sessions, mobile;

      test.beforeAll(async ({ browser }) => {
        users = loadLastCreatedUsers({ env: environmentKey() });
        for (const p of Object.keys(USERS)) {
          if (!users[p]) throw new Error(`no ${p} recorded - run spec 74 first`);
        }
        seeded = loadSeeded();
        sessions = new Sessions(browser);
        mobile = new Sessions(browser, MOBILE);
      });

      test.afterAll(async () => {
        await sessions.closeAll();
        await mobile.closeAll();
      });

    for (const role of Object.keys(spec.roles)) {
      test(`${prefix} as ${role}: dashboard, tiles, notifications, records, downloads`, async () => {
        test.setTimeout(40 * 60 * 1000);
        const user = users[prefix];
        const page = await sessions.page(user);
        const listedNow = await listedRoles(page);
        test.skip(!listedNow.includes(role), `${role} was never granted to ${user.name} (e.g. the known Admin-not-offered-to-AGEL gap, see PS22) - nothing to check`);
        await switchRole(page, role);
        const { sees, hidden, unasserted } = visibility(seeded.records, prefix, role, USERS);
        const hierarchy = !unasserted && hidden.length === 0;

        await test.step('dashboard home loads', () => checkDashboardHome(page, { expectData: hierarchy }));

        await test.step('notification panel opens', async () => {
          const text = await checkNotifications(page);
          console.log(`  ${user.name} as ${role}: notifications "${text.slice(0, 120)}"`);
        });

        for (const kind of ['rfi', 'nc']) {
          await test.step(`${kind.toUpperCase()} tiles open`, async () => {
            console.log(`  ${user.name} as ${role} ${kind}: ${(await checkTiles(page, kind)).join(' | ')}`);
          });
        }

        if (unasserted) return;

        for (const kind of ['rfi', 'nc']) {
          await test.step(`${kind.toUpperCase()} seeded records: visible where they should be`, async () => {
            const mine = sees.filter((r) => r.kind === kind);
            const approved = mine.filter((r) => r.ends === 'approved');
            const others = mine.filter((r) => r.ends !== 'approved');
            for (const r of approved) {
              expect(await listed(page, kind, 'approved', r.code), `${r.key} ${r.code} in ${kind.toUpperCase()} Approved`).toBe(true);
            }
            if (hierarchy) {
              // Not approved: with somebody else, or (for the flow role they also hold) with them - either list.
              for (const r of others) {
                const where = (await listed(page, kind, 'pending-with-others', r.code)) || (await listed(page, kind, 'pending-with-me', r.code));
                expect(where, `${r.key} ${r.code} in a Pending list`).toBe(true);
              }
            } else {
              const all = new Set((await listCodes(page, kind, 'approved')).concat(await listCodes(page, kind, 'pending-with-others'), await listCodes(page, kind, 'pending-with-me')));
              for (const r of hidden.filter((x) => x.kind === kind)) {
                expect(all.has(r.code), `${r.key} ${r.code} must not be listed for ${role} (not in it)`).toBe(false);
              }
              for (const r of mine) expect(all.has(r.code), `${r.key} ${r.code} should be listed for ${role}`).toBe(true);
            }
          });

          await test.step(`${kind.toUpperCase()} approved record downloads`, async () => {
            const first = sees.find((r) => r.kind === kind && r.ends === 'approved');
            if (!first) { console.log(`  ${role}: no approved ${kind.toUpperCase()} to download`); return; }
            await page.goto(`${process.env.BASE_URL}/my-tasks/${kind}/list/approved`);
            await expect(page.getByText(kind === 'nc' ? /Total NCs:/i : /Total RFIs:/i).first()).toBeVisible({ timeout: 60000 });
            const file = await downloadFromRow(page, kind, first.code, outDir(prefix, role.replace(/\s+/g, '')));
            console.log(`  ${user.name} as ${role} downloaded ${file.name} (${file.bytes} bytes)`);
            expect(file.bytes, `${first.code} download is not empty`).toBeGreaterThan(1000);
            if (/\.pdf$/i.test(file.name)) expect(file.head, `${file.name} is a PDF`).toBe('%PDF-');
            if (kind === 'rfi') expect(file.name, 'RFI download is the checklist PDF').toMatch(/\.pdf$/i);
          });
        }
      });
    }

      if (prefix === CARD_USER) {
  // ---- Desktop rows: every approved record's row shows all its data -----------------
  test('desktop: every approved RFI / NC row shows all its data (Contractor Incharge)', async () => {
    test.setTimeout(30 * 60 * 1000);
    const page = await sessions.page(users[prefix]);
    await switchRole(page, 'Contractor Incharge');
    for (const kind of ['rfi', 'nc']) {
      await page.goto(`${process.env.BASE_URL}/my-tasks/${kind}/list/approved`);
      await expect(page.getByText(kind === 'nc' ? /Total NCs:/i : /Total RFIs:/i).first()).toBeVisible({ timeout: 60000 });
      for (const r of seeded.records.filter((x) => x.kind === kind && x.ends === 'approved')) {
        const { data, actions } = await readRow(page, kind, r.code);
        console.log(`  ${r.code}: ${JSON.stringify(data)} actions ${JSON.stringify(actions)}`);
        const text = sq(Object.values(data).join(' | '));
        const want = EXPECT[kind] || {};
        expect.soft(actions, `${r.code}: Actions column has view + download`).toEqual({ view: true, download: true });
        const empty = Object.entries(data).filter(([, v]) => !String(v || '').trim()).map(([h]) => h);
        expect.soft(empty, `${r.code}: columns with no value`).toEqual([]);
        for (const [what, value] of [
          ['code', r.code], ['status', 'Approved'], ['version', want.version], ['Work Location', SEED.workLocation],
          ['Work Area', kind === 'rfi' ? SEED.rfiWorkArea : SEED.ncWorkArea], ['package', want.package],
          ['contractor', USERS[r.ci].vendor], ['activity', want.activity], ['sub activity', want.subActivity],
        ]) {
          expect.soft(text, `${r.code}: row shows ${what} "${value}"`).toContain(sq(value));
        }
        // Who was in it: the reviewer / assignee names of this pair.
        const people = kind === 'rfi' ? [users[r.qi].name] : [users[r.qi].name];
        for (const name of people) expect.soft(text, `${r.code}: row shows ${name}`).toContain(sq(name));
      }
    }
  });

  // ---- Mobile cards: header + every field + a working Download ------------------------
  test('mobile: every approved RFI / NC card shows its header, every field and downloads', async () => {
    test.setTimeout(30 * 60 * 1000);
    const page = await mobile.page(users[prefix]);
    for (const kind of ['rfi', 'nc']) {
      await page.goto(`${process.env.BASE_URL}/my-tasks/${kind}/list/approved`);
      await expect(page.getByText(kind === 'nc' ? /Total NCs:/i : /Total RFIs:/i).first()).toBeVisible({ timeout: 90000 });
      const list = listPage(page, kind);
      for (const r of seeded.records.filter((x) => x.kind === kind && x.ends === 'approved')) {
        if (kind === 'nc') await list.scrollToCardByCode(r.code); else await list.scrollCardsUntil(list.cardByCode(r.code));
        const card = cardFor(page, kind, r.code);
        await card.scrollIntoViewIfNeeded();
        await expect(card, `${r.code}: card`).toBeVisible({ timeout: 30000 });
        const downloadName = kind === 'rfi' ? /Download PDF/i : /^\s*Download\s*$/i;
        await expandCard(card, downloadName);
        const text = sq(await card.innerText());
        const want = EXPECT[kind] || {};
        console.log(`  ${r.code} card: ${(await card.innerText()).replace(/\s+/g, ' ')}`);
        for (const [what, value] of [
          ['code (header)', r.code], ['version badge', want.version], ['Approved status', 'Approved'],
          ['Work Location label', 'Work Location'], ['Work Location', SEED.workLocation],
          ['Work Area label', 'Work Area'], ['Work Area', kind === 'rfi' ? SEED.rfiWorkArea : SEED.ncWorkArea],
          ['Package label', 'Package'], ['Package', want.package],
          ['Contractor Name label', 'Contractor Name'], ['Contractor', USERS[r.ci].vendor],
          ['Activity label', 'Activity'], ['Activity', want.activity],
          ['Sub-Activity label', 'Sub-Activity'], ['Sub-Activity', want.subActivity],
          ['Created at label', 'Created at'], ['Last updated on label', 'Last updated on'],
          ['CIC chip', 'CIC'], ['CI name', users[r.ci].name],
          ['EE chip', 'EE'], ['EE name', users[r.ee].name],
          ['QI chip', 'QI'], ['QI name', users[r.qi].name],
          ['View button', 'View'], ['Download button', kind === 'rfi' ? 'Download PDF' : 'Download'],
        ]) {
          expect.soft(text, `${r.code} card shows ${what} "${value}"`).toContain(sq(value));
        }
        expect.soft(await card.innerText(), `${r.code}: created / updated times and "ago"`).toMatch(/\d{1,2}:\d{2}\s*[AP]M[\s\S]*ago/i);
        const download = card.getByRole('button', { name: downloadName });
        const file = await clickAndSave(page, download, outDir('mobile'), `${kind}-${r.code}-mobile`);
        console.log(`  ${r.code} mobile download ${file.name} (${file.bytes} bytes)`);
        expect.soft(file.bytes, `${r.code}: mobile download is not empty`).toBeGreaterThan(1000);
        if (/\.pdf$/i.test(file.name)) expect.soft(file.head, `${file.name} is a PDF`).toBe('%PDF-');
      }
    }
  });
      }
    });
  }
});
