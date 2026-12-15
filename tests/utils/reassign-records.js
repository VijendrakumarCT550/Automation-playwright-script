// THE RECORD POOL for the reassignment work — bookkeeping only.
//
// WHY A POOL, CREATED UP FRONT. App owner, 2026-09-20: *"create RFI by login
// users, don't wait someone else will feed; specs design should be such kind:
// all RFI are being created first, then reassignment test starts"*, and the
// same for NC. So record creation is a SETUP STAGE of its own
// (32_reassign_rfi_records_setup / 33_reassign_nc_records_setup) and the
// behaviour specs never create anything — they claim a record from this store
// by PURPOSE and act on it.
//
// REDESIGNED 2026-11-25, alongside reassign-fleet.js (see that file's header
// for the full "why"). The old pool had 16 RFI + 4 NC entries, most of them
// built for the retired eligibility-disagreement fleet: "hand the record to a
// candidate with no WAM at all", "...mapped only in the other location",
// "...wrong package", "...wrong work area", "...solar+wind, no WAM". None of
// those states exist under DRS (a candidate is either WAM-mapped somewhere or
// it is placeless — there is no in-between "provisioned but unmapped" state
// any more; see reassign-fleet.js). DROPPED entirely: C_CI_UNMAPPED,
// C_CI_FOREIGN, C_CI_WRONG_PKG, C_CI_WRONG_AREA, C_EE_UNMAPPED, C_EE_WIND,
// C_QI_UNMAPPED_NC, D_USER_DEMAP (demapping the record's own CI is still a
// valid question, but belongs with a fresh pass once the cross-project
// handoff/integrity baseline is solid, not carried over by default).
//
// KEPT, because the rule they test is independent of the old fleet's shape:
// H_HANDOFF (does the record actually move?), S_SNAPSHOT (CR6 — reassignment
// stores the new assignee, it does not recompute from current WAM), I_*
// (version/code/content unchanged across a swap), H_FUTURE_QI / H_PAST_CI
// (reassigning at different points in the flow), B_CLOSED_NC (a closed record
// is not reassignable), R_READ (Family R, read-only).
//
// NEW: EVERY entry now comes in a solar AND a wind flavour — the app owner's
// stated focus (2026-11-25) is proving reassignment "working properly" across
// BOTH project types, not just solar. Raised by that project's own CI_1 / QI_1
// (reassign-fleet.js), onto that project's own RFI ground — so Wind's entries
// use WIND_E2E's own checkpoint chain, the same retry-across-checkpoints
// caution spec 41 already needed for its scarce Work Sections.
//
// ONE RECORD PER PURPOSE, NEVER SHARED. Families C, H, S and I each MUTATE the
// record they touch — a reassignment is not undoable from the UI. Two specs
// sharing a record would make the second one's starting state depend on
// whether the first ran.
//
// KEYED PER DEPLOYMENT, like fixtures/reassign-fleet.json and
// last-created-users.json.
//
// GROUND COST, stated plainly: an RFI permanently consumes a Work Section
// (Solar: effectively unlimited per area; Wind: one per Work Area per
// checkpoint — see reassign-fleet.js's PROJECTS.wind comment on ground
// scarcity and the app owner's 2026-11-25 cleanup of WTG-Mandvi/MP738).
const fs = require('fs');
const path = require('path');
const { environmentKey } = require('../config/environments');
const { PROJECTS } = require('./reassign-fleet');

const STORE = path.join(__dirname, '..', 'fixtures', 'reassign-records.json');

// WHO CREATES THEM, PER PROJECT. An RFI is raised by that project's CI_1 and
// an NC by that project's QI_1 — the record's assignees are snapshotted from
// WAM at creation, so the creator must be a fleet member actually mapped
// there. Family C/H then ask whether a DIFFERENT candidate (CI_2/EE_2/QI_2)
// can take it over.
function creatorKeyFor(project, roleKey) {
  return `${project.toUpperCase()}_${roleKey}_1`;
}
function otherCandidateKeyFor(project, roleKey) {
  return `${project.toUpperCase()}_${roleKey}_2`;
}

// One pool ENTRY TEMPLATE, expanded per project by poolFor() below. `purpose`
// is documentation and appears in the setup summary; `mutated` records
// whether the claiming spec changes the record.
const RFI_POOL_TEMPLATE = [
  { suffix: 'R_READ', purpose: 'Family R — reassigners open the modal and read it', mutated: false },
  { suffix: 'H_HANDOFF', purpose: 'Family H — reassign the CI and watch both queues', mutated: true },
  { suffix: 'S_SNAPSHOT', purpose: 'Family S — rewrite WAM afterwards (CR6), record must keep its original assignees', mutated: true },
  { suffix: 'I_INTEGRITY', purpose: 'Family I — version and fields unchanged across a swap', mutated: true },
  { suffix: 'H_FUTURE_QI', purpose: 'Family H2 — reassign the QI while the record is still with the EE', mutated: true },
  { suffix: 'H_PAST_CI', purpose: 'Family H3 — reassign the CI while the record is with the QI; the rejection must land on the NEW CI', mutated: true },
  { suffix: 'I_CONTENT', purpose: 'Family I2 — observations and the attached photo unchanged across a swap', mutated: true,
    observation: 'I2 content marker', attachPhoto: true },
  { suffix: 'I_LINKED_NC', purpose: 'Family I4 — a linked NC raised AFTER the CI was reassigned goes to the NEW CI', mutated: true },
  { suffix: 'S_SNAPSHOT_EE_QI', purpose: 'Family S5 — remap the area\'s EE and QI, record must keep its own', mutated: true },
  { suffix: 'H_COMPLETE_EE', purpose: 'drive-to-completion — reassign the EE, then let the swapped-in EE and the original QI carry the record all the way to Approved', mutated: true },
  { suffix: 'H_COMPLETE_QI', purpose: 'drive-to-completion — reassign the QI once the record reaches it, then let the swapped-in QI carry the record to Approved', mutated: true },
];

