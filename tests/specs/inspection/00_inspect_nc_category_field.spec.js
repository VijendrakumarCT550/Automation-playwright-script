const { test } = require('@playwright/test');
const { loginAsUser } = require('../../utils/helpers');
const { openReport } = require('../../utils/reports-flow');

test('RECON: NC status report Category field real shape', async ({ browser }) => {
  test.setTimeout(2 * 60 * 1000);
  const context = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 23.0225, longitude: 72.5714 } });
  const page = await context.newPage();
  const dashboard = await loginAsUser(page, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);

  const reports = await openReport(dashboard, page, 'NC status report');
  await reports.openFilter();
  const comboboxes = await reports.filterPanel.getByRole('combobox').all();
  console.log('Total comboboxes:', comboboxes.length);
  const names = [];
  for (const cb of comboboxes) {
    names.push({
      aria: await cb.getAttribute('aria-label').catch(() => null),
      placeholder: await cb.getAttribute('placeholder').catch(() => null),
      text: (await cb.innerText().catch(() => '')).slice(0, 40),
    });
  }
  console.log(JSON.stringify(names, null, 1));
  await context.close();
});
