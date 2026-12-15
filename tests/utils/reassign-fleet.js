const fs = require('fs');
const path = require('path');
const { environmentKey } = require('../config/environments');

// ===========================================================================
// THE REASSIGNMENT FLEET — cross-project candidates (REDESIGNED 2026-11-25)
// ===========================================================================
// REPLACED the old 18-member eligibility-agreement/disagreement matrix
// (REASSIGNERS + CANDIDATES with init-only / wrong-package / wrong-work-area /
// wrong-vendor arms) after the 2026-10-27 CR moved user creation and WAM to
// DRS. That old design depended on TWO things DRS no longer has:
//
//   1. A location/project-type cascade INSIDE Add User, independent of WAM —
//      DRS's Add User has no location field at all, so "provisioned for a
//      location but never WAM'd" and "never provisioned at all" are now the
//      exact same state (a DRS user with no WAM record). The app owner
//      confirmed this directly (2026-11-25): "in new model we dont have
//      anything like init (no WAM) now user must be mapped in the region
//      where request to be reassigned belongs to." So that whole family of
//      negative/init-only members is gone, not ported.
//   2. REASSIGNERS (RA_CM/EL/QL/PM) — built to test which non-Admin tiers may
//      reassign. docs/reassignment-scenarios.md §"Family R" already recorded
//      the app owner's answer: Admin (any level) is who reassigns CI/EE/QI,
//      and "Plot Admin jurisdiction tiers are not in scope for this pass." So
//      there is nothing left for a REASSIGNERS group to prove; Admin's own
//      login (ADMIN_EMAIL/ADMIN_PASSWORD) does the reassigning directly.
//
// NEW FOCUS (app owner, 2026-11-25): "our main focus in reassignment should be
// user mapped in cross projects like solar and wind both kind of projects
// related RFI and Reassignment is working properly, user mapped to a specific
// package and work area in a work location is allowed to be reassigned after
// reassignment Request moves to newly reassigned user and all others [queues
// update correctly]." So the fleet is now: for EACH project type (solar,
// wind), TWO candidates per RFI role (CI/EE/QI) — enough to prove "moved to
// THIS one, not that one" when two are eligible — each properly WAM-mapped at
// that project's own RFI ground via DRS (drs-wam.js's ensureMapped), nothing
// else.
//
// SELF-HEALING (app owner): "for users use fresh users this time then apply
// rule if users exist reassignment check otherwise if user dont exist create
// them map them then go for reassignment" — see reassign-fleet-drs.js's
// ensureReassignCandidate, which does exactly that.
//
// WHY A SEPARATE STORE FROM last-created-users.json. That file is the SMOKE
// chain's own record, and `ensureSmokeUsers` self-heals against it by NAME
// PREFIX. Putting fleet members in there would make the smoke chain adopt them
// as flow users. This store is keyed per deployment the same way, and nothing
// else reads it.
// ===========================================================================

const STORE = path.join(__dirname, '..', 'fixtures', 'reassign-fleet.json');

// One project-type entry per project this fleet covers. `ground` is the RFI
// location/area/package the candidates are mapped at — reusing each profile's
// own proven RFI ground (tests/config/projects.js) rather than inventing new
// ground, so candidates sit on data already known to work for the RFI flow.
// Work-area scarcity is a non-issue now: the app owner's instruction is to use
// the RFI delete feature (specs 76-82) to clear any records this leaves behind
// rather than conserve ground up front.
const PROJECTS = {
  solar: {
    profileKey: 'solar-e2e',
    projectType: 'SOLAR',
    cluster: 'Gujarat',
    site: 'Khavda',
    workLocation: 'S05b',
    workArea: 'BL03',
    package: 'Civil',
  },
  wind: {
    profileKey: 'wind-e2e',
    projectType: 'WIND',
    cluster: 'Gujarat',
    site: 'Mandvi',
    workLocation: 'WTG-Mandvi',
    // NOT the profile's own primaryWorkArea (MNP29) - confirmed live 2026-11-25
    // it is heavily used already (raising an RFI there failed with
    // WORK_SECTION_NOT_FOUND on the chain's first checkpoint). MP738 measured
    // the lowest approved-RFI count of the pool (66, vs 67-69 for the others;
    // MNP29 itself was not re-measured but is clearly higher), so it is the
    // least likely to need the checkpoint-retry fallback in spec 41 to work
    // at all.
    workArea: 'MP738',
    package: 'Civil',
  },
};

