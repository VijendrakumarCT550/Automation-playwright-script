// ===========================================================================
// 23 v2 — RFI DATA INTEGRITY ON THE NEW ASSIGNMENT MODEL.
// Copy of 23_rfi_data_integrity.spec.js (original untouched). Same two tests
// (create; reject -> resubmit) and the same field checks, plus, on the new model:
//   * CI / EE / QI are the .env CI_ / EE_ / QI_ users (on pulse-qa the CR batch
//     of specs 56/57); the CI PICKS the EE and QI on the create form (the shared
//     createNewRfi does it, from EE_NAME / QI_NAME);
//   * NEW CHECK, routing: the record's list row (Contractor Incharge / Assigned
//     EE / Assigned QI) names exactly the CI and the two PICKED users - in the
//     CI's Pending with others after create and after resubmit, and in the EE's
//     and QI's Pending with me before each of their turns. (Desktop shows no
//     workflow strip on the record itself.)
//   * NEW CHECK, images per question: the create puts photos on Q2 (1) and Q5
//     (2); the resubmit clears Q2, keeps Q5 and adds 3 on Q9. The EE and QI
//     must see exactly those counts per question, none anywhere else.
//   * NEW CHECK, partly-changed answers: the resubmit form must still hold V1's
//     answers; the CI rewrites ONLY Q3, Q7 and Q12. Every screen after it must
//     show those three rewritten and every other answer as created, each under
//     its own question.
// Skips on an environment without the rfi block of tests/fixtures/pulse-create-data.json.
// Run: npx cross-env PULSE_ENV=qa playwright test tests/specs/17_rfi_data_integrity.spec.js --project=chromium --workers=1
// ===========================================================================
const { test, expect } = require("@playwright/test");
const { loginAsRole } = require("../utils/helpers");
const { openFromPendingWithMe } = require("../utils/rfi-nav");
const { RFI_DATA, createNewRfi, withLoginRetryOnStaleWorkSection, assertChecklist } = require("../utils/rfi-flow-turns");
const DashboardPage = require("../pages/DashboardPage");
const RFICreatePage = require("../pages/RFICreatePage");
const RFIChecklistPage = require("../pages/RFIChecklistPage");
const RFIReviewPage = require("../pages/RFIReviewPage");
const { createData, envFlowUser } = require("../utils/create-data");
const { readRoutedUsers } = require("../utils/pending-with-me");
const CREATE_IMAGES = { 2: 1, 5: 2 };          // question -> photos at create
const RESUBMIT_CLEAR = [2];                       // questions emptied on resubmit
const RESUBMIT_ADD = { 9: 3 };                    // photos added on resubmit
const RESUBMIT_CHANGED = [3, 7, 12];              // answers rewritten on resubmit
const changedAnswer = (q) => `Resubmitted - updated Q${q}`;
test.skip(!((createData() || {}).rfi), "v2 = new assignment model: needs the rfi block for this PULSE_ENV in tests/fixtures/pulse-create-data.json");

test.describe.configure({ mode: "serial" });

