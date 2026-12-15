const fs = require('fs');
const path = require('path');
const { expect } = require('@playwright/test');
const { drsEnv } = require('../config/drs-environments');
const { nextBatchNumber, generateUserIdentity } = require('./user-counter-utils');
const { openPulseSmokeUserManagement } = require('./pulse-smoke-drs-nav');
const { ensureMapped, isMapped } = require('./drs-wam');
const { CANDIDATE_CONFIGS, VENDOR_NAME, placeFor } = require('../fixtures/pulse-smoke/reassign-candidates');

// A SECOND, fixed, permanent roster (RACI/RAEE/RAQI) — the candidates Pulse-
// Smoke's reassignment stage (queue item 15) reassigns the main 11-role
// roster's own PSMKCI/PSMKEE/PSMKQI TO. Same create-once-reuse-forever model
// as tests/utils/pulse-smoke-users.js + pulse-smoke-wam.js, kept as a fully
// separate file/fixture per the standing "own fixed roster" decision — see
// tests/fixtures/pulse-smoke/reassign-candidates.js's header.
const CANDIDATES_PATH = path.join(__dirname, '..', 'fixtures', 'pulse-smoke', 'reassign-candidates.json');

function loadCandidates() {
  try {
    return JSON.parse(fs.readFileSync(CANDIDATES_PATH, 'utf-8'));
  } catch (e) {
    if (e.code === 'ENOENT') return {};
    throw new Error(`Could not read ${CANDIDATES_PATH}: ${e.message}. Refusing to continue — it may already hold real, permanent users.`);
  }
}

function saveCandidates(candidates) {
  const tmp = `${CANDIDATES_PATH}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(candidates, null, 2));
  fs.renameSync(tmp, CANDIDATES_PATH);
}

// Creates (only if missing) + WAM-maps (only if not already held) every
// reassignment candidate. Returns the full { RACI, RAEE, RAQI } record map.
async function ensureReassignCandidates(browser) {
  const candidates = loadCandidates();
  const missingUsers = Object.keys(CANDIDATE_CONFIGS).filter((key) => !candidates[key]);

  const env = drsEnv();
  const { context, um, ua } = await openPulseSmokeUserManagement(browser);
  try {
    if (missingUsers.length) {
      console.log(`  creating ${missingUsers.length} missing reassignment candidate(s): ${missingUsers.join(', ')}`);
      let batchNumber = null;
      for (const key of missingUsers) {
        const cfg = CANDIDATE_CONFIGS[key];
        if (batchNumber == null) batchNumber = nextBatchNumber();
        const identity = generateUserIdentity(cfg.prefix, batchNumber);
        const vendor = cfg.userType === 'VENDOR' ? VENDOR_NAME : null;

        const res = await um.createUser({ userType: cfg.userType, vendor, ...identity });
        expect(res.status, `create ${key} candidate ${identity.email}`).toBeLessThan(400);
        const row = await um.findUser(identity.email);
        expect(row, `${identity.email} should be listed in Users after the create`).not.toBeNull();
        expect(row.status, `${identity.email} should be Active after the create`).toBe('Active');

        candidates[key] = {
          ...identity,
          role: cfg.role,
          userType: cfg.userType,
          vendor,
          password: process.env.BULK_USER_DEFAULT_PASSWORD,
          baseUrl: process.env.BASE_URL,
          createdIn: `drs-${env.key} user management (Pulse-Smoke reassignment candidates)`,
          mapped: false,
          createdAt: new Date().toISOString(),
        };
        saveCandidates(candidates);
        console.log(`  created ${key}: ${identity.name} <${identity.email}> (${cfg.role}, ${cfg.userType})`);
      }
    } else {
      console.log('  all 3 reassignment candidates already recorded — nothing to create.');
    }

    const place = placeFor();
    for (const key of Object.keys(CANDIDATE_CONFIGS)) {
      const cfg = CANDIDATE_CONFIGS[key];
      const user = { ...candidates[key], role: cfg.role };
      const already = await isMapped(ua, user, place);
      if (already) {
        console.log(`  ${key}: already holds ${cfg.role} @ ${Object.values(place).join(' > ')}`);
      } else {
        await ensureMapped(ua, user, place);
        console.log(`  ${key}: mapped ${cfg.role} @ ${Object.values(place).join(' > ')}`);
      }
      candidates[key].mapped = true;
    }
    saveCandidates(candidates);
  } finally {
    await context.close();
  }

  return candidates;
}

function reassignCandidate(key) {
  const candidates = loadCandidates();
  const user = candidates[key];
  if (!user) {
    throw new Error(
      `No reassignment candidate recorded for "${key}" in ${CANDIDATES_PATH} — run ` +
      `ensureReassignCandidates() first (PS26's own ground/setup test).`
    );
  }
  return user;
}

module.exports = { CANDIDATES_PATH, loadCandidates, ensureReassignCandidates, reassignCandidate };
