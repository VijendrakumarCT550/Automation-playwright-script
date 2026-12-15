const { expect } = require("@playwright/test");
const {
  loadTracker, getPendingStepsForActor, setNcId, setNcCode, advanceStep, markFailed,
} = require("./nc-tracker-utils");
const { openFromPendingWithMe } = require("./nc-nav");
const DashboardPage  = require("../pages/DashboardPage");
const NCCreatePage   = require("../pages/NCCreatePage");
const NCResponsePage = require("../pages/NCResponsePage");
const NCReviewPage   = require("../pages/NCReviewPage");

// Deliberately a separate file from tests/utils/rfi-flow-turns.js, not a
// shared/reused module — same explicit user instruction to keep NC 100%
// isolated from RFI's files even where the logic looks reusable (see
// NCListPage.js's header comment / project_nc_creation_feature memory).
//
// Shared by BOTH the original NC pass-chain specs (15/16/17_nc_flow_*.spec.js,
// one login per pass) AND 22_nc_flow_single_session.spec.js (one login for
// the whole regression) — extracted here so the two run paths can never
// silently drift apart, mirroring the RFI side's rfi-flow-turns.js in
// structure only, not in code.

// Same field choices already validated in 14_nc_create_qi.spec.js — see
// 15_nc_flow_qi.spec.js's original header comment for why workLocation is
// explicit and workArea stays '__first__'.
// Confirmed live (single-session-login-fix-for-passes branch): running QI's
// very first couple of actions right after a fresh login can hit a
// transient failure (a dropdown option not rendering in time, the Create NC
// page not loading in time) that has nothing to do with the action itself —
// the exact same actions succeeded immediately after for the next 2 TCs in
// the SAME session. The backend/app appears to still be settling right
// after 3 simultaneous role logins. Without a retry, markFailed() is
// PERMANENT — getPendingStepsForActor() skips "failed" TCs forever after,
// so a purely transient hiccup on attempt 1 gets zero chances to recover
// even though attempt 2 would very likely succeed. One retry, after a short
// pause, absorbs this whole class of hiccup; a genuinely broken action still
// fails for real on the second attempt.
async function withRetry(action) {
  try {
    return await action();
  } catch (err) {
    await new Promise(resolve => setTimeout(resolve, 3000));
    return await action();
  }
}

const NC_DATA = {
  // workLocation:     'A-06c',
  workLocation:     'S05b',
  workArea:         'BL02',
  vendorName:       'CHOUHAN',
  package:          'Civil',
  activity:         'Piling - Robotic Docking System',
  subActivity:      'Piling - Robotic Docking System',
  workSectionCount: 2,
  ncQuantity:       2,
  unit:             'EA',
  // Defect Type is a DROPDOWN since the 2026-09-17 app change, and the app
  // derives its options from the fields above — "Workmanship defect" (the old
  // free-text value) is not in any list. '__first__' takes whatever this
  // activity offers; put a real label here to prefer one, it falls back to the
  // first option when that label is not on offer. See
  // NCCreatePage.selectDefectType.
  defectType:       '__first__',
  category:         'Critical',
  // Newly mandatory field (per app change) — see AskUserQuestion answer:
  // 14 days from today.
  targetDateClosureDays: 14,
  // capturePhoto defaults to true in NCCreatePage.fillForm/NCResponsePage.
  // fillResponse/NCReviewPage.approve|reject — not repeated here.
};

// NEW ASSIGNMENT MODEL (2026-11-02): the QI creating the NC picks the CI and EE
// on the form, and the lists are scoped by WAM. On an environment with an `nc`
// block in tests/fixtures/pulse-create-data.json, the Work Location / Area /
// vendor come from there (where specs 56/57 mapped the users) and the picks are
// the flow's own CI and EE from .env (CI_NAME / EE_NAME) - the users
// loginAsRole('CI' / 'EE') logs in. Old-model environments keep NC_DATA as is.
function ncDataForThisEnv() {
  const { createData, envAssignees } = require('./create-data');
  const data = createData() || {};
  if (!data.nc) return NC_DATA;
  return {
    ...NC_DATA,
    workLocation: data.nc.form.workLocation,
    workArea: data.nc.form.workArea,
    vendorName: data.nc.form.vendorName,
    assignees: envAssignees(['CI', 'EE']),
  };
}