const ROLE_LABEL = { CI: 'Contractor Incharge', EE: 'Execution Engineer', QI: 'Quality Inspector' };
const ROLE_USER_TYPE = { CI: 'VENDOR', EE: 'AGEL', QI: 'AGEL' };
const CANDIDATES_PER_ROLE = 2;

// { key, project, role (label), roleKey, userType, ground } for every
// (project x role x slot) this fleet needs. `key` is stable and used both as
// the store's record key and as the DRS-side naming slug (see mintIdentity).
function candidateList() {
  const out = [];
  for (const [project, ground] of Object.entries(PROJECTS)) {
    for (const roleKey of Object.keys(ROLE_LABEL)) {
      for (let n = 1; n <= CANDIDATES_PER_ROLE; n += 1) {
        out.push({
          key: `${project.toUpperCase()}_${roleKey}_${n}`,
          project,
          role: ROLE_LABEL[roleKey],
          roleKey,
          userType: ROLE_USER_TYPE[roleKey],
          ground,
        });
      }
    }
  }
  return out;
}

// RE-ADDED 2026-11-25 (app owner, after reviewing spec 44's premise): WHO MAY
// REASSIGN WHAT is its own question, distinct from "is a candidate eligible" -
// docs/reassignment-scenarios.md's Family R lists five tiers (CM->CI, EL->EE,
// QL->QI, PM->EE+QI, Admin->all three), not just Admin. ONE per role per
// project (not two - a reassigner's own identity is never the thing under
// test, only what it is PERMITTED to do), WAM-mapped the same way as a
// candidate: CR2 makes every role's grant work-location-level now, so there is
// no more PM-is-work-location-only / EL-QL-are-work-area special case to
// encode (see spec 40's old applyWam comment) - one grant shape fits everyone.
const REASSIGNER_ROLE_LABEL = {
  CM: 'Contractor Manager', EL: 'Execution Lead', QL: 'Quality Lead', PM: 'Project Manager',
};
const REASSIGNER_USER_TYPE = { CM: 'VENDOR', EL: 'AGEL', QL: 'AGEL', PM: 'AGEL' };

function reassignerList() {
  const out = [];
  for (const [project, ground] of Object.entries(PROJECTS)) {
    for (const roleKey of Object.keys(REASSIGNER_ROLE_LABEL)) {
      out.push({
        key: `${project.toUpperCase()}_${roleKey}`,
        project,
        role: REASSIGNER_ROLE_LABEL[roleKey],
        roleKey,
        userType: REASSIGNER_USER_TYPE[roleKey],
        ground,
      });
    }
  }
  return out;
}

// CROSS-PROJECT CANDIDATES — app owner, 2026-11-25: "person having mapping in
// different project types also able to submit/review request" is now part of
// the main reassignment focus, distinct from "two candidates per role per
// project" above. ONE user per role (CI/EE/QI), WAM-mapped to BOTH a Solar and
// a Wind ground at once (a single DRS user, two place grants) — proving a
// single identity can create/review in Solar and Wind without the two
// interfering. Built and WAM-mapped by its own step in
// 30_reassign_fleet_setup.spec.js (applyWam's single-ground shape does not fit
// a two-ground member, so these are not part of groupFor()'s generic loop).
//
// CI NEEDS ITS OWN WIND GROUND, DIFFERENT FROM EE/QI's. A Contractor Incharge
// is VENDOR-type and tied to one vendor at creation; PROJECTS.wind
// (WTG-Mandvi) is GODARA's ground, not Solar's CHOUHAN, so a CI created under
// CHOUHAN could not do real work there. The app owner pointed at the fix
// (2026-11-25): "for CI we can use WTG khavda as there are so many SO of MS
// chouhan mapped in WTG khavda." Confirmed in
// tests/fixtures/so-mapping-baseline/wind-e2e-KH52.json: WTG-Khavda/KH52/Civil
// has CHOUHAN SOs (5710014785) on several activities, including "1. DT",
// whose Pre-Activity Work checkpoint is one of the five independent,
// no-predecessor starts in the Civil dependency spine (tests/config/
// projects.js's wind-e2e checkpointChain, entry A1.14.1) — raisable on a fresh
// work area with no chain-walking needed. EE/QI have no such binding, so they
// keep using PROJECTS.wind (WTG-Mandvi) like every other wind candidate.
const CROSS_CI_WIND_GROUND = {
  projectType: 'WIND',
  cluster: 'Gujarat',
  site: 'Khavda',
  workLocation: 'WTG-Khavda',
  workArea: 'KH 52',
  package: 'Civil',
};

