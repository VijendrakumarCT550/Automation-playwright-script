const { test } = require('@playwright/test');
const { drsEnv, loginSuperAdmin, installWriteGuard } = require('../utils/drs-ui');
const state = require('../utils/drs-state');
const DATA = require('../drs-data');
const DrsSoConfigPage = require('../pages/DrsSoConfigPage');

// ROUND 39 (read-only) — does "All sites v1" / Electrical offer ANY activities
// to map in SO Configuration, on a plain (non-catalog-version) Work Area? Found
// live 2026-11-28 that today's D05 reruns only ever mapped Electrical on
// catalog-version areas (PE0n codes), never on a plain "All sites v1" area, and
// drs-data.js's SERVICE_CODE_GROUPS has zero Electrical entries - checking
// before building the CR multi-vendor WA ground's SO Configuration spec.
const ENV = drsEnv();

test('does All sites v1 / Electrical offer any activities on a plain Work Area?', async ({ page, context }) => {
  test.setTimeout(3 * 60 * 1000);
  const blocked = [];
  await installWriteGuard(context, ENV, blocked);
  await loginSuperAdmin(page, ENV);

  const key = `${ENV.key}-cr-mvg`;
  const project = (state.envRecord(key).projects || [])[0];
  const soc = new DrsSoConfigPage(page, ENV.baseUrl);
  await soc.open(project.id, {
    workLocation: project.workLocation, version: DATA.catalogOptionLabel,
    workAreas: [project.workAreas[0]], pkg: 'Electrical',
  });
  const columns = await soc.columns(project.workAreas);
  const activities = await soc.activities(columns);
  console.log(`  All sites v1 / Electrical / ${project.workAreas[0]}: columns ${JSON.stringify(columns)}, activities (${activities.length}): ${JSON.stringify(activities)}`);
  if (blocked.length) console.log(`  blocked (should be empty): ${JSON.stringify(blocked)}`);
});
