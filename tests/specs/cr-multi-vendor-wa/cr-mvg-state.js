const state = require('../../drs/utils/drs-state');

// Shared state helpers for the CR multi-vendor WA ground specs. Isolated under
// its own env key ("<DRS_ENV>-cr-mvg") in drs-setup.json, never the main
// pipeline's own "<DRS_ENV>" key.
function stateKey(env) { return `${env.key}-cr-mvg`; }

// The newest project that is NOT abandoned (a project is marked abandoned
// rather than deleted - DRS projects can't be deleted - when its ground turned
// out unusable, e.g. pinned to the wrong catalog version before the version
// pin field's own permanent-once-set nature was confirmed, 2026-11-28).
function currentProject(env) {
  const projects = state.envRecord(stateKey(env)).projects || [];
  return [...projects].reverse().find((p) => !p.abandoned) || null;
}

// Updates (by tag) or appends `project` into the env's projects array, never
// overwriting the whole array (which would silently erase abandoned/other
// project records).
function saveProject(env, project) {
  const key = stateKey(env);
  const projects = state.envRecord(key).projects || [];
  const i = projects.findIndex((p) => p.tag === project.tag);
  const next = i === -1 ? [...projects, project] : projects.map((p, k) => (k === i ? project : p));
  state.updateEnv(key, { projects: next });
  return project;
}

module.exports = { stateKey, currentProject, saveProject };
