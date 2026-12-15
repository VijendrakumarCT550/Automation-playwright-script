/**
 * DOM INSPECTOR — NOT a test. Answers: where do the NEW optional "Remark" and
 * "PDMS Link" fields (app owner, 2026-12-09) actually render on the Create RFI
 * form — Page 1 (alongside Sub-Contractor Name) or Page 2 (the checklist /
 * submit page), and what are their real locators/placeholders/validation?
 *
 * App owner's description: "Contractor In-charges can add an optional Remark
 * and a PDMS Link (adani.com https links only) when creating or resubmitting
 * an RFI. Both appear on the RFI view and the approved checklist PDF when
 * filled in." CORRECTION (same session): the link validation today is
 * adani.com-domain-only — https-only is a planned FUTURE change, not shipped.
 *
 * SAFE TO RUN REPEATEDLY: fills Page 1 through a Work Section pick (which
 * the app ties to that (checkpoint, Work Section) pair the moment it's
 * selected — RFICreatePage.selectWorkSection's own comment), then properly
 * cancels via discardCreateForm (Cancel -> confirm "Yes"), which is what
 * actually releases it. Never submits, so no RFI/code is created.
 */
const { test, expect } = require('@playwright/test');
const { loginAsRole } = require('../../utils/helpers');
const { discardCreateForm } = require('../../utils/rfi-dependency-flow');
const { envAssignees } = require('../../utils/create-data');
const MyTasksPage   = require('../../pages/MyTasksPage');
const RFICreatePage = require('../../pages/RFICreatePage');

const FORM = {
  workLocation:         'S05b',
  package:              'Civil',
  workArea:             'BL01',
  assignees:            envAssignees(['EE', 'QI']),
  subPackage:           'Piling (MMS, Inverter, LT Cable Hangers)',
  activity:             'Piling - MMS',
  subActivity:          'Piling - MMS',
  inspectionCheckpoint: 'Pre Pour Inspection - Pile',
  inspectionChecklist:  'Micro Pile Checklist',
  workSection:          '__random__',
};

// Scans the whole page for anything mentioning remark/PDMS and dumps enough
// of each hit's surrounding markup to tell a label from an input from a link.
async function dumpCandidates(page, tag) {
  const hits = await page.evaluate(() => {
    const out = [];
    const all = document.querySelectorAll('body *');
    for (const el of all) {
      const own = Array.from(el.childNodes)
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent.trim())
        .join(' ').trim();
      const ph = el.getAttribute && el.getAttribute('placeholder');
      const text = (own || ph || '');
      if (/remark|pdms/i.test(text)) {
        out.push({
          tag: el.tagName,
          text: text.slice(0, 120),
          placeholder: ph || null,
          outerHTMLSnippet: el.outerHTML.slice(0, 300),
        });
      }
    }
    return out;
  });
  console.log(`\n=== [${tag}] remark/PDMS candidates: ${hits.length} ===`);
  for (const h of hits) console.log(JSON.stringify(h));
  return hits;
}

test('inspect: where do Remark + PDMS Link render on Create RFI (Page 1 vs checklist page)', async ({ browser }) => {
  test.setTimeout(10 * 60 * 1000);
  const context = await browser.newContext({ permissions: ['geolocation', 'camera'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
  const page = await context.newPage();
  await loginAsRole(page, 'CI');

  const myTasks = new MyTasksPage(page);
  await myTasks.clickCreateRFI();
  const rfiCreate = new RFICreatePage(page);
  await rfiCreate.fillForm(FORM);

  const page1Hits = await dumpCandidates(page, 'Page 1, before Proceed');

  await rfiCreate.clickProceed();
  await page.waitForTimeout(2000);
  const page2Hits = await dumpCandidates(page, 'Checklist page, after Proceed');

  console.log(`\nSUMMARY: Page1 hits=${page1Hits.length}, ChecklistPage hits=${page2Hits.length}`);

  // Always try to release the Work Section properly, success or failure above.
  const discarded = await discardCreateForm(page).catch((e) => {
    console.log(`discardCreateForm threw: ${e.message}`);
    return false;
  });
  console.log(`discardCreateForm result: ${discarded}`);

  await context.close();
});
