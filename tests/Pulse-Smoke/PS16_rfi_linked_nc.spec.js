// ===========================================================================
// Pulse-Smoke, Stage 16 — RFI <-> LINKED NC, all 3 proven scenarios, on
// Pulse-Smoke's own fixed roster. Desktop only (matches the upstream specs'
// own scope — none of 26/27/28 were ever built for mobile).
//
// Port of tests/specs/26_rfi_linked_nc_lifecycle.spec.js (+ .body.js),
// 27_rfi_linked_nc_multi.spec.js, 28_rfi_linked_nc_reject_rounds.spec.js,
// reusing tests/utils/linked-nc-flow.js's shared `createLinkedNcFlow`
// DIRECTLY (it already takes `page`/`note` as parameters and accepts a
// `fixture` override per call — no copy needed, no engine edits).
//
// THE FEATURE (app owner's own words): QI rejects an RFI and raises one or
// more NCs against the RFI checklist questions at rejection time, one NC per
// question. CI provides root cause/corrective action and submits; the NC
// then goes through EE then QI approval, with rejections flowing back to CI
// for resubmission. THE RFI CANNOT BE RESUBMITTED UNTIL EVERY LINKED NC IS
// FINALLY APPROVED. A linked NC raised this way gets NO assignee pickers —
// the RFI's own CI/EE/QI are auto-assigned to it.
//
// THREE SCENARIOS, each proving something the others structurally cannot
// (see linked-nc-flow.js's own header for the full reasoning):
//   1. SINGLE NC  — the gate blocks while open, releases once approved.
//   2. TWO NCs    — approving only ONE must NOT release the RFI ("ALL",
//                   not "ANY" — invisible with only one NC in play).
//   3. REJECT ROUNDS — a linked NC bouncing (EE reject, then QI reject)
//                   must keep the RFI blocked throughout, and release
//                   correctly once finally approved (not leave stuck state).
//
// GROUND: S05b / BL02 — a FRESH Work Area on the RFI family's own ground
// (BL01 is PS07-10's heavily-consumed area; BL02 keeps this spec's 3 RFIs +
// their linked NCs from competing with those specs' leftover work sections).
// Same package/activity as the rest of the RFI family (Civil / Piling - MMS
// / Micro Pile Checklist) — already SO-mapped/WAM'd across BL01-BL20 by
// PS05/PS06.
// ===========================================================================
const { test, expect } = require('@playwright/test');
const { loginAsFlowUser } = require('../utils/helpers');
const { pulseSmokeUser } = require('../utils/pulse-smoke-users');
const { createLinkedNcFlow, linkedNcData } = require('../utils/linked-nc-flow');

const WORK_LOCATION = 'S05b';
const WORK_AREA = 'BL02';

// Mirrors linked-nc-flow.js's own FIXTURE shape ({ baseData, checkpoint })
// exactly, but ground + assignees come from Pulse-Smoke's fixed roster
// instead of RFI_DATA's env-driven getters.
function makeFixture() {
  const EE = pulseSmokeUser('EE');
  const QI = pulseSmokeUser('QI');
  return {
    baseData: {
      workLocation: WORK_LOCATION,
      workArea: WORK_AREA,
      package: 'Civil',
      subPackage: 'Piling (MMS, Inverter, LT Cable Hangers)',
      activity: 'Piling - MMS',
      subActivity: 'Piling - MMS',
      rfiQuantity: null,
      unit: null,
      subContractor: null,
      assignees: { EE: EE.name, QI: QI.name },
    },
    checkpoint: {
      name: 'Pre Pour Inspection - Pile',
      checklist: 'Micro Pile Checklist',
    },
  };
}

function makeLoginAs(page) {
  return async function loginAs(role) {
    const { email, password } = pulseSmokeUser(role);
    await loginAsFlowUser(page, email, password);
  };
}

