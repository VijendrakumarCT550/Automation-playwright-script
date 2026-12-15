const state = require('../drs/utils/drs-state');

// Shared state helpers for the Pulse+DRS_Smoke suite. Isolated under its own
// env key ("<DRS_ENV>-pds-smoke") in drs-setup.json - never the main
// pipeline's "<DRS_ENV>" key, nor cr-multi-vendor-wa's own "<DRS_ENV>-cr-mvg"
// key, so this suite's fresh project/SOs/users/WAM never collide with either.
function stateKey(env) { return `${env.key}-pds-smoke`; }

// The newest project that is NOT abandoned (a project is marked abandoned
// rather than deleted - DRS projects can't be deleted - when its ground
// turned out unusable, same convention as cr-mvg-state.js).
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

// A roster user's recorded {name, email} by its key (e.g. "P1CI") - every
// ported feature spec (PDS12+) logs in as one of these rather than its own
// fixed .env account, the way cr-multi-vendor-wa's own feature specs do.
// Throws if PDS08_users hasn't created it yet, so a spec collected before that
// stage ran fails loudly instead of logging in with undefined credentials.
function rosterUser(env, key) {
  const rec = (state.envRecord(stateKey(env)).users || {})[key];
  if (!rec) throw new Error(`no recorded user "${key}" for ${stateKey(env)} - run PDS08_users first`);
  return rec;
}

module.exports = { stateKey, currentProject, saveProject, rosterUser };
