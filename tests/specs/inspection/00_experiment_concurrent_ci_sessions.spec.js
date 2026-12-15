const { test, expect } = require('@playwright/test');
const { loginAsFlowUser } = require('../../utils/helpers');
const RFICreatePage = require('../../pages/RFICreatePage');
const RFIChecklistPage = require('../../pages/RFIChecklistPage');
const MyTasksPage = require('../../pages/MyTasksPage');
const DashboardPage = require('../../pages/DashboardPage');

// THROWAWAY EXPERIMENT: does the backend hard-block concurrent sessions of
// the SAME account regardless of what they do, or was the earlier failure
// (STALE_WORK_SECTION, Proceed silently no-op'ing) resource contention from
// overlapping ground? 3 separate browser contexts, all logged in as the SAME
// CI account AT THE SAME TIME, each creating one RFI against DISJOINT ground
// (different Work Location/Package/Activity so they can never pick the same
// Work Section pool), dispatched via Promise.all so the create actions truly
// overlap in time.
const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;
const CI_EMAIL = 'CICRyzeUser298@adani.com';
const EE_NAME = 'EECRsyaUser298';
const QI_NAME = 'QICRlavUser298';

const GROUNDS = [
  { label: 'Civil/A-06c/Piling-MMS', form: {
      workLocation: 'A-06c', package: 'Civil', workArea: '__first__',
      subPackage: 'Piling (MMS, Inverter, LT Cable Hangers)', activity: 'Piling - MMS', subActivity: 'Piling - MMS',
      inspectionCheckpoint: 'Pre Pour Inspection - Pile', inspectionChecklist: 'Micro Pile Checklist',
  }},
  { label: 'Electrical/BL08/AC-LT', form: {
      workLocation: 'A-06c', package: 'Electrical', workArea: 'BL08',
      subPackage: 'AC / LT Network', activity: 'AC/LT Network - Cable & Cable Management System Laying',
      subActivity: 'LT Cable Laying - Inverter to LT Panel',
      inspectionCheckpoint: 'Cable drum IR test and Cable hanging for above-ground section',
      inspectionChecklist: 'Cable drum IR test, Cable hanging',
  }},
  { label: 'Civil/A-06c/Piling-Inverter', form: {
      workLocation: 'A-06c', package: 'Civil', workArea: '__first__',
      subPackage: 'Piling (MMS, Inverter, LT Cable Hangers)', activity: 'Piling - Inverter', subActivity: 'Piling - Inverter',
      inspectionCheckpoint: '__first__', inspectionChecklist: '__first__',
  }},
];

test('3 concurrent CI logins (same account) create 3 RFIs on disjoint ground simultaneously', async ({ browser }) => {
  test.setTimeout(10 * 60 * 1000);

  const createOne = async (ground, idx) => {
    const context = await browser.newContext({ permissions: ['geolocation', 'camera'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
    const page = await context.newPage();
    try {
      await loginAsFlowUser(page, CI_EMAIL, PASSWORD);
      await new DashboardPage(page).goToMyTasks();
      const tasks = new MyTasksPage(page);
      await tasks.waitForLoad();
      await tasks.clickCreateRFI();
      const form = new RFICreatePage(page);
      await form.fillForm({ ...ground.form, subContractor: `Concurrency experiment ${idx}`, assignees: { EE: EE_NAME, QI: QI_NAME } });
      await form.clickProceed();
      const checklist = new RFIChecklistPage(page);
      await checklist.fillAllObservations('OK - as per standard', true);
      await checklist.submitRFI();
      const rfiId = (page.url().match(/rfi\/([a-f0-9-]+)\/view/i) || [])[1];
      const rfiCode = await form.getVisibleCode().catch(() => null);
      return { ground: ground.label, ok: true, rfiId, rfiCode };
    } catch (err) {
      return { ground: ground.label, ok: false, error: err.message.split('\n')[0] };
    } finally {
      await context.close().catch(() => {});
    }
  };

  const results = await Promise.all(GROUNDS.map((g, i) => createOne(g, i + 1)));
  for (const r of results) {
    console.log(`  ${r.ground}: ${r.ok ? `OK — ${r.rfiCode} / ${r.rfiId}` : `FAILED — ${r.error}`}`);
  }
  const successes = results.filter((r) => r.ok).length;
  console.log(`  ${successes}/${results.length} concurrent CI creates (same account, disjoint ground) succeeded`);
});