// The checkpoint CROSS_CI raises on its Wind ground — see CROSS_CI_WIND_GROUND's
// comment. No predecessor, no checklist rows (expectObservations: false), so
// there is nothing to walk or fill beyond the standard required attachment.
//
// "2. HT Foundation", NOT "1. DT" — a first attempt (2026-11-25) selected DT's
// Work Section and then failed at a LATER step (the EE picker, before
// CROSS_EE/QI were mapped at this location); the Work Section was gone on the
// retry anyway. Confirmed project landmine: *selecting* a Work Section, even
// without submitting, permanently consumes it (reference_silent_noop_landmines
// memory / docs/automation-coverage-and-gaps.md). HT Foundation is KH 52's
// other independent-start Chouhan-mapped Civil activity (wind-e2e-KH52.json),
// so this spec always has a fresh fallback if DT is ever burned again.
const CROSS_CI_WIND_CHECKPOINT = {
  subPackage: 'USS Civil and Structural',
  activity: '2. HT Foundation',
  subActivity: 'Pre-Activity Work',
  checkpoint: 'Pre-Activity Checkpoint',
  checklist: 'Documents and report information',
  expectObservations: false,
};

function crossList() {
  return Object.keys(ROLE_LABEL).map((roleKey) => ({
    key: `CROSS_${roleKey}`,
    role: ROLE_LABEL[roleKey],
    roleKey,
    userType: ROLE_USER_TYPE[roleKey],
    grounds: {
      solar: PROJECTS.solar,
      wind: roleKey === 'CI' ? CROSS_CI_WIND_GROUND : PROJECTS.wind,
    },
  }));
}

function groupFor(name) {
  if (name === 'reassigners') return reassignerList();
  if (name === 'candidates') return candidateList();
  return [...candidateList(), ...reassignerList()];
}

// ---------------------------------------------------------------------------
// The store
// ---------------------------------------------------------------------------
function loadFleet() {
  try {
    return JSON.parse(fs.readFileSync(STORE, 'utf8'));
  } catch (e) {
    return { version: 1, environments: {} };
  }
}

function fleetFor(env = environmentKey()) {
  return loadFleet().environments[env] || {};
}

function recordMember(member, env = environmentKey()) {
  const store = loadFleet();
  store.environments = store.environments || {};
  store.environments[env] = store.environments[env] || {};
  store.environments[env][member.key] = member;
  fs.mkdirSync(path.dirname(STORE), { recursive: true });
  fs.writeFileSync(STORE, JSON.stringify(store, null, 2));
  return member;
}

// THE NAMING FORMAT — `RA<KEY><stamp>`, e.g. RASOLARCI178150031.
//
//   RA      fixed prefix: "reassignment". Never reused by any other fleet.
//   <KEY>   the member key with separators stripped, so the project/role/slot
//           is readable straight off the name in DRS Users / Pulse.
//   <stamp> the last 6 digits of Date.now() plus 2 random digits — uniqueness
//           only.
//
// WHY IT DELIBERATELY DIFFERS FROM THE REPO'S OWN SMOKE SCHEME
// (`user-counter-utils.generateUserIdentity`): `ensureSmokeUsers` self-heals
// the smoke fleet by matching on NAME PREFIX, so a reassignment user using
// that shape would be silently adopted as a smoke flow user. The `RA` prefix
// keeps the two fleets disjoint.
function mintIdentity(key) {
  const stamp = String(Date.now()).slice(-6) + Math.floor(Math.random() * 90 + 10);
  const slug = key.replace(/[^A-Za-z0-9]/g, '');
  return {
    name: `RA${slug}${stamp}`,
    email: `ra${slug.toLowerCase()}${stamp}@adani.com`,
    phone: `9${stamp}${Math.floor(Math.random() * 900 + 100)}`.slice(0, 10),
  };
}

module.exports = {
  STORE, PROJECTS, ROLE_LABEL, ROLE_USER_TYPE, CANDIDATES_PER_ROLE,
  REASSIGNER_ROLE_LABEL, REASSIGNER_USER_TYPE,
  CROSS_CI_WIND_GROUND, CROSS_CI_WIND_CHECKPOINT,
  candidateList, reassignerList, crossList, groupFor, loadFleet, fleetFor, recordMember, mintIdentity,
};