// Data-integrity check: does the exact data CI enters at creation (and,
// separately, at resubmission) reach EE's and QI's review screens
// unchanged? Deliberately separate from the flow-mechanics specs (08-10,
// 21) — those only verify the approve/reject/version lifecycle completes,
// never the field values themselves. A failure here should read as "data
// got mangled," not "the flow broke," so it's kept as its own dedicated
// spec rather than assertions bolted onto the existing ones.
//
// Reuses RFI_DATA/createNewRfi from rfi-flow-turns.js (same values the
// real regression uses) so this isn't testing against different data than
// what's actually validated elsewhere. Doesn't touch rfi-tracker.json —
// these are ad-hoc RFIs, not part of the 9-TC tracked regression, same
// convention as the throwaway inspector spec
// (00_inspect_rfi_data_integrity.spec.js) this was built from.
//
// See docs/rfi-data-integrity-scenarios.md for the scope decision (field
// values only, not validation-rule enforcement) and open questions this
// still doesn't cover (a second Activity/Checklist combination — every
// other spec in this repo uses the same "Piling - MMS" combo, so there's
// no already-validated alternative to reuse safely; picking a new one
// blind risks a false failure from an unrelated Activity-dependency block,
// see docs/rfi-business-logic.md §6 — and QI-raised linked NC, explicitly
// parked by the app owner).
test("RFI data integrity: CI-entered values reach EE and QI review screens unchanged (v2, new model)", async ({ page }) => {
  test.setTimeout(20 * 60 * 1000);

  // ---- CI: create, then re-read via the dashboard-first pattern (same
  // as backfillRfiCodes in rfi-flow-turns.js — going through the
  // dashboard first is what actually clears the stale/DRAFT state) ----
  await loginAsRole(page, "CI");
  const rfiId = await withLoginRetryOnStaleWorkSection(page, "CI", () => createNewRfi(page, null, { images: CREATE_IMAGES }));

  const dashboard = new DashboardPage(page);
  await dashboard.goToDashboard();
  await dashboard.waitForContentOnly();
  await page.goto(`${process.env.BASE_URL}/my-tasks/rfi/${rfiId}/view`);
  await page.waitForLoadState("networkidle");

  const rfiCode = await new RFIChecklistPage(page).getVisibleCode();
  console.log(`Created ${rfiCode} (${rfiId})`);

  const ciView = new RFIReviewPage(page);
  await ciView.expandAllChecklist();
  const createdFields = await ciView.readAllFields();
  await assertRoutedUsers(page, "rfi-others", rfiCode, "CI Pending with others, after create");
  assertFieldsMatch(createdFields, RFI_DATA, "CI create-echo", {});

  // ---- EE: review — read fields BEFORE approving, so a mangled value
  // can't be masked by the approve action having "fixed" the display ----
  await loginAsRole(page, "EE");
  await assertRoutedUsers(page, "rfi", rfiCode, "EE Pending with me");
  await openFromPendingWithMe(page, rfiCode);
  const eeView = new RFIReviewPage(page);
  await eeView.expandAllChecklist();
  const eeFields = await eeView.readAllFields();
  assertFieldsMatch(eeFields, RFI_DATA, "EE review", { expectedWorkSection: createdFields.workSection });
  await assertImages(eeView, CREATE_IMAGES, "EE review");
  await eeView.approve();

  // ---- QI: review ----
  await loginAsRole(page, "QI");
  await assertRoutedUsers(page, "rfi", rfiCode, "QI Pending with me");
  await openFromPendingWithMe(page, rfiCode);
  const qiView = new RFIReviewPage(page);
  await qiView.expandAllChecklist();
  const qiFields = await qiView.readAllFields();
  assertFieldsMatch(qiFields, RFI_DATA, "QI review", { expectedWorkSection: createdFields.workSection });
  await assertImages(qiView, CREATE_IMAGES, "QI review");
  await qiView.approve();
});