// REPLACES flow.ncCodesInPendingWithMe() everywhere in this file.
//
// linked-nc-flow.js's own ncCodesInPendingWithMe() reads whatever rows are
// CURRENTLY RENDERED in the virtualized "Pending with me" grid, with no
// scroll at all. That is fine on the .env CI/EE/QI accounts the original
// specs 26/27/28 run on (small queues, everything fits in the initial
// render), but FAILED LIVE here: Pulse-Smoke's fixed CI account has
// accumulated many leftover pending NCs from PS11/PS12/PS13 (those specs
// deliberately only test creation/drafts, never drive the NC to
// completion — see their own headers), and NCListPage.js's own documented
// behavior is that newly created/modified rows sort to the BOTTOM of
// "Pending with me" and stay virtualized out of the DOM until scrolled
// down. With a big backlog ahead of it, a freshly-created linked NC simply
// wasn't in the unscrolled read at all — not a missing/late row, an
// UNREACHED one. Scrolls incrementally (same technique as
// linked-nc-flow.js's own openRfiRow) collecting codes at every step,
// rather than jumping straight to the bottom, since a virtualized grid
// renders a WINDOW and jumping past it can skip rows in the middle.
async function allNcCodesInPendingWithMe(page, flow) {
  await flow.openNcPendingWithMe();
  const codes = new Set();
  for (let i = 0; i < 60; i += 1) {
    const rows = await page.locator('[role="row"]').allInnerTexts().catch(() => []);
    for (const row of rows) {
      for (const match of row.matchAll(/NC-[A-Za-z0-9-]+/g)) codes.add(match[0]);
    }
    const atEnd = await page.locator('[role="grid"]:not([data-scope="date-picker"])').first()
      .evaluate((el) => {
        const body = el.querySelector('.rdg-row')?.parentElement || el;
        const before = body.scrollTop;
        body.scrollTop = before + 300;
        return body.scrollTop === before;
      }).catch(() => true);
    await page.waitForTimeout(200);
    if (atEnd) break;
  }
  return [...codes];
}

// All three scenarios below share the SAME CI/EE/QI accounts (Pulse-Smoke's
// fixed roster) — exactly the concurrency hazard PS15 hit and fixed (see its
// header comment). Three separate top-level describes, each only serial
// WITHIN itself, would let Playwright interleave scenario 16a's and 16b's
// steps across workers, same account, same time. One shared serial parent
// closes that gap, independent of --workers.
test.describe('Pulse-Smoke Stage 16 - RFI linked NC (all 3 scenarios, serial)', () => {
  test.describe.configure({ mode: 'serial' });

  describeScenario16a();
  describeScenario16b();
  describeScenario16c();
});