async function createNewNc(page, tcId) {
  const ncCreate = new NCCreatePage(page);
  await ncCreate.goto();
  await ncCreate.clickCreateNC();
  await ncCreate.fillForm({ ...ncDataForThisEnv(), ncDescription: `Automated NC flow - ${tcId}` });
  await ncCreate.submitNC();

  const match = page.url().match(/nc\/([a-f0-9-]+)$/i);
  if (!match) throw new Error(`Could not extract NC id from URL: ${page.url()}`);

  // Only the id — the visible code is read later, in one batch (see
  // backfillNcCodesForQI below), not right here. Mirrors RFI's identical
  // DRAFT-placeholder fix.
  return match[1];
}

// QI's create-turn backfill — no version badge read (creation has no prior
// version to bump), unlike CI's respond/resubmit backfill below.
async function backfillNcCodesForQI(page, pending) {
  for (const { tcId, ncId } of pending) {
    try {
      const dashboard = new DashboardPage(page);
      await dashboard.goToDashboard();
      await dashboard.waitForContentOnly();
      await page.goto(`${process.env.BASE_URL}/my-tasks/nc/${ncId}`);
      await page.waitForLoadState('networkidle');
      const code = await new NCReviewPage(page).getVisibleCode().catch(() => null);
      setNcCode(loadTracker(), tcId, code);
    } catch {
      // Best-effort — a miss here just means this TC's next "Pending with
      // me" lookup fails loudly and diagnosably later.
    }
  }
}

// Opens the NC through the UI — My Tasks -> NC tab -> "Pending with me" ->
// find the row by its visible code -> eye icon (see nc-nav.js). Unlike RFI,
// there's no separate /view-vs-/re-submit distinction — NC's response page
// is the SAME /my-tasks/nc/<id> URL for every role/status.
async function respondOrResubmit(page, ncCode, tcId, actionLabel) {
  await openFromPendingWithMe(page, ncCode);

  const response = new NCResponsePage(page);

  // User-requested assertion: confirm the previous actor's mandatory photo
  // actually reached CI, not just that QI's (or an earlier round's EE's)
  // submit succeeded. QI always attaches a photo at NC creation, and every
  // resubmit round starts from an EE/QI rejection that also attached one —
  // either way CI should see at least one attachment here.
  const attachmentCount = await response.getAttachmentCount();
  expect(
    attachmentCount,
    `${tcId}: CI sees 0 attachments on ${ncCode} — previous actor's mandatory photo did not propagate`
  ).toBeGreaterThan(0);

  await response.fillResponse({
    rootCause: `Automated root cause - ${tcId} (${actionLabel})`,
    correctiveActions: `Automated corrective actions - ${tcId} (${actionLabel})`,
  });
  await response.submitResponse();

  const match = page.url().match(/nc\/([a-f0-9-]+)$/i);
  return match ? match[1] : null;
}

// CI's respond/resubmit-turn backfill — DOES read the version badge, since
// (unlike QI's create) this can be a resubmit bumping the version.
async function backfillNcCodesForCI(page, pending) {
  for (const { tcId, ncId } of pending) {
    try {
      const dashboard = new DashboardPage(page);
      await dashboard.goToDashboard();
      await dashboard.waitForContentOnly();
      await page.goto(`${process.env.BASE_URL}/my-tasks/nc/${ncId}`);
      await page.waitForLoadState('networkidle');
      const response = new NCResponsePage(page);
      const code = await response.getVisibleCode().catch(() => null);
      const version = await response.getVersionBadge().catch(() => null);
      setNcCode(loadTracker(), tcId, code, version);
    } catch {
      // Best-effort — same reasoning as backfillNcCodesForQI.
    }
  }
}

