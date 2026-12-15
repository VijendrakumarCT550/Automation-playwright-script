// ===========================================================================
// Pulse-Smoke, Stage 7 — RFI DRAFT / AUTOSAVE, full depth, on S05b.
//
// Proves the draft/autosave feature at every depth of the Create RFI form's
// Page 1 cascade, on the Work Location this chain's flow uses (S05b, BL01),
// with Pulse-Smoke's own fixed CI/EE/QI users (PS01/PS02 create + WAM them,
// PS03/PS06 already confirmed they can log in and are mapped there).
// pulse-smoke-users.js's pulseSmokeFlowUser/pulseSmokeAssignees stand in for
// .env's envFlowUser/envAssignees - no dependency on the DRS-created CR batch
// (tests/fixtures/pulse-create-data.json), which has no entry for pulse-test,
// so there is no skip gate here the way tests/specs/18_rfi_draft_autosave.spec.js
// has for its own (different) environments.
//
// Draft/autosave behaviour, confirmed live by the original feature spec
// (tests/specs/18_rfi_draft_autosave.spec.js) and unchanged here:
// - The draft is stored LOCALLY in the browser, not server-side — a fresh
//   login/context (or logging out and back in) loses it entirely. Every
//   level below creates, verifies, resumes AND completes its own draft
//   within one continuous CI session — never split across separate logins.
// - Two distinct "goes back" triggers both produce identical behavior: the
//   browser Back button, and an in-app nav link click away. The form's own
//   Draft button is a third, explicit path.
// - The "In-Draft" row's RFI ID column is blank until a real submission
//   assigns a code.
// - Draft-save does NOT enforce Page-1 validation the way Proceed does -
//   every INCOMPLETE level below proves both halves in one place: Proceed
//   blocked first, then the same incomplete state saved as a draft.
//
// SERIAL IS GENUINELY REQUIRED — the draft lives in the browser, so each
// level must create/verify/resume/complete/submit inside ONE continuous CI
// session (one shared context/page from beforeAll), and `fullyParallel: true`
// would otherwise hand these tests to different workers with separate
// contexts, losing every draft mid-level.
// ===========================================================================
const { test, expect } = require("../config/test-base");
const { loginAsFlowUser } = require("../utils/helpers");
const { openFromPendingWithMe } = require("../utils/rfi-nav");
const MyTasksPage      = require("../pages/MyTasksPage");
const RFICreatePage    = require("../pages/RFICreatePage");
const RFIChecklistPage = require("../pages/RFIChecklistPage");
const RFIReviewPage    = require("../pages/RFIReviewPage");
const RFIListPage      = require("../pages/RFIListPage");
const { pulseSmokeAssignees: envAssignees, pulseSmokeFlowUser: envFlowUser } = require("../utils/pulse-smoke-users");
const { readRoutedUsers } = require("../utils/pending-with-me");

// loginAsRole(page, role) equivalent on the fixed roster, same signature.
async function loginAsRole(page, role) {
  const { email, password } = envFlowUser(role);
  await loginAsFlowUser(page, email, password);
}

test.describe.configure({ mode: "serial" });

// This chain's own ground: S05b / BL01 / Civil, same activity cascade PS03
// confirmed is mapped there (Civil package includes "Piling - MMS" at S05b,
// same as the shared catalog's A-06c entry — the activity tree is the same
// across Work Locations, only the Work Area/SO differ).
const RFI_DATA = {
  workLocation:         "S05b",
  workArea:             "BL01",
  package:              "Civil",
  subPackage:           "Piling (MMS, Inverter, LT Cable Hangers)",
  activity:             "Piling - MMS",
  subActivity:          "Piling - MMS",
  rfiQuantity:          null,
  unit:                 null,
  subContractor:        null,
  inspectionCheckpoint: "Pre Pour Inspection - Pile",
  inspectionChecklist:  "Micro Pile Checklist",
};

const TRIGGER_METHODS = [
  { key: "browser-back", label: "browser Back button" },
  { key: "nav-click",    label: "in-app nav click away (My Tasks sidebar link)" },
  { key: "draft-button", label: 'the form\'s own "Draft" button' },
];