// ===========================================================================
// SCENARIO 1 — G-01: single linked NC, the gate in both directions
// ===========================================================================
function describeScenario16a() {
 test.describe('16a - single NC', () => {
  test.describe.configure({ mode: 'serial' });
  const NOT_OK_ITEM = 0;
  const LINKED_NC = linkedNcData('PS16a');
  let context, page, flow, loginAs;
  let rfiCode = null;
  let ncCode = null;
  let ncCodesBefore = [];

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext({
      permissions: ['geolocation', 'camera'],
      geolocation: { latitude: 23.0225, longitude: 72.5714 },
    });
    page = await context.newPage();
    loginAs = makeLoginAs(page);
    flow = createLinkedNcFlow({ page, note: (m) => console.log(`  ${m}`) });
  });

  test.afterAll(async () => {
    if (context) await context.close();
  });

  test('1. CI raises an RFI and EE approves it through to QI', async () => {
    test.setTimeout(25 * 60 * 1000);
    await loginAs('CI');
    ncCodesBefore = await allNcCodesInPendingWithMe(page, flow);
    const raised = await flow.raiseRfiToQi({ fixture: makeFixture(), observation: 'OK - PS16a single linked NC', loginAs });
    rfiCode = raised.rfiCode;
  });

  test('2. QI rejects the RFI and raises a linked NC on a Not-Ok checklist item', async () => {
    test.setTimeout(25 * 60 * 1000);
    expect(rfiCode, 'step 1 must have produced an RFI').toBeTruthy();
    await loginAs('QI');
    await flow.openRfiRow(rfiCode);
    await flow.rejectWithLinkedNcs(rfiCode, [{ index: NOT_OK_ITEM, remark: 'Not Ok - PS16a', nc: LINKED_NC }]);
  });

  test("3. the linked NC reaches CI, carrying QI's details", async () => {
    test.setTimeout(25 * 60 * 1000);
    await loginAs('CI');
    const after = await allNcCodesInPendingWithMe(page, flow);
    const created = after.filter((c) => !ncCodesBefore.includes(c));
    const leftovers = after.filter((c) => ncCodesBefore.includes(c));
    const found = await flow.findLinkedNc(created, leftovers, LINKED_NC.description);
    expect(found.code, `No NC in CI's queue carries QI's description. Checked: ${found.tried.join(' | ')}`).toBeTruthy();
    ncCode = found.code;
  });

  test('4. CI cannot resubmit the RFI while the linked NC is open', async () => {
    test.setTimeout(25 * 60 * 1000);
    const attempt = await flow.attemptRfiResubmit(rfiCode, 'PS16a resubmit attempt while NC open');
    expect(attempt.submitted, `RULE VIOLATED: resubmitted ${rfiCode} with ${ncCode} still open`).toBe(false);
  });

  test('5. CI responds to the linked NC', async () => {
    test.setTimeout(25 * 60 * 1000);
    await loginAs('CI');
    await flow.ciRespondToNc(ncCode, 'PS16a');
  });

  test('6. EE approves the linked NC', async () => {
    test.setTimeout(25 * 60 * 1000);
    await loginAs('EE');
    await flow.reviewNc(ncCode, 'EE', 'approve');
  });

  test('7. QI approves the linked NC, closing it', async () => {
    test.setTimeout(25 * 60 * 1000);
    await loginAs('QI');
    await flow.reviewNc(ncCode, 'QI', 'approve');
  });

  test('8. with the linked NC approved, CI CAN now resubmit the RFI', async () => {
    test.setTimeout(25 * 60 * 1000);
    await loginAs('CI');
    const attempt = await flow.attemptRfiResubmit(rfiCode, 'PS16a resubmit after NC approved');
    expect(attempt.submitted, `${ncCode} is approved — ${rfiCode} should be resubmittable now`).toBe(true);
  });
 });
}