const NC_POOL_TEMPLATE = [
  { suffix: 'R_READ_NC', purpose: 'Family R — the NC half of the modal-reading pass', mutated: false },
  { suffix: 'H_HANDOFF_NC', purpose: 'Family H — reassign an NC and watch both queues', mutated: true },
  { suffix: 'B_CLOSED_NC', purpose: 'Family B2 — closed by a full NC cycle, then must NOT be reassignable', mutated: true },
  { suffix: 'H_COMPLETE_NC', purpose: 'drive-to-completion — reassign the CI, then let the full CI response -> EE -> QI cycle close the NC', mutated: true },
];

// `project` -> expanded pool, one entry per template row, keyed
// `${project.toUpperCase()}_${suffix}` (e.g. "SOLAR_H_HANDOFF", "WIND_H_HANDOFF").
function poolFor(project, template) {
  return template.map((t) => ({ ...t, key: `${project.toUpperCase()}_${t.suffix}` }));
}

function rfiPool() {
  return Object.keys(PROJECTS).flatMap((p) => poolFor(p, RFI_POOL_TEMPLATE));
}
// SOLAR ONLY — WIND_E2E.nc is deliberately null in tests/config/projects.js:
// the Wind NC create form has never been opened/confirmed for that project
// type, so there is no ground to raise a Wind NC pool on (see
// 33_reassign_nc_records_setup.spec.js's header). RFI stays cross-project.
function ncPool() {
  return poolFor('solar', NC_POOL_TEMPLATE);
}

// Ground + creator for a project, in the shape the old single-project GROUND
// constant used to have — callers loop `Object.keys(PROJECTS)`.
function groundFor(project) {
  return PROJECTS[project];
}

function loadStore() {
  if (!fs.existsSync(STORE)) return { version: 1, environments: {} };
  try {
    return JSON.parse(fs.readFileSync(STORE, 'utf8'));
  } catch {
    return { version: 1, environments: {} };
  }
}

// Every record recorded for this deployment, as { rfi: {...}, nc: {...} }.
function recordsFor(env = environmentKey()) {
  const store = loadStore();
  const forEnv = (store.environments || {})[env] || {};
  return { rfi: forEnv.rfi || {}, nc: forEnv.nc || {} };
}

// Empties this deployment's pool - { rfi: {}, nc: {} } - and touches no other
// deployment's entries. Used by 42 (and ONLY 42) when REASSIGN_POOL_RESET=1.
function resetPool(env = environmentKey()) {
  const store = loadStore();
  store.version = store.version || 1;
  store.environments = store.environments || {};
  const before = store.environments[env] || {};
  const dropped = { rfi: Object.keys(before.rfi || {}).length, nc: Object.keys(before.nc || {}).length };
  store.environments[env] = { rfi: {}, nc: {} };
  fs.mkdirSync(path.dirname(STORE), { recursive: true });
  fs.writeFileSync(STORE, JSON.stringify(store, null, 2));
  return dropped;
}

// Records one created record. `kind` is 'rfi' or 'nc'.
function recordRecord(kind, key, payload, env = environmentKey()) {
  if (kind !== 'rfi' && kind !== 'nc') throw new Error(`kind must be 'rfi' or 'nc', got "${kind}"`);
  const store = loadStore();
  store.version = store.version || 1;
  store.environments = store.environments || {};
  store.environments[env] = store.environments[env] || {};
  store.environments[env][kind] = store.environments[env][kind] || {};
  store.environments[env][kind][key] = { key, ...payload, recordedAt: new Date().toISOString() };
  fs.mkdirSync(path.dirname(STORE), { recursive: true });
  fs.writeFileSync(STORE, JSON.stringify(store, null, 2));
  return store.environments[env][kind][key];
}

// Claims a record by purpose for a behaviour spec. `key` is the project-
// prefixed key (e.g. "SOLAR_H_HANDOFF") - callers that want "whichever
// project" pass it explicitly; most behaviour specs run once per project now.
function claimRecord(kind, key, env = environmentKey()) {
  const rec = recordsFor(env)[kind][key];
  if (!rec || !rec.code) {
    throw new Error(
      `No "${key}" ${kind.toUpperCase()} recorded for deployment "${env}". ` +
      `Run the setup stage first: $env:PULSE_ENV="${env}"; npx playwright test ` +
      `tests/specs/4${kind === 'rfi' ? '2_reassign_rfi' : '3_reassign_nc'}_records_setup.spec.js ` +
      `--project=chromium --workers=1`
    );
  }
  return rec;
}

module.exports = {
  STORE, PROJECTS, RFI_POOL_TEMPLATE, NC_POOL_TEMPLATE,
  creatorKeyFor, otherCandidateKeyFor, poolFor, rfiPool, ncPool, groundFor,
  loadStore, recordsFor, recordRecord, claimRecord, resetPool,
};