// Resubmit scenario (open question 7a in docs/rfi-data-integrity-scenarios.md):
// does CI's data survive a reject → resubmit round-trip? Specifically —
// (a) fields CI never touches on resubmit (Page 1 is locked after a
// checklist-page rejection — see docs/rfi-business-logic.md's RFI flow
// notes) must still show the ORIGINAL creation values, not go blank or
// reset; (b) fields CI DOES re-enter on resubmit (the checklist
// observations) must show the NEW values, not stale leftover text from
// before the reject. Uses deliberately different observation text on
// resubmit ("Resubmitted - verified OK N") specifically so a false-pass
// (old text silently still there) would be caught, not just re-confirming
// the same values twice.
test("RFI data integrity: resubmit after reject reaches EE and QI review screens correctly (v2, new model)", async ({ page }) => {
  test.setTimeout(20 * 60 * 1000);

  // ---- CI: create ----
  await loginAsRole(page, "CI");
  const rfiId = await withLoginRetryOnStaleWorkSection(page, "CI", () => createNewRfi(page, null, { images: CREATE_IMAGES }));

  const dashboard = new DashboardPage(page);
  await dashboard.goToDashboard();
  await dashboard.waitForContentOnly();
  await page.goto(`${process.env.BASE_URL}/my-tasks/rfi/${rfiId}/view`);
  await page.waitForLoadState("networkidle");

  const rfiCode = await new RFIChecklistPage(page).getVisibleCode();
  console.log(`Created ${rfiCode} (${rfiId}) — will reject-from-checklist then resubmit`);

  const ciView = new RFIReviewPage(page);
  await ciView.expandAllChecklist();
  const createdFields = await ciView.readAllFields();
  await assertRoutedUsers(page, "rfi-others", rfiCode, "CI Pending with others, after create");
  assertFieldsMatch(createdFields, RFI_DATA, "CI create-echo", {});

  // ---- EE: reject from the checklist page (page 1 locks on resubmit) ----
  await loginAsRole(page, "EE");
  await assertRoutedUsers(page, "rfi", rfiCode, "EE Pending with me");
  await openFromPendingWithMe(page, rfiCode);
  const eeReject = new RFIReviewPage(page);
  await eeReject.rejectFromChecklistPage("Automated data-integrity test — reject to exercise resubmit");

  // ---- CI: resubmit with DELIBERATELY different observation text, so a
  // stale-text false-pass would be caught ----
  await loginAsRole(page, "CI");
  const newRfiId = await withLoginRetryOnStaleWorkSection(
    page, "CI", () => ciResubmitChangingSome(page, rfiCode)
  );

  // Resubmitting creates a NEW child record (docs/rfi-business-logic.md /
  // project_rfi_flow_fixes memory) — re-read via the dashboard-first
  // pattern to get the now-finalized code (confirmed live: it doesn't
  // necessarily change when Page-1 data is untouched, but must always be
  // freshly read, never assumed).
  await dashboard.goToDashboard();
  await dashboard.waitForContentOnly();
  await page.goto(`${process.env.BASE_URL}/my-tasks/rfi/${newRfiId}/view`);
  await page.waitForLoadState("networkidle");

  const newRfiCode = await new RFIChecklistPage(page).getVisibleCode();
  const version = await new RFIReviewPage(page).getVersionBadge().catch(() => null);
  console.log(`Resubmitted as ${newRfiCode} (${newRfiId}), version ${version}`);
  expect(version, "version should bump on resubmit").toBe("v2");

  const ciResubmitView = new RFIReviewPage(page);
  await ciResubmitView.expandAllChecklist();
  const resubmittedFields = await ciResubmitView.readAllFields();
  await assertRoutedUsers(page, "rfi-others", newRfiCode, "CI Pending with others, after resubmit");
  assertFieldsMatch(resubmittedFields, RFI_DATA, "CI resubmit-echo", {
    expectedWorkSection: createdFields.workSection,
    observations: answersAfterResubmit(resubmittedFields.observations.length),
  });

  // ---- EE: review the resubmitted version ----
  await loginAsRole(page, "EE");
  await assertRoutedUsers(page, "rfi", newRfiCode, "EE Pending with me");
  await openFromPendingWithMe(page, newRfiCode);
  const eeView = new RFIReviewPage(page);
  await eeView.expandAllChecklist();
  const eeFields = await eeView.readAllFields();
  assertFieldsMatch(eeFields, RFI_DATA, "EE review (post-resubmit)", {
    expectedWorkSection: createdFields.workSection,
    observations: answersAfterResubmit(eeFields.observations.length),
  });
  await assertImages(eeView, imagesAfterResubmit(), "EE review (post-resubmit)");
  await eeView.approve();

  // ---- QI: review the resubmitted version ----
  await loginAsRole(page, "QI");
  await assertRoutedUsers(page, "rfi", newRfiCode, "QI Pending with me");
  await openFromPendingWithMe(page, newRfiCode);
  const qiView = new RFIReviewPage(page);
  await qiView.expandAllChecklist();
  const qiFields = await qiView.readAllFields();
  assertFieldsMatch(qiFields, RFI_DATA, "QI review (post-resubmit)", {
    expectedWorkSection: createdFields.workSection,
    observations: answersAfterResubmit(qiFields.observations.length),
  });
  await assertImages(qiView, imagesAfterResubmit(), "QI review (post-resubmit)");
  await qiView.approve();
});

