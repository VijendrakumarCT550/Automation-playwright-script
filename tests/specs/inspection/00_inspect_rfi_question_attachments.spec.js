const { test, expect } = require('@playwright/test');
const fs = require('fs');
const path = require('path');
const { createSessionFactory } = require('../../utils/reassign-session');
const { openFromPendingWithMe } = require('../../utils/rfi-nav');
const { createData, resolveUser, resolveAssignees, readRecordCode } = require('../../utils/create-data');
const MyTasksPage = require('../../pages/MyTasksPage');
const RFICreatePage = require('../../pages/RFICreatePage');
const RFIChecklistPage = require('../../pages/RFIChecklistPage');
const RFIReviewPage = require('../../pages/RFIReviewPage');

// THROWAWAY INSPECTOR — per-QUESTION RFI checklist attachments (app owner,
// 2026-11-02). The RFI flow will attach n images to question q of TC-n's
// checklist, move them to the next question on every resubmit and REMOVE the
// old ones, and assert what EE / QI see per question. The suite only counts
// images page-wide today, so this one run maps, on pulse-qa with the new-model
// users (A-06c):
//   1. CI checklist: the per-question container (the element holding exactly one
//      "Use Camera" box), its question text, and the thumbnail's remove control;
//      attach 1 image on Q1, submit;
//   2. EE review: per-question image counts; reject from the checklist page;
//   3. CI resubmit: are the Q1 image(s) still there, can they be removed? Remove
//      them, attach 2 on Q2, resubmit;
//   4. EE, then QI: per-question counts; both approve (the RFI ends closed).
// One RFI, one Work Section. Every screen is dumped.
//
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/inspection/00_inspect_rfi_question_attachments.spec.js --workers=1

const OUT = path.resolve(__dirname, '../../../inspect-output/rfi-question-attachments');
const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;
const summary = {};

async function dump(page, name) {
  fs.mkdirSync(OUT, { recursive: true });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true }).catch(() => {});
  const aria = await page.locator('body').ariaSnapshot({ timeout: 20000 }).catch((e) => `ariaSnapshot failed: ${e.message}`);
  fs.writeFileSync(path.join(OUT, `${name}.aria.txt`), `URL: ${page.url()}\n\n${aria}`);
}

// Tags every question's container with data-auto-q="1..N" and describes each:
// the container is the highest ancestor of a "Use Camera" box that still holds
// only that one box (its parent holds several = the list of questions).
async function mapQuestions(page) {
  return page.evaluate(() => {
    const leaves = [...document.querySelectorAll('body *')]
      .filter((el) => el.children.length === 0 && /use camera/i.test(el.textContent || ''));
    const count = (el) => [...el.querySelectorAll('*')]
      .filter((n) => n.children.length === 0 && /use camera/i.test(n.textContent || '')).length;
    return leaves.map((leaf, i) => {
      let box = leaf;
      while (box.parentElement && count(box.parentElement) === 1) box = box.parentElement;
      box.setAttribute('data-auto-q', String(i + 1));
      const imgs = [...box.querySelectorAll('img')];
      return {
        q: i + 1,
        tag: box.tagName.toLowerCase(),
        attrs: [...box.attributes].map((a) => `${a.name}=${a.value}`).join(' ').slice(0, 200),
        text: (box.innerText || '').replace(/\s+/g, ' ').slice(0, 120),
        images: imgs.length,
        imgSrcKinds: imgs.map((im) => (im.src || '').slice(0, 30)),
        buttons: [...box.querySelectorAll('button, [role="button"]')].map((b) =>
          `${(b.getAttribute('aria-label') || b.innerText || '').trim().slice(0, 30)}|${[...b.querySelectorAll('svg')].map((s) => s.getAttribute('class')).join(',')}`),
        viewAttachments: /view attachments/i.test(box.innerText || ''),
      };
    });
  });
}

function brief(map) {
  return map.map((m) => `Q${m.q}:${m.images}`).join(' ');
}

test.describe.configure({ mode: 'serial' });