function triggerFor(index, level) {
  const picked = TRIGGER_METHODS[index % TRIGGER_METHODS.length];
  if (level.proceedBeforeDrafting && picked.key === "draft-button") {
    return TRIGGER_METHODS[0];
  }
  return picked;
}

const PAGE_ONE_FIELDS = [
  "workLocation",
  "package",
  "workArea",
  "assignees",
  "subPackage",
  "activity",
  "subActivity",
  "inspectionCheckpoint",
  "inspectionChecklist",
];

const LEVELS = [
  { key: "L1-work-location", label: "Work Location only", fields: ["workLocation"] },
  { key: "L2-package", label: "Work Location + Package", fields: ["workLocation", "package"] },
  { key: "L3-work-area", label: "through Work Area", fields: ["workLocation", "package", "workArea"] },
  {
    key: "L4-assignees",
    label: "through the EE / QI pickers",
    fields: ["workLocation", "package", "workArea", "assignees"],
  },
  {
    key: "L5-activity",
    label: "through Sub-Package + Activity",
    fields: ["workLocation", "package", "workArea", "assignees", "subPackage", "activity"],
  },
  {
    key: "L6-sub-activity",
    label: "through Sub-Activity",
    fields: ["workLocation", "package", "workArea", "assignees", "subPackage", "activity", "subActivity"],
  },
  {
    key: "L7-checkpoint",
    label: "through Inspection Checkpoint",
    fields: ["workLocation", "package", "workArea", "assignees", "subPackage", "activity", "subActivity", "inspectionCheckpoint"],
  },
  {
    key: "L8-full-page-one",
    label: "all of Page 1 including the Work Section",
    fields: [...PAGE_ONE_FIELDS, "workSection"],
    complete: true,
  },
  {
    key: "L9-checklist-page",
    label: "all of Page 1, then Proceeded onto the checklist page",
    fields: [...PAGE_ONE_FIELDS, "workSection"],
    complete: true,
    proceedBeforeDrafting: true,
  },
];

function fieldValue(key) {
  return key === "assignees" ? envAssignees(["EE", "QI"]) : RFI_DATA[key];
}

function draftPayload(level) {
  const data = {};
  for (const key of PAGE_ONE_FIELDS) {
    data[key] = level.fields.includes(key) ? fieldValue(key) : null;
  }
  // '__random__' rather than "first option" — the app does not drop Work
  // Sections that already have an RFI from the dropdown, so "first" would
  // keep re-picking whatever the last run consumed and eventually die with
  // STALE_WORK_SECTION. '__skip__' for levels that should never reach it.
  data.workSection = level.fields.includes("workSection") ? "__random__" : "__skip__";
  return data;
}

function completionPayload(level, marker) {
  const data = {};
  for (const key of PAGE_ONE_FIELDS) {
    data[key] = level.fields.includes(key) ? null : fieldValue(key);
  }
  data.subContractor = marker;
  data.workSection = level.fields.includes("workSection") ? "__skip__" : "__random__";
  return data;
}

function fieldLocator(rfiCreate, key) {
  return {
    workLocation:         rfiCreate.workLocationDropdown,
    workArea:             rfiCreate.workAreaDropdown,
    package:              rfiCreate.packageDropdown,
    subPackage:           rfiCreate.subPackageDropdown,
    activity:             rfiCreate.activityDropdown,
    subActivity:          rfiCreate.subActivityDropdown,
    inspectionCheckpoint: rfiCreate.inspectionCheckpointDropdown,
    inspectionChecklist:  rfiCreate.inspectionChecklistDropdown,
  }[key];
}

// Returns the page to a clean My Tasks with no create form open and no
// half-finished draft in the way.
async function resetToMyTasks(page, myTasks) {
  for (let attempt = 0; attempt < 5 && page.url().includes("/create"); attempt++) {
    const cancelBtn = page.getByRole("button", { name: "Cancel" });
    if (await cancelBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
      await cancelBtn.click();
      await page.waitForTimeout(2000);
    }
    await page.goto(`${process.env.BASE_URL}/my-tasks`);
    await page.waitForTimeout(2000);
  }
  // Unconditional: a completed RFI lands on "/my-tasks/rfi/<uuid>/view", which
  // CONTAINS "/my-tasks" as a substring, so a conditional check would wrongly
  // conclude it's already on the list page and skip the navigation.
  await page.goto(`${process.env.BASE_URL}/my-tasks`);
  await myTasks.waitForLoad();
}

