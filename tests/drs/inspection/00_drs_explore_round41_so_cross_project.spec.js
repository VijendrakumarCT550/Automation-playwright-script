const { test } = require('@playwright/test');
const { drsEnv, loginSuperAdmin, installWriteGuard } = require('../utils/drs-ui');
const state = require('../utils/drs-state');
const DrsServiceOrderPage = require('../pages/DrsServiceOrderPage');

// ROUND 41 (read-only) — are Service Orders global (vendor-scoped) or tied to
// the project they were created against? Checking whether SO1-SO8 (created
// against the now-abandoned CR-MVG-Solar-28112026-UBK) are visible from the
// NEW project's (28112026-KMQ) own Service Orders list, before deciding
// whether to reuse them (as the app owner asked) or recreate.
const ENV = drsEnv();

test('are SO1-SO8 visible from the new CR project\'s Service Orders list?', async ({ page, context }) => {
  test.setTimeout(3 * 60 * 1000);
  const blocked = [];
  await installWriteGuard(context, ENV, blocked);
  await loginSuperAdmin(page, ENV);

  const key = `${ENV.key}-cr-mvg`;
  const projects = state.envRecord(key).projects || [];
  const oldProject = projects.find((p) => p.abandoned);
  const newProject = [...projects].reverse().find((p) => !p.abandoned);
  const serviceOrders = state.envRecord(key).serviceOrders || {};
  console.log(`  old (abandoned) project: ${oldProject.name} (${oldProject.id})`);
  console.log(`  new project: ${newProject.name} (${newProject.id})`);

  const sop = new DrsServiceOrderPage(page, ENV.baseUrl);
  await sop.gotoList(newProject.id);
  for (const [key2, so] of Object.entries(serviceOrders)) {
    const listed = await sop.soListed(so.number);
    console.log(`  ${key2} (${so.number}): listed on new project = ${listed}`);
  }
  if (blocked.length) console.log(`  blocked (should be empty): ${JSON.stringify(blocked)}`);
});