// Mirrors resubmitRfi() in rfi-flow-turns.js, but changes only SOME of the
// checklist (app owner, 2026-11-03): first proves the resubmit form still holds
// V1's answers and photos, then rewrites only RESUBMIT_CHANGED's answers, clears
// RESUBMIT_CLEAR's photos and adds RESUBMIT_ADD's - and proves the form now
// holds exactly that before submitting.
async function ciResubmitChangingSome(page, rfiCode) {
  await openFromPendingWithMe(page, rfiCode);

  if (!page.url().includes("/re-submit")) {
    const resubmitButton = page.getByRole("button", { name: /resubmit|edit/i }).first();
    await resubmitButton.waitFor({ state: "visible", timeout: 15000 });
    await resubmitButton.click();
    await page.waitForLoadState("networkidle");
  }

  const rfiCreate = new RFICreatePage(page);
  const locked = await rfiCreate.isFirstPageLocked();
  expect(locked, "Page 1 should be locked after a checklist-page rejection").toBe(true);
  await rfiCreate.clickProceed();

  const checklist = new RFIChecklistPage(page);
  const before = await checklist.readObservationInputs();
  assertChecklist("RESUBMIT_LOST_PREVIOUS_ANSWERS", answersAtCreate(before.length), before, { tcId: rfiCode, who: "CI", version: 2, what: "resubmit form vs V1's answers" });
  const total = (await checklist.checklistImageCounts()).length;
  assertChecklist("CHECKLIST_IMAGE_MISMATCH", countsFrom(CREATE_IMAGES, total), await checklist.checklistImageCounts(), { tcId: rfiCode, who: "CI", version: 2, what: "resubmit form vs V1's photos" });

  for (const q of RESUBMIT_CHANGED) await checklist.setObservation(q, changedAnswer(q));
  for (const q of RESUBMIT_CLEAR) await checklist.removePhotosFromQuestion(q);
  for (const [q, n] of Object.entries(RESUBMIT_ADD)) await checklist.attachPhotosToQuestion(Number(q), n);

  assertChecklist("CHECKLIST_ANSWER_MISMATCH", answersAfterResubmit(before.length), await checklist.readObservationInputs(), { tcId: rfiCode, who: "CI", version: 2, what: "answers on the form" });
  assertChecklist("CHECKLIST_IMAGE_MISMATCH", countsFrom(imagesAfterResubmit(), total), await checklist.checklistImageCounts(), { tcId: rfiCode, who: "CI", version: 2, what: "photos on the form" });
  await checklist.submitRFI();

  const match = page.url().match(/rfi\/([a-f0-9-]+)\/view/i);
  if (!match) throw new Error(`Could not extract new RFI id after resubmit from URL: ${page.url()}`);
  return match[1];
}

function answersAtCreate(total) {
  return Array.from({ length: total }, (_, i) => `OK - as per standard ${i + 1}`);
}

function answersAfterResubmit(total) {
  const answers = answersAtCreate(total);
  for (const q of RESUBMIT_CHANGED) answers[q - 1] = changedAnswer(q);
  return answers;
}

function imagesAfterResubmit() {
  const plan = { ...CREATE_IMAGES };
  for (const q of RESUBMIT_CLEAR) delete plan[q];
  return { ...plan, ...RESUBMIT_ADD };
}

function countsFrom(plan, total) {
  const counts = new Array(total).fill(0);
  for (const [q, n] of Object.entries(plan)) counts[Number(q) - 1] = n;
  return counts;
}

// Reviewer side: exactly `plan`'s photos per question, none anywhere else.
// Thumbnails load a beat after the list, so wait for the total first.
async function assertImages(view, plan, context) {
  await view.goToChecklistPage().catch(() => {});
  await view.expandAllChecklist().catch(() => {});
  const want = Object.values(plan).reduce((a, b) => a + b, 0);
  let counts = await view.checklistImageCounts();
  for (let t = 0; t < 10 && counts.reduce((a, b) => a + b, 0) < want; t += 1) {
    await view.page.waitForTimeout(1000);
    counts = await view.checklistImageCounts();
  }
  console.log(`  [${context}] photos per question: ${counts.map((c, i) => (c ? `Q${i + 1}:${c}` : null)).filter(Boolean).join(" ") || "none"}`);
  assertChecklist("CHECKLIST_IMAGE_MISMATCH", countsFrom(plan, counts.length), counts, { tcId: context, who: context, version: "-", what: "photos per question" });
}