// ===========================================================================
// SCENARIO 2 — G-27: TWO linked NCs — approving only one must NOT release
// ===========================================================================
function describeScenario16b() {
 test.describe('16b - two NCs', () => {
  test.describe.configure({ mode: 'serial' });
  const ITEMS = [0, 1];
  const NC_DATA_BY_ITEM = ITEMS.map((i) => linkedNcData(`PS16b item ${i + 1}`));
  let context, page, flow, loginAs;
  let rfiCode = null;
  let ncCodes = [];
  let ncCodesBefore = [];

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext({
      permissions: ['geolocation', 'camera'],
      geolocation: { latitude: 23.0225, longitude: 72.5714 },
    });
    page = await context.newPage();
    loginAs = makeLoginAs(page);
    flow = createLinkedNcFlow({ page, note: (m) => console.log(`  ${m}`) });
  });

  test.afterAll(async () => {
    if (context) await context.close();
  });

  test('1. CI raises an RFI and EE approves it through to QI', async () => {
    test.setTimeout(25 * 60 * 1000);
    await loginAs('CI');
    ncCodesBefore = await allNcCodesInPendingWithMe(page, flow);
    const raised = await flow.raiseRfiToQi({ fixture: makeFixture(), observation: 'OK - PS16b multi linked NC', loginAs });
    rfiCode = raised.rfiCode;
  });

  test('2. QI rejects the RFI raising TWO linked NCs, one per checklist question', async () => {
    test.setTimeout(25 * 60 * 1000);
    expect(rfiCode, 'step 1 must have produced an RFI').toBeTruthy();
    await loginAs('QI');
    await flow.openRfiRow(rfiCode);
    await flow.rejectWithLinkedNcs(rfiCode, ITEMS.map((index, i) => ({
      index, remark: `Not Ok - PS16b item ${i + 1}`, nc: NC_DATA_BY_ITEM[i],
    })));
  });

  test('3. BOTH NCs reach CI as separate records', async () => {
    test.setTimeout(25 * 60 * 1000);
    await loginAs('CI');
    const after = await allNcCodesInPendingWithMe(page, flow);
    const created = after.filter((c) => !ncCodesBefore.includes(c));
    const leftovers = after.filter((c) => ncCodesBefore.includes(c));
    for (let i = 0; i < NC_DATA_BY_ITEM.length; i += 1) {
      const already = ncCodes.slice();
      const found = await flow.findLinkedNc(
        created.filter((c) => !already.includes(c)),
        leftovers.filter((c) => !already.includes(c)),
        NC_DATA_BY_ITEM[i].description
      );
      expect(found.code, `No NC carries panel ${i + 1}'s description. Checked: ${found.tried.join(' | ')}`).toBeTruthy();
      ncCodes.push(found.code);
    }
    expect(new Set(ncCodes).size, `Both items produced the same NC record (${ncCodes.join(', ')})`).toBe(2);
  });

  test('4. with BOTH NCs open, CI cannot resubmit the RFI', async () => {
    test.setTimeout(25 * 60 * 1000);
    const attempt = await flow.attemptRfiResubmit(rfiCode, 'PS16b resubmit, both NCs open');
    expect(attempt.submitted, `Resubmitted ${rfiCode} while BOTH NCs (${ncCodes.join(', ')}) open`).toBe(false);
  });

  test('5. the FIRST linked NC is driven to full approval (CI -> EE -> QI)', async () => {
    test.setTimeout(25 * 60 * 1000);
    await loginAs('CI');
    await flow.ciRespondToNc(ncCodes[0], 'PS16b NC #1');
    await loginAs('EE');
    await flow.reviewNc(ncCodes[0], 'EE', 'approve');
    await loginAs('QI');
    await flow.reviewNc(ncCodes[0], 'QI', 'approve');
  });

  test('6. one NC approved is NOT enough — the RFI stays blocked', async () => {
    test.setTimeout(25 * 60 * 1000);
    await loginAs('CI');
    const attempt = await flow.attemptRfiResubmit(rfiCode, 'PS16b resubmit, one NC still open');
    expect(
      attempt.submitted,
      `RULE VIOLATED — "ALL linked NCs" not enforced: ${ncCodes[0]} approved, ${ncCodes[1]} still open, ` +
      `but CI could resubmit ${rfiCode}.`
    ).toBe(false);
  });

  test('7. the SECOND linked NC is approved, and the RFI is released', async () => {
    test.setTimeout(25 * 60 * 1000);
    await loginAs('CI');
    await flow.ciRespondToNc(ncCodes[1], 'PS16b NC #2');
    await loginAs('EE');
    await flow.reviewNc(ncCodes[1], 'EE', 'approve');
    await loginAs('QI');
    await flow.reviewNc(ncCodes[1], 'QI', 'approve');

    await loginAs('CI');
    const attempt = await flow.attemptRfiResubmit(rfiCode, 'PS16b resubmit after both NCs approved');
    expect(attempt.submitted, `Both NCs (${ncCodes.join(', ')}) approved — ${rfiCode} should be resubmittable`).toBe(true);
  });
 });
}

