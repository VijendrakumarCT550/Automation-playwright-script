// ===========================================================================
// Pulse-Smoke, Stage 12 — NC DRAFT AT EVERY DEPTH OF THE CREATE FORM (QI).
//
// Port of tests/specs/22_nc_draft_autosave.spec.js onto Pulse-Smoke's own
// fixed roster (PS01/PS02). The QI (an NC creator who gets drafts — so does
// the EE, covered shallowly by PS11) drafts at every depth of the CR5 form:
// Work Location -> Package -> Work Area -> Vendor Name -> the CI / EE
// pickers -> Activity + Sub-Activity -> Work Section -> the fields after it
// -> the photo. The form's own Draft button saves each level; Continue
// (draft-rows.js) resumes it — every field the level filled must still show
// (waiting assertions, since a resumed form fills a beat late). The rest is
// filled, the NC is submitted and starts at V1; at the end every NC must be
// its own record carrying its level's marker.
//
// Ground: A-06c / BL02 (NC family's own ground in this suite, matching
// tests/specs/22 and 09). An NC consumes no Work Section. Desktop only
// (matches the original — this is a deep, 13-level matrix; PS11 already
// covers mobile for the shallow Work-Location-only case).
// ===========================================================================
const { test, expect } = require('@playwright/test');
const { loginFreshUserSession } = require('../utils/helpers');
const { pulseSmokeUser, pulseSmokeAssignees: envAssignees } = require('../utils/pulse-smoke-users');
const { hasDraft, continueDraft } = require('../utils/draft-rows');
const NCCreatePage = require('../pages/NCCreatePage');

function loginFreshRoleSession(browser, role, contextOptions) {
  const { email, password } = pulseSmokeUser(role);
  return loginFreshUserSession(browser, email, password, contextOptions);
}

test.describe.configure({ mode: 'serial' });

const NC_DATA = {
  workLocation: 'A-06c',
  package: 'Civil',
  workArea: 'BL02',
  vendorName: 'CHOUHAN',
  activity: 'Piling - Robotic Docking System',
  subActivity: 'Piling - Robotic Docking System',
  ncQuantity: 2,
  unit: 'EA',
  ncDescription: 'Automated NC draft-autosave (Pulse-Smoke) - pre-draft text',
  defectType: '__first__',
  category: 'Critical',
  targetDateClosureDays: 14,
};
const WORK_SECTION_COUNT = 2;

// The form, in fill order. "assignees" = the CI / EE pickers; "workSection"
// is a multi-select, never re-picked after a resume (a second click deselects).
const FIELDS = [
  'workLocation', 'package', 'workArea', 'vendorName', 'assignees', 'activity', 'subActivity',
  'workSection', 'ncQuantity', 'unit', 'ncDescription', 'defectType', 'category', 'targetDateClosureDays',
];
const upTo = (field) => FIELDS.slice(0, FIELDS.indexOf(field) + 1);

const LEVELS = [
  { key: 'L1-work-location', label: 'Work Location only', fields: upTo('workLocation') },
  { key: 'L2-package', label: '+ Package', fields: upTo('package') },
  { key: 'L3-work-area', label: '+ Work Area', fields: upTo('workArea') },
  { key: 'L4-vendor', label: '+ Vendor Name', fields: upTo('vendorName') },
  { key: 'L5-assignees', label: '+ the CI / EE pickers', fields: upTo('assignees') },
  { key: 'L6-sub-activity', label: '+ Activity + Sub-Activity', fields: upTo('subActivity') },
  { key: 'L7-work-section', label: '+ Work Section', fields: upTo('workSection') },
  { key: 'L8-quantity', label: '+ NC Quantity', fields: upTo('ncQuantity') },
  { key: 'L9-unit', label: '+ Unit', fields: upTo('unit') },
  { key: 'L10-description', label: '+ NC Description', fields: upTo('ncDescription') },
  { key: 'L11-defect-type', label: '+ Defect Type', fields: upTo('defectType') },
  { key: 'L12-category', label: '+ Category', fields: upTo('category') },
  { key: 'L13-everything', label: 'the entire form including the mandatory photo', fields: [...FIELDS], photo: true },
];

function valueFor(key) {
  if (key === 'assignees') return envAssignees(['CI', 'EE']);
  return NC_DATA[key];
}

// Before drafting: this level's fields; everything else null (skipped).
function draftPayload(level) {
  const out = {};
  for (const key of FIELDS) {
    if (key === 'workSection') continue;
    out[key] = level.fields.includes(key) ? valueFor(key) : null;
  }
  if (!level.fields.includes('assignees')) out.assignees = null;
  if (level.fields.includes('workSection')) out.workSectionCount = WORK_SECTION_COUNT;
  out.capturePhoto = !!level.photo;
  return out;
}

// After resuming: only what the level left empty, plus the marker.
function completionPayload(level, marker) {
  const out = {};
  for (const key of FIELDS) {
    if (key === 'workSection') continue;
    out[key] = level.fields.includes(key) ? null : valueFor(key);
  }
  if (level.fields.includes('assignees')) out.assignees = null;
  if (!level.fields.includes('workSection')) out.workSectionCount = WORK_SECTION_COUNT;
  out.ncDescription = marker;
  out.capturePhoto = !level.photo;
  return out;
}