// `expectedWorkSection` (optional): asserts consistency with the value
// captured at creation time instead of a hardcoded string — Work Section
// has no fixed expected value in RFI_DATA, see docs/rfi-business-logic.md
// §3a. Omit it (as CI's own create-echo does) when there's nothing yet to
// compare against — this call IS the capture.
//
// `observationPrefix` (optional, defaults to `fillAllObservations()`'s
// standard "OK - as per standard"): the resubmit test overrides this to
// its own deliberately-different text so a stale-value false-pass would
// be caught.
function assertFieldsMatch(actual, expected, context, { expectedWorkSection, observationPrefix = "OK - as per standard", observations = null } = {}) {
  expect(actual.workLocation, `${context}: Work Location`).toBe(expected.workLocation);
  expect(actual.workArea, `${context}: Work Area`).toBe(expected.workArea);
  expect(actual.package, `${context}: Package`).toBe(expected.package);

  // Sub-Package is a KNOWN naming-migration discrepancy, not a bug — see
  // docs/rfi-business-logic.md §5. The app can display the longer "Old"
  // name; assert the "New" name we selected is at least a substring of
  // whatever's shown, not an exact match.
  expect(actual.subPackage, `${context}: Sub-Package should contain "${expected.subPackage}"`)
    .toContain(expected.subPackage);

  expect(actual.activity, `${context}: Activity`).toBe(expected.activity);
  expect(actual.subActivity, `${context}: Sub-Activity`).toBe(expected.subActivity);

  // Quantity/Unit render the literal placeholder "-" when left null;
  // Sub-Contractor Name renders as truly empty (null) instead — see
  // RFIReviewPage.readAllFields()'s header comment for why these two
  // empty-field styles need different expected values here.
  expect(actual.quantity, `${context}: Quantity`)
    .toBe(expected.rfiQuantity == null ? "-" : String(expected.rfiQuantity));
  expect(actual.unit, `${context}: Unit`).toBe(expected.unit == null ? "-" : expected.unit);
  expect(actual.subContractor, `${context}: Sub-Contractor Name`).toBe(expected.subContractor);

  expect(actual.inspectionCheckpoint, `${context}: Inspection Checkpoint`).toBe(expected.inspectionCheckpoint);
  expect(actual.inspectionChecklist, `${context}: Inspection Checklist`).toBe(expected.inspectionChecklist);

  if (expectedWorkSection) {
    expect(actual.workSection, `${context}: Work Section should match the value captured at creation`)
      .toBe(expectedWorkSection);
  } else {
    expect(actual.workSection, `${context}: Work Section should have SOME value selected`).toBeTruthy();
  }

  // Checklist item count isn't hardcoded — it depends on which Inspection
  // Checklist RFI_DATA points at (16 for "Micro Pile Checklist" today, but
  // this shouldn't break if that ever changes). Every item's text must
  // match the expected prefix + its 1-based index exactly.
  expect(actual.observations.length, `${context}: at least one checklist observation`).toBeGreaterThan(0);
  // v2: `observations`, when given, is the full expected list (some answers
  // rewritten on the resubmit, the rest as created). Checked as one list first,
  // so a failure names EVERY wrong question (CHECKLIST_ANSWER_MISMATCH).
  const wantAll = observations || actual.observations.map((_, i) => `${observationPrefix} ${i + 1}`);
  assertChecklist("CHECKLIST_ANSWER_MISMATCH", wantAll, actual.observations, { tcId: context, who: context, version: "-", what: "answers per question" });
  actual.observations.forEach((obs, i) => {
    const want = observations ? observations[i] : `${observationPrefix} ${i + 1}`;
    expect(obs, `${context}: observation #${i + 1}`).toBe(want);
  });
}

// v2: the record's row must name the .env CI and the EE / QI the CI picked
// (EE_NAME / QI_NAME - what createNewRfi selects). Desktop has no workflow
// strip on the record, so the lists are read (app owner, 2026-11-03): the CI
// finds it under Pending with others, the EE / QI under Pending with me.
async function assertRoutedUsers(page, kind, code, context) {
  const shown = await readRoutedUsers(page, kind, code);
  const expected = { CI: envFlowUser("CI").name, EE: envFlowUser("EE").name, QI: envFlowUser("QI").name };
  console.log(`  [${context}] ${code}: ${JSON.stringify(shown)}`);
  expect(shown, `${context}: ${code} should be routed to the CI and the PICKED EE / QI`).toEqual(expected);
}