// ===========================================================================
// SCENARIO 3 — G-27b: a linked NC being rejected back to CI (twice), the
// RFI must stay blocked throughout and release correctly afterward
// ===========================================================================
function describeScenario16c() {
 test.describe('16c - reject rounds', () => {
  test.describe.configure({ mode: 'serial' });
  const NOT_OK_ITEM = 0;
  const LINKED_NC = linkedNcData('PS16c reject rounds');
  let context, page, flow, loginAs;
  let rfiCode = null;
  let ncCode = null;
  let ncCodesBefore = [];

  async function expectStillBlocked(stage) {
    await loginAs('CI');
    const attempt = await flow.attemptRfiResubmit(rfiCode, `PS16c resubmit attempt — ${stage}`);
    expect(
      attempt.submitted,
      `RULE VIOLATED at "${stage}": resubmitted ${rfiCode} while ${ncCode} was NOT yet approved.`
    ).toBe(false);
  }

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext({
      permissions: ['geolocation', 'camera'],
      geolocation: { latitude: 23.0225, longitude: 72.5714 },
    });
    page = await context.newPage();
    loginAs = makeLoginAs(page);
    flow = createLinkedNcFlow({ page, note: (m) => console.log(`  ${m}`) });
  });

  test.afterAll(async () => {
    if (context) await context.close();
  });

  test('1. CI raises an RFI, EE approves, and QI rejects it with a linked NC', async () => {
    test.setTimeout(30 * 60 * 1000);
    await loginAs('CI');
    ncCodesBefore = await allNcCodesInPendingWithMe(page, flow);
    const raised = await flow.raiseRfiToQi({ fixture: makeFixture(), observation: 'OK - PS16c reject rounds', loginAs });
    rfiCode = raised.rfiCode;

    await loginAs('QI');
    await flow.openRfiRow(rfiCode);
    await flow.rejectWithLinkedNcs(rfiCode, [{ index: NOT_OK_ITEM, remark: 'Not Ok - PS16c', nc: LINKED_NC }]);
  });

  test('2. the linked NC reaches CI, who responds with root cause and corrective action', async () => {
    test.setTimeout(25 * 60 * 1000);
    await loginAs('CI');
    const after = await allNcCodesInPendingWithMe(page, flow);
    const created = after.filter((c) => !ncCodesBefore.includes(c));
    const leftovers = after.filter((c) => ncCodesBefore.includes(c));
    const found = await flow.findLinkedNc(created, leftovers, LINKED_NC.description);
    expect(found.code, `No NC carries QI's description. Checked: ${found.tried.join(' | ')}`).toBeTruthy();
    ncCode = found.code;
    await flow.ciRespondToNc(ncCode, 'PS16c round 1');
  });

  test('3. EE REJECTS the linked NC, and it flows back to CI', async () => {
    test.setTimeout(25 * 60 * 1000);
    await loginAs('EE');
    await flow.reviewNc(ncCode, 'EE', 'reject', 'PS16c - EE rejection, root cause not adequate');
    await loginAs('CI');
    const queue = await allNcCodesInPendingWithMe(page, flow);
    expect(queue.includes(ncCode), `${ncCode} was rejected by EE but is not back in CI's queue`).toBe(true);
  });

  test('4. the RFI is STILL blocked while the rejected NC is unresolved', async () => {
    test.setTimeout(25 * 60 * 1000);
    await expectStillBlocked('after EE rejected the NC');
  });

  test('5. CI resubmits the NC, EE approves it, and QI REJECTS it', async () => {
    test.setTimeout(30 * 60 * 1000);
    await loginAs('CI');
    await flow.ciRespondToNc(ncCode, 'PS16c round 2 (after EE rejection)');
    await loginAs('EE');
    await flow.reviewNc(ncCode, 'EE', 'approve');
    await loginAs('QI');
    await flow.reviewNc(ncCode, 'QI', 'reject', 'PS16c - QI rejection, corrective action insufficient');

    await loginAs('CI');
    const queue = await allNcCodesInPendingWithMe(page, flow);
    expect(queue.includes(ncCode), `${ncCode} was rejected by QI but is not back in CI's queue`).toBe(true);
  });

  test('6. the RFI is STILL blocked after the second bounce', async () => {
    test.setTimeout(25 * 60 * 1000);
    await expectStillBlocked('after QI rejected the NC');
  });

  test('7. CI resubmits once more, both reviewers approve, and the RFI is released', async () => {
    test.setTimeout(30 * 60 * 1000);
    await loginAs('CI');
    await flow.ciRespondToNc(ncCode, 'PS16c round 3 (after QI rejection)');
    await loginAs('EE');
    await flow.reviewNc(ncCode, 'EE', 'approve');
    await loginAs('QI');
    await flow.reviewNc(ncCode, 'QI', 'approve');

    await loginAs('CI');
    const attempt = await flow.attemptRfiResubmit(rfiCode, 'PS16c resubmit after a bounced NC was approved');
    expect(
      attempt.submitted,
      `${ncCode} was rejected twice and is now approved — ${rfiCode} should be resubmittable`
    ).toBe(true);
  });
 });
}