// Reads what the resumed form shows for a field (inputs via inputValue).
async function readField(nc, page, key) {
  switch (key) {
    case 'ncQuantity': return (await nc.ncQuantityInput.inputValue()).trim();
    case 'ncDescription': return (await nc.ncDescriptionInput.inputValue()).trim();
    case 'defectType': return (await nc.getDefectTypeText()) || '';
    case 'targetDateClosureDays': return (await nc.targetDateInput.inputValue()).trim();
    case 'unit': return (await nc.unitDropdown.innerText()).trim();
    case 'category': return (await nc.categoryDropdown.innerText()).trim();
    case 'assignees': {
      const shown = {};
      for (const [role, label] of [['CI', /^\s*Contractor Incharge/i], ['EE', /^\s*AGEL Execution Engineer/i]]) {
        shown[role] = (await page.getByRole('combobox', { name: label }).first().evaluate((el) => el.value || el.innerText || '')).trim();
      }
      return shown;
    }
    default: return (await {
      workLocation: nc.workLocationDropdown, package: nc.packageDropdown, workArea: nc.workAreaDropdown,
      vendorName: nc.vendorNameDropdown, activity: nc.activityDropdown, subActivity: nc.subActivityDropdown,
    }[key].innerText()).trim();
  }
}

test.describe('Pulse-Smoke Stage 12 - NC draft at every depth of the create form (QI, A-06c)', () => {
  let context, page, nc;
  const completed = [];

  test.beforeAll(async ({ browser }) => {
    ({ context, page } = await loginFreshRoleSession(browser, 'QI', {
      permissions: ['geolocation', 'camera'],
      geolocation: { latitude: 23.0225, longitude: 72.5714 },
    }));
    nc = new NCCreatePage(page);
  });
  test.afterAll(async () => { if (context) await context.close(); });

  for (const level of LEVELS) {
    test(`${level.key}: NC draft with ${level.label} — saved, resumed, completed`, async () => {
      test.setTimeout(20 * 60 * 1000);
      const marker = `PS-NC-Draft-${level.key}`;

      expect(await hasDraft(page, 'nc'), `${level.key}: start with no NC draft (a failed earlier level may have left one)`).toBe(false);
      await page.goto(`${process.env.BASE_URL}/my-tasks?type=nc`);
      await nc.goto();
      await nc.clickCreateNC();
      nc.lastDefectType = undefined;
      await nc.fillForm(draftPayload(level));
      const pickedDefect = nc.lastDefectType;
      await nc.clickSaveDraft();
      await page.waitForTimeout(3000);

      expect(await hasDraft(page, 'nc'), `${level.key}: the Draft button should leave a "New NC" In-Draft row`).toBe(true);
      await continueDraft(page, 'nc');
      expect(page.url(), `${level.key}: Continue should open the editable NC draft`).toContain('/create');

      for (const key of level.fields) {
        if (key === 'workSection') continue; // multi-select chips: proven by the submit, not read
        const want = key === 'defectType' ? pickedDefect : valueFor(key);
        await expect.poll(async () => {
          const shown = await readField(nc, page, key);
          if (key === 'assignees') return Object.entries(want).every(([r, n]) => (shown[r] || '').includes(n));
          if (key === 'targetDateClosureDays') return shown !== '';
          return String(shown).includes(String(want));
        }, { message: `${level.key}: "${key}" should survive the NC draft / resume round trip (want ${JSON.stringify(want)})`, timeout: 15000 }).toBe(true);
      }

      await nc.fillForm(completionPayload(level, marker));
      await nc.submitNC();
      const match = page.url().match(/nc\/([a-f0-9-]+)$/i);
      expect(match, `${level.key}: no NC id after submitting the resumed draft (landed on ${page.url()})`).toBeTruthy();
      expect((await nc.getVersionBadge()).toLowerCase(), `${level.key}: an NC completed from a draft starts at V1`).toBe('v1');
      completed.push({ level, marker, ncId: match[1] });
      console.log(`${level.key}: completed drafted NC ${match[1]} marker="${marker}"`);
    });
  }

  test('every drafted-then-completed NC is its own record and carries its marker', async () => {
    test.setTimeout(10 * 60 * 1000);
    expect(completed.length, 'no drafted NC was completed - see the level tests').toBeGreaterThan(0);
    const ids = completed.map((c) => c.ncId);
    expect(new Set(ids).size, `every level should have produced its own NC: ${JSON.stringify(ids)}`).toBe(ids.length);
    for (const { level, marker, ncId } of completed) {
      await page.goto(`${process.env.BASE_URL}/my-tasks/nc/${ncId}`);
      await page.waitForLoadState('networkidle');
      await expect(page.getByText(marker).first(), `NC ${ncId} (${level.key}) should carry its marker`).toBeVisible({ timeout: 15000 });
    }
  });
});