// QI has TWO distinct turns in the NC flow: creating the NC in the first
// place (the reverse of RFI, which CI creates), and reviewing it last each
// round (identical mechanics to EE's review). Processes every TC currently
// pending for QI (create OR approve/reject) exactly once, then returns.
async function runQITurn(page) {
  const tracker = loadTracker();
  const myTurns = getPendingStepsForActor(tracker, "QI");
  const pendingCodeBackfill = [];

  for (const { tcId, tc, step } of myTurns) {
    try {
      await withRetry(async () => {
        if (!tc.ncId) {
          const ncId = await createNewNc(page, tcId);
          setNcId(loadTracker(), tcId, ncId);
          pendingCodeBackfill.push({ tcId, ncId });
          return;
        }

        const review = new NCReviewPage(page);
        await openFromPendingWithMe(page, tc.ncCode);

        // User-requested assertion: QI's review turn always follows either
        // CI's response (fresh round) or EE's approval (which itself
        // carried a mandatory photo forward) — either way at least one
        // attachment should already be visible here.
        const attachmentCount = await review.getAttachmentCount();
        expect(
          attachmentCount,
          `${tcId}: QI sees 0 attachments on ${tc.ncCode} — previous actor's mandatory photo did not propagate`
        ).toBeGreaterThan(0);

        if (step.action === "approve") {
          await review.approve();
          advanceStep(loadTracker(), tcId);
        }

        if (step.action === "reject") {
          await review.reject("Automated QI rejection - issue not properly addressed");
          advanceStep(loadTracker(), tcId);
        }
      });
    } catch (err) {
      markFailed(loadTracker(), tcId, err.message);
    }
  }

  await backfillNcCodesForQI(page, pendingCodeBackfill);
}

// CI's job is the same UI action whether this is the very first response or
// a resubmit after a reject — "respond" and "resubmit" steps share this one
// handler. Processes every TC currently pending for CI exactly once.
async function runCITurn(page) {
  const tracker = loadTracker();
  const myTurns = getPendingStepsForActor(tracker, "CI");
  const pendingCodeBackfill = [];

  for (const { tcId, tc, step } of myTurns) {
    try {
      await withRetry(async () => {
        const newNcId = await respondOrResubmit(page, tc.ncCode, tcId, step.action);

        // Resubmitting creates a NEW CHILD RECORD with its OWN id, same as
        // RFI's does. newNcCode deliberately null here — backfillNcCodesForCI
        // below re-reads the real value once this turn's work is all done.
        advanceStep(loadTracker(), tcId, { newNcId, newNcCode: null });
        if (newNcId) pendingCodeBackfill.push({ tcId, ncId: newNcId });
      });
    } catch (err) {
      markFailed(loadTracker(), tcId, err.message);
    }
  }

  await backfillNcCodesForCI(page, pendingCodeBackfill);
}

// Processes every TC currently pending for EE (approve OR reject) exactly
// once, then returns.
async function runEETurn(page) {
  const tracker = loadTracker();
  const myTurns = getPendingStepsForActor(tracker, "EE");

  for (const { tcId, tc, step } of myTurns) {
    try {
      await withRetry(async () => {
        await openFromPendingWithMe(page, tc.ncCode);
        const review = new NCReviewPage(page);

        // User-requested assertion: EE's review turn always follows CI's
        // response (fresh round) or resubmit (after a reject) — both
        // mandatorily attach a photo, so at least one should be visible
        // here.
        const attachmentCount = await review.getAttachmentCount();
        expect(
          attachmentCount,
          `${tcId}: EE sees 0 attachments on ${tc.ncCode} — CI's mandatory photo did not propagate`
        ).toBeGreaterThan(0);

        if (step.action === "approve") {
          await review.approve();
          advanceStep(loadTracker(), tcId);
        }

        if (step.action === "reject") {
          await review.reject("Automated EE rejection - formwork not inspected correctly");
          advanceStep(loadTracker(), tcId);
        }
      });
    } catch (err) {
      markFailed(loadTracker(), tcId, err.message);
    }
  }
}

module.exports = {
  NC_DATA, createNewNc, respondOrResubmit, backfillNcCodesForQI, backfillNcCodesForCI,
  runQITurn, runCITurn, runEETurn,
};