test.describe("Pulse-Smoke Stage 7 - RFI draft-autosave at every depth of the Page 1 cascade (S05b)", () => {
  let context, page, myTasks;
  const completed = [];

  test.beforeAll(async ({ browser }) => {
    context = await browser.newContext({
      permissions: ["geolocation", "camera"],
      geolocation: { latitude: 23.0225, longitude: 72.5714 },
    });
    page = await context.newPage();
    await loginAsRole(page, "CI");
    myTasks = new MyTasksPage(page);
  });

  test.afterAll(async () => {
    if (context) await context.close();
  });

  LEVELS.forEach((level, index) => {
    const { key: method, label: triggerLabel } = triggerFor(index, level);
    const name = `${level.key}: draft with ${level.label} — persists, resumes and completes (${method})`;

    test(name, async () => {
      test.setTimeout(20 * 60 * 1000);
      const marker = `Draft-${level.key} (${method})`;

      await resetToMyTasks(page, myTasks);

      await myTasks.clickCreateRFI();
      const rfiCreate = new RFICreatePage(page);
      await rfiCreate.fillForm(draftPayload(level));

      if (!level.complete) {
        await rfiCreate.proceedButton.waitFor({ state: "visible" });
        if (!(await rfiCreate.proceedButton.isDisabled())) {
          await rfiCreate.proceedButton.click();
          await page.waitForTimeout(1000);
          await expect(
            page.locator("text=Answer all the questions"),
            `${level.key}: Proceed should stay blocked with only "${level.label}" filled`
          ).not.toBeVisible();
          await expect(
            rfiCreate.workAreaDropdown,
            `${level.key}: should still be on Page 1 after a blocked Proceed`
          ).toBeVisible();
        }
      }

      if (level.proceedBeforeDrafting) {
        await rfiCreate.clickProceed();
        await expect(
          page.locator("text=Answer all the questions")
            .or(new RFIChecklistPage(page).submitButton).first(),
          `${level.key}: Proceed should have reached the checklist page before drafting`
        ).toBeVisible({ timeout: 20000 });
      }

      if (method === "browser-back") {
        await page.goBack();
      } else if (method === "nav-click") {
        await page.locator('a:has-text("My Tasks"), nav >> text=My Tasks').first().click();
      } else {
        await rfiCreate.clickSaveDraft();
      }
      await page.waitForTimeout(3000);
      await resetToMyTasks(page, myTasks);

      await myTasks.pendingWithMeTile.waitFor({ state: "visible" });
      await myTasks.clickPendingWithMe();
      await expect(
        page.getByText("In-Draft").first(),
        `${level.key}: a draft holding "${level.label}" should show as an "In-Draft" row ` +
        `in Pending with me after ${triggerLabel}`
      ).toBeVisible({ timeout: 10000 });

      const rfiList = new RFIListPage(page);
      await rfiList.waitForGrid();
      await rfiList.openDraftRow();
      console.log(`${level.key}: url after eye-icon click = ${page.url()}`);

      if (!page.url().includes("/create")) {
        const resumeButton = page.getByRole("button", { name: /resubmit|edit/i }).first();
        if (await resumeButton.isVisible({ timeout: 5000 }).catch(() => false)) {
          await resumeButton.click();
          await page.waitForLoadState("networkidle");
          console.log(`${level.key}: url after Edit/Resubmit click = ${page.url()}`);
        }
      }

      if (!page.url().includes("/create")) {
        console.log(`${level.key}: eye icon didn't land on /create — falling back to "Create RFI" click`);
        await page.goto(`${process.env.BASE_URL}/my-tasks`);
        await myTasks.waitForLoad();
        await myTasks.clickCreateRFI();
      }

      expect(
        page.url(),
        `${level.key}: should have landed on the editable draft form one way or another`
      ).toContain("/create");

      for (const fieldKey of level.fields) {
        if (fieldKey === "workSection") continue;
        if (fieldKey === "assignees") {
          for (const [role, label] of [["EE", /^\s*AGEL Execution Engineer/i], ["QI", /^\s*AGEL Quality Inspector/i]]) {
            const combo = page.getByRole("combobox", { name: label }).first();
            await expect.poll(
              async () => (await combo.evaluate((el) => el.value || el.innerText || "")).trim(),
              { message: `${level.key}: the ${role} picked before drafting should survive the round trip`, timeout: 15000 }
            ).toContain(envFlowUser(role).name);
          }
          continue;
        }
        await expect(
          fieldLocator(rfiCreate, fieldKey),
          `${level.key}: "${fieldKey}" should survive the draft/resume round trip ` +
          `(expected it to still show "${RFI_DATA[fieldKey]}")`
        ).toContainText(RFI_DATA[fieldKey], { timeout: 15000 });
      }

      if (level.fields.includes("workSection")) {
        // Informational only — see tests/specs/18_rfi_draft_autosave.spec.js's
        // comment on why "Work Sections Selected for RFI" cannot distinguish a
        // restored Work Section from a lost one. The real proof is the
        // submit below succeeding without re-picking a section.
        const summary = await rfiCreate.readWorkSectionSummary().catch(() => null);
        console.log(`${level.key}: Work Section Summary on resume = ${JSON.stringify(summary)} (informational)`);
      }

      await rfiCreate.fillForm(completionPayload(level, marker));
      await rfiCreate.clickProceed();

      const checklist = new RFIChecklistPage(page);
      await checklist.fillAllObservations("OK - as per standard", true);
      await checklist.submitRFI();

      const match = page.url().match(/rfi\/([a-f0-9-]+)\/view/i);
      if (!match) {
        throw new Error(
          `${level.key}: could not extract an RFI id after completing the draft — ` +
          `landed on ${page.url()} instead of a /rfi/<id>/view URL`
        );
      }
      const rfiId = match[1];

      // POLL until the code stops reading "...-CIV-DRAFT" (confirmed live,
      // tests/specs/18: the freshly-submitted RFI's view page can render a
      // literal "DRAFT" where the assigned number belongs for a moment).
      const checklist2 = new RFIChecklistPage(page);
      let rfiCode = await checklist2.getVisibleCode();
      const codeDeadline = Date.now() + 20000;
      while (/-DRAFT$/i.test(rfiCode || '') && Date.now() < codeDeadline) {
        await page.waitForTimeout(500);
        rfiCode = await checklist2.getVisibleCode();
      }
      expect(
        rfiCode,
        `${level.key}: the submitted RFI never got a real code — it still reads "${rfiCode}" ` +
        `after 20s. If this persists, the RFI may not be leaving draft state on submit, which ` +
        `is an app problem rather than a slow render.`
      ).not.toMatch(/-DRAFT$/i);

      completed.push({ level, marker, rfiCode, rfiId });
      console.log(`${level.key}: completed drafted RFI as ${rfiCode} (${rfiId}) marker="${marker}"`);
    });
  });

  // EE / QI review, deliberately LAST — switching user destroys the CI
  // session and every draft in it.
  for (const role of ["EE", "QI"]) {
    test(`${role} sees every drafted-then-completed RFI with its marker intact`, async () => {
      test.setTimeout(20 * 60 * 1000);
      expect(
        completed.length,
        `No drafted RFIs were completed, so there is nothing for ${role} to review — ` +
        `check the level tests above for the real failure`
      ).toBeGreaterThan(0);

      await loginAsRole(page, role);
      for (const { level, marker, rfiCode } of completed) {
        const routed = await readRoutedUsers(page, "rfi", rfiCode);
        expect(routed, `${role}: ${rfiCode} (${level.key}) should be routed to the CI and the picked EE / QI`)
          .toEqual({ CI: envFlowUser("CI").name, EE: envFlowUser("EE").name, QI: envFlowUser("QI").name });
        await openFromPendingWithMe(page, rfiCode);
        const review = new RFIReviewPage(page);
        await review.expandAllChecklist();
        const subContractor = await review.getFieldValue("Sub-Contractor Name");
        expect(
          subContractor,
          `${role} review of ${rfiCode} (drafted at ${level.key}) should carry that ` +
          `level's marker unchanged`
        ).toBe(marker);
        await review.approve();
        console.log(`${role}: approved ${rfiCode} (${level.key}), marker verified`);
      }
    });
  }
});
