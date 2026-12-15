const state = require('../drs/utils/drs-state');

// Shared state helpers for the Catalog-Release suite. Isolated under its own
// env key ("<DRS_ENV>-catalog-release" in drs-setup.json) - never the main
// pipeline's key, cr-multi-vendor-wa's, or Pulse+DRS_Smoke's own key, so this
// suite's site/project/catalogs/users never collide with any other ground.
//
// UNLIKE Pulse+DRS_Smoke (one dedicated site, found-or-created once),
// Catalog-Release is meant to be torn down and rebuilt FRESH every full run
// (app owner, 2026-12-15): "Catalog-01", then "Catalog-02", etc. - because the
// feature under test (version lock/override/sub-version creation) mutates
// catalog state irreversibly, so a run can't safely reuse a prior run's site.
// `currentRun()` always returns the LATEST run record; CAT00 is the only
// stage that ever appends a new one.
function stateKey(env) { return `${env.key}-catalog-release`; }

function currentRun(env) {
  const runs = state.envRecord(stateKey(env)).runs || [];
  return runs.length ? runs[runs.length - 1] : null;
}

function saveRun(env, run) {
  const key = stateKey(env);
  state.mutateEnv(key, (rec) => {
    const runs = rec.runs || [];
    const i = runs.findIndex((r) => r.site === run.site);
    rec.runs = i === -1 ? [...runs, run] : runs.map((r, k) => (k === i ? run : r));
  });
  return run;
}

// Shallow-merges `patch` into the CURRENT (latest) run record - how every
// stage after CAT00 records its own piece of ground (project, catalogs,
// workAreas, users) without clobbering what an earlier stage already saved.
function patchCurrentRun(env, patch) {
  const key = stateKey(env);
  return state.mutateEnv(key, (rec) => {
    const runs = rec.runs || [];
    if (!runs.length) throw new Error(`no run recorded yet for ${key} - run CAT00 first`);
    runs[runs.length - 1] = { ...runs[runs.length - 1], ...patch };
    rec.runs = runs;
  });
}

// A roster user's recorded {name, email} by its key, scoped to the CURRENT
// run's site (users are per-run, never reused across a "Catalog-NN" ->
// "Catalog-NN+1" rebuild). Throws if the users stage hasn't recorded it yet.
function rosterUser(env, key) {
  const run = currentRun(env);
  const rec = run && (run.users || {})[key];
  if (!rec) throw new Error(`no recorded user "${key}" for ${stateKey(env)} (run ${run ? run.site : '<none>'}) - run the users stage first`);
  return rec;
}

module.exports = { stateKey, currentRun, saveRun, patchCurrentRun, rosterUser };
