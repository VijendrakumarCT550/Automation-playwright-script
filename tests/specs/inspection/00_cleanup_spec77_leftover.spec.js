const { test } = require('@playwright/test');
const { loginAsFlowUser } = require('../../utils/helpers');
const { openFromPendingWithMe } = require('../../utils/rfi-nav');
const RFIReviewPage = require('../../pages/RFIReviewPage');

const PASSWORD = process.env.BULK_USER_DEFAULT_PASSWORD;
const EE = 'EECRsyaUser298@adani.com';
const QI = 'QICRlavUser298@adani.com';
const RFI_CODE = 'RFI-A-06c-BL08-ELE-680';

test('drive the leftover spec-77 RFI to completion (cleanup)', async ({ page }) => {
  test.setTimeout(10 * 60 * 1000);
  await loginAsFlowUser(page, EE, PASSWORD);
  try {
    await openFromPendingWithMe(page, RFI_CODE, 'cleanup EE approve');
    await new RFIReviewPage(page).approve();
    console.log('  EE approved (cleanup)');
  } catch (e) {
    console.log(`  EE: not pending with EE (${e.message.split('\n')[0]}) — may already be past this step`);
  }

  await loginAsFlowUser(page, QI, PASSWORD);
  try {
    await openFromPendingWithMe(page, RFI_CODE, 'cleanup QI approve');
    await new RFIReviewPage(page).approve();
    console.log('  QI approved (cleanup) — RFI should now be COMPLETED');
  } catch (e) {
    console.log(`  QI: not pending with QI (${e.message.split('\n')[0]}) — may already be done or elsewhere`);
  }
});