test.describe('RFI per-question attachments - inspection', () => {
  const data = createData() || {};
  test.skip(!data.rfi, 'needs the qa block of tests/fixtures/pulse-create-data.json');
  let sessions, code;
  const users = {};

  test.beforeAll(async ({ browser }) => {
    sessions = createSessionFactory(browser, { log: (m) => console.log(`  ${m}`) });
    users.CI = resolveUser(data.rfi.creator);
    users.EE = resolveUser(data.rfi.assignees.EE);
    users.QI = resolveUser(data.rfi.assignees.QI);
  });

  test.afterAll(async () => {
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
    if (sessions) await sessions.close();
  });

  async function attachTo(page, q, n) {
    const checklist = new RFIChecklistPage(page);
    for (let i = 0; i < n; i += 1) {
      await mapQuestions(page);
      await checklist.capturePhoto(page.locator(`[data-auto-q="${q}"]`));
      await page.waitForTimeout(1500);
    }
  }

  test('1. CI: map the checklist questions, attach 1 image on Q1, submit', async () => {
    test.setTimeout(30 * 60 * 1000);
    const page = await sessions.actAs(users.CI.email, PASSWORD);
    await new MyTasksPage(page).waitForLoad();
    await new MyTasksPage(page).clickCreateRFI();
    const form = new RFICreatePage(page);
    await form.fillForm({ ...data.rfi.form, assignees: resolveAssignees(data.rfi.assignees) });
    await form.clickProceed();
    const checklist = new RFIChecklistPage(page);
    await checklist.fillAllObservations('OK - question attachments inspection', true);

    summary.ciBefore = await mapQuestions(page);
    console.log(`  CI checklist: ${summary.ciBefore.length} questions; first: ${JSON.stringify(summary.ciBefore[0])}`);
    await dump(page, '1-ci-checklist-before');

    await attachTo(page, 1, 1);
    summary.ciAfterAttach = await mapQuestions(page);
    console.log(`  after 1 image on Q1: ${brief(summary.ciAfterAttach)}`);
    console.log(`  Q1 container now: ${JSON.stringify(summary.ciAfterAttach[0])}`);
    await dump(page, '2-ci-q1-attached');

    await checklist.submitRFI();
    const id = (page.url().match(/rfi\/([a-f0-9-]+)\/view/i) || [])[1];
    code = await readRecordCode(page, 'rfi', id, await form.getVisibleCode().catch(() => null));
    summary.code = code;
    console.log(`  submitted ${code}`);
  });

  test('2. EE: per-question counts, then reject from the checklist page', async () => {
    test.setTimeout(30 * 60 * 1000);
    const page = await sessions.actAs(users.EE.email, PASSWORD);
    await openFromPendingWithMe(page, code);
    const review = new RFIReviewPage(page);
    await review.goToChecklistPage().catch(() => {});
    await review.expandAllChecklist().catch(() => {});
    summary.eeRound1 = await mapQuestions(page);
    console.log(`  EE sees: ${brief(summary.eeRound1)}; Q1: ${JSON.stringify(summary.eeRound1[0])}`);
    await dump(page, '3-ee-review-round1');
    await review.rejectFromChecklistPage('Inspection: rejecting to see the resubmit checklist');
    console.log('  EE rejected from the checklist page');
  });

  test('3. CI resubmit: what is kept, remove Q1 image(s), attach 2 on Q2, resubmit', async () => {
    test.setTimeout(30 * 60 * 1000);
    const page = await sessions.actAs(users.CI.email, PASSWORD);
    await openFromPendingWithMe(page, code);
    if (!page.url().includes('/re-submit')) {
      await page.getByRole('button', { name: /resubmit|edit/i }).first().click();
      await page.waitForLoadState('networkidle');
    }
    const form = new RFICreatePage(page);
    await form.clickProceed();
    const checklist = new RFIChecklistPage(page);
    await checklist.fillAllObservations('OK - question attachments inspection (resubmit)', true).catch(() => {});

    summary.ciResubmitBefore = await mapQuestions(page);
    console.log(`  CI resubmit checklist keeps: ${brief(summary.ciResubmitBefore)}; Q1: ${JSON.stringify(summary.ciResubmitBefore[0])}`);
    await dump(page, '4-ci-resubmit-before');

    // Remove every image on Q1: try a labelled remove/delete control, then an
    // "x" icon button next to the thumbnail.
    const q1 = page.locator('[data-auto-q="1"]');
    const removeCandidates = q1.locator(
      'button[aria-label*="remove" i], button[aria-label*="delete" i], button:has(svg.lucide-x), button:has(svg.lucide-trash), button:has(svg.lucide-trash-2), [role="button"]:has(svg.lucide-x)'
    );
    summary.removeControlsOnQ1 = await removeCandidates.count();
    for (let i = 0; i < 5 && (await q1.locator('img').count()) > 0; i += 1) {
      const btn = removeCandidates.first();
      if (!(await btn.count())) break;
      await btn.click({ force: true });
      await page.waitForTimeout(1000);
      // A confirm popup may follow.
      const yes = page.getByRole('button', { name: /^\s*(yes|confirm|remove|delete)\s*$/i }).first();
      if (await yes.isVisible().catch(() => false)) { await yes.click(); await page.waitForTimeout(800); }
      await mapQuestions(page);
    }
    summary.ciAfterRemove = await mapQuestions(page);
    console.log(`  remove controls on Q1: ${summary.removeControlsOnQ1}; after removing: ${brief(summary.ciAfterRemove)}`);
    await dump(page, '5-ci-resubmit-q1-removed');

    await attachTo(page, 2, 2);
    summary.ciResubmitAfter = await mapQuestions(page);
    console.log(`  after 2 images on Q2: ${brief(summary.ciResubmitAfter)}`);
    await dump(page, '6-ci-resubmit-q2-attached');
    await checklist.submitRFI();
    const id = (page.url().match(/rfi\/([a-f0-9-]+)\/view/i) || [])[1];
    code = await readRecordCode(page, 'rfi', id, await form.getVisibleCode().catch(() => null));
    summary.codeAfterResubmit = code;
    console.log(`  resubmitted -> ${code}`);
  });

  for (const role of ['EE', 'QI']) {
    test(`4. ${role}: per-question counts after the resubmit, then approve`, async () => {
      test.setTimeout(30 * 60 * 1000);
      const page = await sessions.actAs(users[role].email, PASSWORD);
      await openFromPendingWithMe(page, code);
      const review = new RFIReviewPage(page);
      await review.goToChecklistPage().catch(() => {});
      await review.expandAllChecklist().catch(() => {});
      summary[`${role}Round2`] = await mapQuestions(page);
      console.log(`  ${role} sees: ${brief(summary[`${role}Round2`])}`);
      await dump(page, `7-${role.toLowerCase()}-review-round2`);
      await review.approve();
      console.log(`  ${role} approved ${code}`);
    });
  }
});
