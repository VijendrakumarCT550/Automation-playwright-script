// RFI / NC creation on the new (CR5) model: the data in
// tests/fixtures/pulse-create-data.json (keyed by PULSE_ENV) and the shared
// "create with assignees" steps used by specs 58, 59 and 60.
//
// A user reference in the data is one of:
//   * a prefix recorded by spec 56 in last-created-users.json ("EECR" -> that user);
//   * an email ("EECRhiyUser251@adani.com") -> { email, name = the part before @ };
//   * anything else -> a literal user name as the form's picker shows it.
const { expect } = require('@playwright/test');
const { environmentKey } = require('../config/environments');
const { loadLastCreatedUsers } = require('./user-counter-utils');
const { discardCreateForm } = require('./rfi-dependency-flow');
const MyTasksPage = require('../pages/MyTasksPage');
const RFICreatePage = require('../pages/RFICreatePage');
const RFIChecklistPage = require('../pages/RFIChecklistPage');
const NCCreatePage = require('../pages/NCCreatePage');
const DATA = require('../fixtures/pulse-create-data.json');

// null when this env has no block (an old-model env): the specs skip, so a
// whole-folder run on pulse-test does not die loading them.
function createData() {
  return DATA[environmentKey()] || null;
}

function resolveUser(ref) {
  const recorded = loadLastCreatedUsers()[ref];
  if (recorded) return { ...recorded };
  if (/@/.test(ref)) return { email: ref, name: ref.split('@')[0] };
  return { name: ref };
}

// { EE: 'EECR', QI: 'Some Name' } -> { EE: 'EECRbsqUser252', QI: 'Some Name' }
function resolveAssignees(assignees = {}) {
  return Object.fromEntries(Object.entries(assignees).map(([role, ref]) => [role, resolveUser(ref).name]));
}

// THE FLOW USERS COME FROM .env (app owner, 2026-11-02): CI_ / EE_ / QI_
// EMAIL + PASSWORD as always, plus <ROLE>_NAME - the name the create form's
// pickers list (they pick by name). The app owner switches users there by
// commenting lines; the code never chooses them.
const ROLE_LABEL = { CI: 'Contractor Incharge', EE: 'Execution Engineer', QI: 'Quality Inspector' };

function envFlowUser(role) {
  return {
    role: ROLE_LABEL[role],
    email: process.env[`${role}_EMAIL`],
    password: process.env[`${role}_PASSWORD`],
    name: process.env[`${role}_NAME`],
  };
}

// ['EE', 'QI'] -> { EE: <EE_NAME>, QI: <QI_NAME> }; a missing name is an error
// naming the .env key, never a guess.
function envAssignees(roles) {
  return Object.fromEntries(roles.map((role) => {
    const name = process.env[`${role}_NAME`];
    if (!name) throw new Error(`${role}_NAME is not set in .env - the create form picks the ${ROLE_LABEL[role]} by name`);
    return [role, name];
  }));
}

// Drafts (app owner, 2026-11-02): CI / EE / QI autosave a draft that only
// Cancel + "Yes" discards; PM / EL / QL have no draft at all. So a create that
// fails part-way is cancelled for the flow roles, never left behind.
const DRAFT_ROLES = /contractor incharge|execution engineer|quality inspector/i;

async function cancelNcForm(page) {
  if (!/\/nc\/create/.test(page.url())) return;
  await page.getByRole('button', { name: 'Cancel', exact: true }).click({ timeout: 5000 });
  await page.getByRole('button', { name: /^\s*yes\s*$/i }).first().click({ timeout: 10000 });
  await page.waitForURL((u) => !/\/nc\/create/.test(u.pathname), { timeout: 15000 }).catch(() => {});
}

// Logged-in CI on My Tasks -> a submitted RFI. Returns { id, code, picked, workSection }.
async function createRfiWithAssignees(page, rfi, creator) {
  const assignees = resolveAssignees(rfi.assignees);
  const form = new RFICreatePage(page);
  try {
    // From anywhere (e.g. the previous RFI's view page) back to My Tasks.
    if (!/\/my-tasks\/?$/.test(new URL(page.url()).pathname)) {
      await new (require('../pages/DashboardPage'))(page).goToMyTasks();
    }
    const tasks = new MyTasksPage(page);
    await tasks.waitForLoad();
    await tasks.clickCreateRFI();
    const workSection = await form.fillForm({ ...rfi.form, assignees });
    expect(form.pickedAssignees, 'the form should ask the CI for exactly these users').toEqual(assignees);
    await form.clickProceed();
    const checklist = new RFIChecklistPage(page);
    await checklist.fillAllObservations('OK - as per standard', true);
    await checklist.submitRFI();
    const id = (page.url().match(/rfi\/([a-f0-9-]+)\/view/i) || [])[1];
    expect(id, `RFI view URL after submit, got ${page.url()}`).toBeTruthy();
    const code = await form.getVisibleCode().catch(() => null);
    return { id, code, picked: form.pickedAssignees, workSection };
  } catch (err) {
    if (DRAFT_ROLES.test(creator.role || '')) await discardCreateForm(page).catch(() => {});
    throw err;
  }
}

// Logged-in creator -> a submitted NC. Returns { id, code, picked }.
async function createNcWithAssignees(page, nc, entry, creator) {
  const assignees = resolveAssignees(entry.assignees);
  const form = new NCCreatePage(page);
  try {
    await form.goto();
    await form.clickCreateNC();
    await form.fillForm({
      ...nc.form,
      assignees,
      ncDescription: `Automated NC with assignees - created by ${creator.role || entry.creator}`,
    });
    expect(form.pickedAssignees, `the form should ask ${entry.creator} for exactly these users`).toEqual(assignees);
    await form.submitNC();
    const id = (page.url().match(/nc\/([a-f0-9-]+)$/i) || [])[1];
    expect(id, `NC URL after submit, got ${page.url()}`).toBeTruthy();
    const code = await form.getVisibleCode().catch(() => null);
    return { id, code, picked: form.pickedAssignees };
  } catch (err) {
    if (DRAFT_ROLES.test(creator.role || '')) await cancelNcForm(page).catch(() => {});
    throw err;
  }
}

// The record's visible code, re-read from its own page while it still shows a
// DRAFT placeholder (it can, straight after submit). kind: 'rfi' | 'nc'.
async function readRecordCode(page, kind, id, first = null) {
  const RFIReviewPage = require('../pages/RFIReviewPage');
  const prefix = kind === 'rfi' ? /^RFI-/ : /^NC-/;
  let code = first;
  for (let i = 0; i < 6 && !(code && prefix.test(code)); i += 1) {
    await page.waitForTimeout(3000);
    await page.goto(`${process.env.BASE_URL}/my-tasks/${kind}/${id}${kind === 'rfi' ? '/view' : ''}`);
    await page.waitForLoadState('networkidle').catch(() => {});
    code = await new RFIReviewPage(page).getVisibleCode().catch(() => null);
  }
  expect(code, `the new ${kind.toUpperCase()}'s visible code`).toMatch(prefix);
  return code;
}

module.exports = {
  createData, resolveUser, resolveAssignees, createRfiWithAssignees, createNcWithAssignees, readRecordCode,
  envFlowUser, envAssignees, cancelNcForm,
};
