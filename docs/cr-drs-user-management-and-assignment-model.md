# CR set: user management and WAM move to DRS; assignees are picked at creation

**Status:** recorded 2026-10-27, before any code change. This doc is the plan
for the update; nothing below has been explored live yet.

**Deployed on:** `drs-dev` and `pulse-qa`. Other environments (`pulse-dev`,
`pulse-test`, `drs-uat`) are assumed to still run the old model until stated
otherwise. That split matters for the suite (see §5.1).

---

## 1. The change requests (client side, as given)

| # | CR | Summary |
|---|---|---|
| CR1 | **User management** | User creation moves from PULSE to **DRS Common User Management**, for **all roles**: Admin, Cluster Admin, Site Admin, Plot Admin, PM, EL, QL, CM, EE, QI, CI. The app owner corrected an earlier assumption on 2026-10-27 that the admin tiers would stay in PULSE. |
| CR2 | **Work Area Mapping** | WAM stays mandatory, but it lives in DRS. Selecting a Work Location **includes every Work Area in it by default**; authorized users can **exclude** specific Work Areas. |
| CR3 | **Multiple users** | Several users of the **same role** can be mapped to the **same Work Area** within a Work Location. |
| CR4 | **Multiple roles** | One person can hold **several roles**, and operates under **one active role at a time**. |
| CR5 | **RFI/NC persona selection** | While creating the request, the creator selects all personas involved in the flow. |
| CR6 | **Stored assignment** | The selected assignees are **stored on the record**. They are not recalculated from the current mappings. |
| CR7 | **Reporting and migration** | Pending lists, dashboards, reports, assignment history and existing records must stay consistent with the new assignment model. |

---

## 2. Old model vs new model

| Area | Old (what the suite is built on) | New |
|---|---|---|
| Where users are created | PULSE `/users/list`, Add User dialog (`UserManagementPage`) | DRS Common User Management (the `auth-mgmt-<env>` app, which already hosts Vendors since 2026-10-01) |
| Where WAM is done | PULSE `/wam`, Add Details dialog, one row per Work Area, opt-in per row (`WAMPage`) | DRS. Picking a Work Location includes all its Work Areas, and you exclude the ones you don't want (opt-out) |
| Users per role per Work Area | CI, QI and EE rows hold **one** user, so a pick **evicts** the incumbent (§3.7 of the conventions doc). Multi-assignee rows are capped at 3 by the suite (§3.7a) | Many users of the same role can share a Work Area |
| Roles per person | One account = one role. It is baked into the name prefix (`CISL…`), the fixture key, the `.env` key (`CI_EMAIL`) and the session | One account, many roles, one active at a time |
| Who works on a record | Anyone mapped by WAM to the area/package (any mapped EE or QI sees it) | Exactly the users the creator picked, stored on the record |
| How the QI is chosen | Nobody picks one. EE approval just submits, and every QI mapped to the area/package gets the record | The creator picks it at creation. EE approval is unchanged |
| Effect of remapping on existing records | Already a snapshot (specs 47/49/54/55). A **new** record took the **current** WAM holder | Stored selection. A new record takes **whoever the creator picks** |

---

## 3. Impact on the suite, per CR

These are the main touch points, not a full list. The full inventory with line
numbers was gathered on 2026-10-27, and each implementation phase should re-grep
its own area before editing.

### CR1 — user creation in DRS, all roles

- **Becomes obsolete on the new model:** `tests/pages/UserManagementPage.js`
  (PULSE Add User) and `DashboardPage.navUsers`.
- **Single creation choke point:** `tests/utils/smoke-user-factory.js`
  `createSmokeUser`. Every created user goes through it, including
  `ensureSmokeUsers` self-heal (`tests/utils/smoke-users.js`), which roughly 25
  SM stages call. **Swapping this one function to a DRS implementation covers
  most of the suite.**
- **Specs that ARE user creation:** `specs/12_user_management`,
  `smoke/SM01_user_creation`, `smoke/SM10_user_management`,
  `specs/30_reassign_fleet_setup`, `integration/IN01_users` (also run by
  onboarding).
- **Add User checks inside other specs:** `online-role-regression.js` section
  "5. USERS" (Add User icon visibility per tier, PAD work-location
  jurisdiction), `specs/33_negative_authorisation` (Users route allow/deny), and
  seven `tests/specs/inspection/00_inspect_*` specs.
- **Fixtures:** `last-created-users.json` records a PULSE `baseUrl` per user, and
  that URL decides the user's environment (`user-counter-utils.js`). DRS-created
  users need the **PULSE** env they're for recorded, not the DRS host.
- **Reusable on the DRS side:** `tests/drs/pages/UserManagementVendorPage.js`
  already logs in to `auth-mgmt` (own host, own login, tabs Users · Roles ·
  Vendors) and has a find-or-create pattern. `tests/config/drs-environments.js`
  has `userManagementUrl`, but **`auth-mgmt-dev` is marked NOT VERIFIED**, and
  `drs-dev` is exactly where this CR landed.

### CR2 — WAM in DRS, include all and exclude some

- **Becomes obsolete on the new model:** `tests/pages/WAMPage.js` (whole
  per-row include model), `tests/utils/smoke-wam.js`, `DashboardPage.navWAM`.
- **Single prerequisite choke point:**
  `tests/utils/smoke-prereqs.js` `ensureWorkAreaMapping`. Twelve SM stages, the
  integration specs and `OB03` call it. Like CR1, re-implementing it against
  DRS covers most callers.
- **Specs that ARE WAM:** `specs/06, 07, 13, 18, 25, 26, 27, 28`,
  `smoke/SM03, SM04, SM11, SM12, SM13, SM19, SM20, SM21, SM22, SM27`,
  `onboarding/OB03_pulse_wam`.
- **Semantics flip:** "demap" (Clear value on a row) becomes "exclude", and
  "assign only the areas the chain names" (SM03) becomes "include the Work
  Location, then exclude the rest". A Work Area added to a Work Location later
  (for example `OS01` importing new areas) is **automatically included** for
  everyone mapped at that Work Location. That needs a dedicated check.
- **Ground allow-lists** in `tests/config/projects.js` (`smokeMappedWorkAreas`,
  `featureGround.*`) assume opt-in. Under opt-out they become the areas to
  *keep*, and everything else is excluded.

### CR3 — several users of the same role on one Work Area

- **Rules that go away:** single-assignee eviction (conventions §3.7,
  smoke-framework R3), the multi-assignee cap of 3 (`WAMPage.enforceRowCap`,
  §3.7a), and `multi:false` throughout `smoke-wam.js`, `smoke-prereqs.js`,
  `smoke-users.js` and the SM WAM stages.
- **Ground design that existed only to avoid eviction:** the solar band shift to
  BL03–BL06 (decision log 2026-09-03), `featureGround.wamSweep`/`wamMutate`,
  the isolation rules in `reassign-fleet.js`, and the single shared user set in
  `integration/drs-profile.js`. These can be simplified, **but only after the
  old-model environments stop being targets** (§5.1).
- **Specs whose setup assumes "one CI per area":** reassign `47`, `49`, `54`,
  `55`. States like "nobody mapped to the area" now need explicit setup.

### CR4 — one person, several roles, one active

- **Nothing in the suite switches roles today.** There is no role chooser in
  `LoginPage`, and every helper derives behaviour from a role passed in
  (`helpers.js` `loginAsRole`, `loginFreshRoleSession`, `loginAsFlowUser`: the
  PWA wait and the jump to My Tasks are both decided by role).
- **Role is baked into identity:** the fixture is keyed by prefix → one entry
  with one `role` (`last-created-users.json`, `resolveSmokeUsers`,
  `drs-profile.drsUsers`, `reassign-fleet.json`). `.env` has one account per
  role (`CI_EMAIL`, …). `smoke-prereqs.wamFiltersFor` reads the WAM role filter
  from `user.role`.
- **Per-role screen checks that assume one role per account:** `specs/31`,
  `SM17` (menu per tier), `online-roles/*` and `SM18`, `specs/33` (route
  matrix), `WAMPage`'s read-only own-role field.
- **New behaviour to test:** switching the active role changes the menu,
  pending list, dashboard and create rights. A record assigned to the user as
  EE must not show under their QI role (to confirm).

### CR5 — creator picks the workflow users, QI included

- **No assignee fields exist** in `RFICreatePage` or `NCCreatePage`.
  `NCCreatePage.vendorNameDropdown` is a vendor, not a workflow user.
- **Every creation call site** must pass assignees: `rfi-flow-turns.js`,
  `nc-flow-turns.js`, `smoke-rfi-turns.js`, `smoke-nc-turns.js`,
  `rfi-smoke-walk.js`, `rfi-dependency-flow.js`, `smoke-prereqs.createSeedRfi`/
  `createSeedNc`, `linked-nc-flow.js`, plus direct callers in specs 02, 03, 14,
  20, 24, 32, 39, 42, 43, 47, SM09, SM23–SM26, SM28, OB04, OB05, IN03, IN04,
  IN15, IN16. **Make the assignees part of the RFI/NC data block** (profile and
  `projects.js`), defaulting to the run's own CI/EE/QI. Then most call sites
  only need the data, not new code.
- **NC has five creators** (QI, EE, PM, EL, QL, conventions §3.8c). Each one now
  also picks assignees. Which roles an NC needs is still to be confirmed (§6).
- **Linked NC raised from an RFI review** (`RFIReviewPage.fillLinkedNc`): check
  whether it gets its own assignee fields.
- **EE approval:** the EE screen is unchanged; it never had a QI pick, and
  `RFIReviewPage.approve()` stays as it is. What's new is an assertion: after
  EE approval, the RFI is in the **chosen** QI's pending list and **not** in
  another QI's mapped to the same area.

### CR6 — assignees stored on the record

- The WAM demap/patch specs (`25–28`, `SM19–SM22`) only check that the WAM row
  persists. They don't break; they're where to add "remapping or excluding does
  not move existing records".
- **Specs that already assert the snapshot**: `47` S1, `49`, `54` S1, `55`. These
  stay valid, reframed as "stored selection".
- **Specs whose premise conflicts:** `47` S2 and `54` S2 ("a new record after
  the remap carries the NEW holder"). Under CR5/CR6, the new record carries
  whoever the creator picked. These need rewriting, not just re-running.
- **Reassign setup** `42`, `43`, `reassign-records.js` (`NC_CREATOR = 'QI_D'`)
  and the fleet arms in `reassign-fleet.js`: the records got the right
  assignees by being raised on a WAM cell. Now they get them by explicit
  selection.

### CR7 — pending lists, dashboards, reports, history, migration

- **Reassignment:** `ReassignPage` (eligible-assignee list), `reassign-*.js`,
  specs `11`, `SM14`, `40–55`. Eligibility came from Add User provisioning plus
  WAM (`reassignment-scenarios.md` §1.2). Re-derive it once both live in DRS.
- **Pending lists:** `rfi-nav.openFromPendingWithMe`, `nc-nav.js`,
  `MyTasksPage`, `reassign-rfi-ops.rfiQueueHas`, `online-role-regression.js`
  (Pending with others / Approved). Add a check that a record shows **only**
  for the chosen user, not for every same-role user on the area.
- **Dashboards:** `DashboardPage`, `DashboardFilterPage`, `SM15`, `SM16`,
  `SM17`, `SM29` (seeds by WAM scope), specs `04`, `19`, `31`, and the EL/QL
  WAM-scope exemption in `online-role-regression.js`. Decide whether counts
  follow stored assignment, mapping scope, or both (§6).
- **Reports:** `ReportsPage`, `online-role-regression.js` reports section, gap
  G-11.
- **Assignment history:** not covered by anything today.
- **Migration: no specs exist.** The nearest are `47` S4 and `54` S4 (an
  explicit reassign moves an old record). Records and mappings carried over from
  the PULSE model are untested.

---

## 4. Docs and rules this CR set makes stale

Update these when the matching code lands. Don't delete history; mark entries as
superseded, with the date.

| Doc | Sections |
|---|---|
| `app-owner-decisions-and-conventions.md` | §3.6 (per-tier role restriction and row granularity: re-measure on DRS), §3.7 (single-assignee eviction), §3.7a (row cap), decision log 2026-09-03 (band shift because of eviction) |
| `smoke-e2e-framework.md` | §3 stage map (SM01 users, SM03 WAM), R3 ground rule (WAM CI+QI evicts), §4 ground allocation, the 2026-09-09 users-file and self-heal section |
| `wam-crud-coverage.md`, `wam-hierarchy-business-logic.md` | whole files describe PULSE WAM |
| `rfi-business-logic.md` | §2 (WAM decides who sees the RFI), §8 (role hierarchy), §9 (tiles per role) |
| `reassignment-scenarios.md` | §1.2–§1.3 (eligibility from Add User, snapshot from WAM), §2 fleet tables, Family S, §3f, §3h |
| `work-region-hierarchy.md` | §2b (WAM decides participation), §8 |
| `drs-pulse-integration.md` | IN01 = PULSE Add User, §9 Phase 2 items 1–2, Round 6 (still the useful reference for `auth-mgmt`) |
| `drs-onboarding-suite.md` | §1 table (IN01, OB03), §4 |
| `automation-coverage-and-gaps.md` | G-13, G-19, G-27 (Add User), G-11 (reports); new gaps for multi-role, migration and assignment history |
| `mobile-view-rfi-flow.md` | the CI → EE → QI cycle description |

---

## 5. How to carry this through the suite

### 5.1 The environment split comes first

The CRs are live on `pulse-qa` + `drs-dev` only. The suite also targets
`pulse-dev`, `pulse-test` and `drs-uat`, and the conventions doc says specs
1–31 must keep working unchanged. So the change cannot be a straight swap.

**Proposal:** add an `assignmentModel: 'pulse-wam' | 'drs'` setting per
environment in `tests/config/environments.js`, and let the two choke points
dispatch on it:

- `createSmokeUser` → PULSE Add User, or DRS User Management;
- `ensureWorkAreaMapping` → PULSE WAM, or DRS WAM (include/exclude).

PULSE-only specs (12, SM01, SM10, the WAM specs) are skipped with a clear
reason on a `drs` environment instead of failing. When every environment has
moved, the PULSE branch and its rules (eviction, cap, ground bands) are retired
in one go.

### 5.2 Phases

| Phase | Work | Output |
|---|---|---|
| 0. Recon | Read-only inspection specs on `drs-dev` + `pulse-qa`: the DRS User Management Users tab (create form, roles, multi-role), DRS WAM (include/exclude UI and request), the RFI and NC create forms' new assignee fields, the EE approval screen, a role switcher after login, and a multi-role user's pending list. **Ask before multi-round exploration** (standing rule). | Findings appended to this doc, §7 |
| 1. Config | `assignmentModel` per environment; verify `auth-mgmt-dev`; confirm `pulse-qa` ↔ `drs-dev` pairing | `environments.js`, `drs-environments.js` |
| 2. Users in DRS | `DrsUserManagementPage` (Users tab, find-or-create); DRS branch of `createSmokeUser`; fixture records the PULSE env the user is for; multi-role entries (one person, a list of roles) | page object, factory, fixture shape v3 (back-compatible) |
| 3. WAM in DRS | `DrsWamPage` (Work Location include, Work Area exclude); DRS branch of `ensureWorkAreaMapping`; ground lists become keep-lists | page object, prereqs |
| 4. Assignees at creation | Assignee fields in `RFICreatePage` / `NCCreatePage` (plus linked NC if present); assignees in the RFI/NC data blocks, defaulting to the run's own users; all creation call sites pass them through | page objects, data blocks, flow helpers |
| 5. Active role | Role switch in `LoginPage` / helpers; `loginAs(user, role)`; offline/PWA handling decided by the active role | helpers |
| 6. New coverage (in `tests/specs/` first, then promoted to smoke) | (a) two same-role users on one area, record goes only to the chosen one; (b) after EE approval the RFI reaches only the QI the creator picked; (c) remap or exclude after creation doesn't move the record; (d) a new area added to the Work Location is auto-included; (e) multi-role user: per-role menu, pending list and dashboard; (f) pending/dashboard/report counts under the new model; (g) assignment history; (h) records created before the cut-over still route and report correctly | new specs |
| 7. Rework conflicting specs | 47 S2 and 54 S2; reassign setup 42/43 and fleet arms; reassignment eligibility | spec edits |
| 8. Docs | §4 table; mark superseded rules with the date | doc edits |

Phases 2–4 are what unblock everything else on `pulse-qa`. Without them, no
stage can create users or records there.

---

## 6. Open questions for the app owner

1. **Which roles does each request need?** RFI: CI, EE, QI? Does the CI creator
   pick themself, or is it implied? NC: which reviewers, and does it differ
   per creator (QI / EE / PM / EL / QL)?
2. **Is the assignee list filtered by mapping?** Can the creator only pick users
   mapped to that Work Area (with the role active)? What happens if a picked
   user is excluded or unmapped afterwards: does the record stay with them (CR6
   says yes), and can they still act on it?
3. **Linked NC from an RFI review:** does it get its own assignee fields?
4. **Multi-role login:** is the active role chosen at login, switched from a
   menu, or both? Does a pending list show records for the active role only?
5. **Which roles can exclude Work Areas** in DRS WAM ("authorized users")?
   Does the per-tier assign restriction (§3.6) still apply in DRS?
6. **Dashboards and reports:** do counts follow the stored assignee, the
   mapping scope, or both? For EL/QL/PM, who are not assignees on a record?
7. **Migration:** were existing records rewritten with stored assignees from
   the old WAM? Is there a cut-over date to pick "old records" by?
8. **Reassignment:** is it still in PULSE? Does its eligible list come from the
   DRS mapping?
9. **Other environments:** when do `pulse-dev`, `pulse-test` and `drs-uat` get
   this?
10. **Is the `.env` admin account** (`ADMIN_EMAIL`) also managed in DRS now, and
    is it the same login for both apps?

---

## 7. Findings log

### 2026-10-31 — CR1 user creation + role/place assignment (drs-dev)

Spec: `tests/drs/inspection/00_drs_explore_round30_user_management_users.spec.js`
(read-only, every non-GET aborted on every host; zero writes attempted).
Dumps in `drs-explore/round30/`.

**Getting there**
- DRS `/projects` → profile avatar → menu `App Setting · User Management · Help · Logout`.
  User Management opens in a **new tab** at `auth-mgmt-dev…/login`. It has its
  **own login**, and the DRS Super Admin creds work. `auth-mgmt-dev` is now
  **verified** (`drs-environments.js`).
- After login: `/appSettings/users`. Top tabs `App Settings · DRS · HOTO · Pulse`;
  App Settings sub-tabs `Users · Roles · Vendors`.

**Users grid:** `No. | Name | Email | Phone | Manager Email | Status | Action(edit)`,
plus Search, Filter and Add User. There is **no Role column and no User Type column**.

**Add User dialog**
- Fields: `User Type*` (combobox: `Vendor`, `AGEL`), `Name*`, `Email*`, `Phone*`,
  `Sap Id`, `Manager Email` (combobox, ~544 emails), `Status*` (`Active`, `Inactive`), Save.
- **Status rule (app owner, 2026-10-31):** create users as `Active`. An
  `Inactive` user is **not visible for mapping** in User Assignments. Worth a
  negative check: an Inactive user must not appear in the "+" picker.
- **Vendor** adds a mandatory `Vendor*` combobox (~343 vendors) right after User
  Type. AGEL has no extra field.
- **No role field.** Roles are granted separately (below).
- Comboboxes open from their "Toggle suggestions" button. Clicking the input times out.
- Empty Save (AGEL picked) showed **only "Status is required"**. Blank
  Name/Email/Phone got no message, and no request went out. **Round 31 confirmed
  it's a validation-message gap:** with Status = Active and Name/Email/Phone blank,
  Save does nothing, with no message, no request and the dialog left open. The same
  happens for Vendor with no Vendor picked. Format checks do show messages: *"Enter
  a valid email address"* and *"Phone must be a valid 10-digit number"*. For the
  suite, a closed dialog plus the create response is the only proof of a create.
- **Edit User** has no User Type and no Vendor field (Name, Email, Phone, Sap Id,
  Manager Email, Status), so a user's type/vendor can't be read back from the UI.

**Granting roles: Pulse tab** (`/pulse/roles`, `/pulse/userAssignments`)
- *Roles* tab: `Role | Users`. Pulse roles: Admin, Cluster Admin, Contractor
  Incharge, Contractor Manager, Execution Engineer, Execution Lead, Management
  User, Plot Admin, Project Manager, Quality Inspector, Quality Lead, Site Admin,
  Site Head, Super Admin. For Execution Engineer it says *"This role is held at a
  place. Grant it from User Assignments, where you pick the place."*
- *User Assignments* tab: `Role → Place → Users`, with Save/Cancel at page level.
  Place is a cascade **Cluster → Site → Work location** (no Work Area level).
  Each user at the place shows a "Remove from this place" button and, **per
  package (Civil / Electrical / Mechanical), an "Exclude work areas"
  combobox**, with the note *"Placed on the work location, so every package on it
  is covered."* This confirms CR2 (include by default, exclude per package) and
  CR3: 11 Execution Engineers sit on Gujarat › Khavda › S-01 - 75MW.
- The Users-column **"+"** (round 31) opens an **"Add a user"** dialog with a
  `User` combobox ("Pick a user"), `Packages` (Civil / Electrical / Mechanical,
  each with "Exclude work areas"), the note *"Placed on the work location, so every
  package on it is covered."*, and `Cancel` / `Add`. `Add` is disabled until a
  user is picked. "Pick a user" lists ~1056 entries as `Name (email)`, AGEL and
  Vendor users alike. The Civil exclude list for S-01 - 75MW has 51 Work Areas
  (BL01–BL06, Culvert 1–5, Drain1–20, Road1–20). After Add, the page-level
  **Save** commits. Whether Inactive users are filtered out of the picker is
  untested, because no Inactive user was known; spec 56 will create one to check.
  Spec: `tests/drs/inspection/00_drs_explore_round31_add_user_validation_and_place_picker.spec.js`.

**DRS tab** (`/drs/roleMappings`): its own *Role Mapping* (People / Roles) and
*Work Area Mapping* (Personnel | Role | Work Location | Work Areas) for **DRS**
roles. This is separate from the Pulse tab. App Settings → Roles lists "who holds each role"
per app (`Admin · DRS`, `Admin · Auth Management`, …).

**Phase 2 built, 2026-11-02:** `tests/specs/44_drs_user_creation.spec.js` and
`tests/drs/pages/UserManagementUsersPage.js` create one user per Pulse role (the
11 of spec 12), Status Active, positive path only. Vendor users get
`AUTOMATION SERVICE CONTRACTOR`. The create request is
`POST <auth-mgmt>/api/v1/Personnels` (200). Users are recorded in
`last-created-users.json` under `qa` with their own `…CR` prefixes (`EECR`,
`QICR`, `CICR`, …) and `roleGranted: false`. Batch 251 created all 11 on
drs-dev, about 6 s per user. `USER_BATCH=<n>` finishes a partly-created batch.

**Phase 3 (mapping) built, 2026-11-02:** `tests/specs/45_drs_user_assignments.spec.js`
and `tests/drs/pages/UserAssignmentsPage.js` map spec 56's users through Pulse →
User Assignments. **Who goes where is data:** `tests/fixtures/drs/pulse-user-assignments.json`
(per DRS env: `vendor`, plus `users` → prefix → `places`, with optional `exclude`).
Edit it to map users somewhere new.
- Place levels per role (round 32): Admin/Super Admin have none ("Full access");
  Cluster Admin = Cluster; Site Admin/Site Head = + Site; Plot Admin/PM = + Work
  location; CI/CM/EE/EL/QI/QL = + Work location, with per-package exclude;
  Management User can stop at any level, down to Work area.
- The user is picked **by email**. The picker shows emails **lowercased**, and
  `getByRole('option')` doesn't resolve inside this modal, so a CSS
  `[role=option]` is used. Add only stages the change; the page **Save** commits it
  (`PUT /api/v1/pulse/users/{id}/roles/{id}/assignments`, 200). Each add is
  re-verified by reopening the place.
- **Vendor users are offered only where their vendor is mapped.** CI/CM under
  `AUTOMATION SERVICE CONTRACTOR` got "No user found" on S05b/A-06c, which carry
  `M S CHOUHAN INFRAVENTURES PVT LTD` (the drs-dev name; Pulse has no "PVT LTD").
  So spec 56 takes the vendor from the same JSON. Edit User can't change a vendor:
  wrong-vendor users must be re-created.
- **Work Area scope is exclusion-only (app owner, 2026-11-02).** For the
  package roles (CI/CM/EE/EL/QI/QL), no exclusion means **every Work Area of every
  package** on the Work location (Civil, Electrical; Mechanical is WTG-only, not
  solar). To limit a user to, say, Civil + WA01, exclude every other Civil area and
  **all** Electrical and Mechanical areas. The JSON takes either `exclude` (areas to
  leave out) or `only` (areas to keep, so everything else in every package is
  excluded). `only` reads the live dropdown options. **Not yet exercised live:**
  batch 251 used no exclusions.
- **Add stages, Save commits.** Each Add puts the user in the Users list with an
  **"Added"** badge (several can be staged), and one Save commits them all. Spec 57
  asserts the "Added" badge before pressing Save.
- **S05b refuses the package roles on drs-dev. This is an APP BUG (app owner,
  2026-11-02), not missing data;** S05b stays in the plan so spec 57 keeps
  flagging it. *"a Execution Engineer place needs
  a package; Cannot place on S05b: no package has work there, and Pulse needs one
  for this role"*. The same applies to QI/EL/QL, and CI/CM aren't offered there.
  PM and Plot Admin, which need no package, map fine.
- **Batch 252 (2026-11-02), clean end-to-end run:** spec 56 created all 11 in a
  single run (35 s), with CI/CM under M S CHOUHAN from the start. Spec 57 mapped all
  of them with the same placement as batch 251 below; each save was re-verified in
  the Users list. The only failures were the S05b app bug (EE/QI/EL/QL refused,
  CI/CM not offered). Already-mapped is decided from the Users list after it has
  loaded, and after scrolling it to the end in case it renders lazily. If "Pick a
  user" doesn't offer the user, the list is checked again before failing.
- Result for batch 251: all 11 mapped. EE/QI/EL/QL/CI/CM on A-06c only (S05b
  refused); PM/Plot Admin on S05b + A-06c; Site Admin Khavda; Cluster Admin
  Gujarat; Admin full access. The CI/CM are `CICRptcUser251`/`CMCRkagUser251`
  (re-created under M S CHOUHAN). The first pair, under Automation, is orphaned.

**Phase 4 (assignees at creation) built, 2026-11-02, pulse-qa:**
`tests/specs/inspection/00_inspect_assignee_selection_on_create.spec.js`, then
specs `46_rfi_create_with_assignees` and `47_nc_create_with_assignees`, with data in
`tests/fixtures/pulse-create-data.json`.
- DRS-created users log in to Pulse with `BULK_USER_DEFAULT_PASSWORD`. The header
  shows their name and role.
- **The field order changed:** Work Location → **Package → Work Area** (→ Vendor
  Name for NC) → user pickers → Sub-Package/Activity/…. Every list cascades from the
  one above and is scoped by the creator's WAM (app owner). The pickers stay
  **disabled** until Location/Package/Area are chosen.
- **Pickers:** `AGEL Execution Engineer *`, `AGEL Quality Inspector *` and
  `Contractor Incharge *`. A creator in the flow picks the other two (RFI as CI: EE
  + QI; NC as QI: CI + EE); anyone else picks all three (NC as PM). Options are
  WAM-mapped user **names** (A-06c / Civil: 21 EE, 14 QI, 10 CI). Short names like
  "2" exist, so the option is matched by its exact accessible name. A hasText
  regex doesn't work, because the option's raw text holds more than the name.
- `BasePage.isPackageBeforeWorkArea` and `selectAssignees` let `RFICreatePage` and
  `NCCreatePage.fillForm` follow whichever order the form shows, and fill the pickers
  from `data.assignees`. Old-model forms show no pickers. **Not yet re-run on an
  old-model environment.**
- **Created live:** `RFI-A-06c-BL01-CIV-21` (CI → EE + QI, Work Section R01-T09),
  `NC-A-06c-BL01-CIV-20` (QI → CI + EE) and `NC-A-06c-BL01-CIV-21` (PM → CI + EE +
  QI).
- **The record view does not show the chosen users** (the NC view shows only the
  creator), so CR6 "goes to exactly them" must be proven from the assignees'
  pending lists, in the flow specs.
- **Drafts on the new model (app owner, 2026-11-02):**
  - **CI, EE, QI:** draft **autosave is still on**, and the **Draft** button also
    saves a draft. A draft is discarded **only** by Cancel on the create form
    plus confirming the cancel popup. Leaving the form any other way keeps it. So
    a spec that opens a create form and does not submit must Cancel + confirm, as
    `discardCreateForm` does for RFI.
  - **PM, EL, QL** (NC creators only): **no draft feature at all**. They have no
    "Pending with me" tile, so there is nowhere a draft could live.
  - The `/my-tasks/nc/create/<uuid>` URL and "Created … ago" stamp are not
    evidence of a server-side draft; my earlier reading was wrong. The app owner
    checked QI's tile and found no draft left by our runs.
  - NC Cancel asks "Are you sure you want to cancel NC?" (Yes/No).
  - **Draft persistence, RFI and NC (app owner, 2026-11-04):** a draft
    survives a logout/login in the same browser, and clearing cookies removes
    it (conventions §3.10). A relogin-persistence check is not automated yet.
    It would have to skip the suite's pre-login session clear.

**Phase 6a (routing to picked users), 2026-11-02, pulse-qa: CONFIRMED for RFI and NC.**
Specs `48_rfi_routing_to_picked_users` (3/3, 2.6 min) and
`49_nc_routing_to_picked_users` (4/4, 3.7 min) both use a **decoy**. A record is
first raised for the not-picked users (batch 251, same roles, same Work location
A-06c), so their "Pending with me" demonstrably lists records. Then the real record
is raised for the picked users (batch 252).
- RFI: decoy `RFI-A-06c-BL01-CIV-23`, real `-CIV-24`. Each not-picked EE/QI listed
  the decoy and not the real RFI; each picked EE/QI listed the real RFI and not the
  decoy. All approved, so both RFIs are closed.
- NC: decoy `NC-A-06c-BL01-CIV-22`, real `-CIV-23`. The same held for CI (responds)
  and EE (approves), and the creating QI closed both.
- **Conclusion:** a record reaches only the users its creator picked, not every user
  of that role mapped on the area. That is the CR5/CR6 rule, and the old model
  behaved differently.
- Helpers: `tests/utils/pending-with-me.js` (full-list read; an absence counts only
  after the decoy shows) and `tests/utils/create-data.js` (create with assignees,
  record-code re-read, cancel + confirm on a failed create).
- Still open from specs 58/59: `RFI-A-06c-BL01-CIV-21`, `NC-…-CIV-20` and
  `NC-…-CIV-21` are pending (not acted on).

**Existing flows adapted (app owner: modify existing specs, not new ones), 2026-11-02, pulse-qa:**
- `helpers.js` `loginAsRole` / `loginFreshRoleSession` log in as the
  `flowUsers` of `pulse-create-data.json` (CICR/EECR/QICR, bulk password) on an
  environment that names them. Other environments keep `.env`.
- `rfi-flow-turns.js`: the CI picks the flow's EE and QI. **Spec 21 (9-TC RFI
  regression) passed 9/9, 12.4 min.**
- **RFI checklist images by version (app owner's rule):** V1 puts 1 image on RFI
  n's question n. Each resubmit puts v images on the next question, and from V3 the
  CI also removes all images from the question two back. The CI checks the whole
  checklist after each round, and EE/QI check it before acting. Helpers are in
  `BasePage` (`checklistImageCounts`, `attachPhotosToQuestion`,
  `removePhotosFromQuestion`; each question is its own collapsible block, and the
  thumbnail's `x` removes without a popup). **Spec 21 with images passed 9/9, 14.1
  min:** V1×9, V2×8, V3×4 (TC-06–09), each "cleared" verified at EE and QI.
- `nc-flow-turns.js`: on qa the NC goes to A-06c, and the QI picks the flow's CI
  and EE.

**Pulse menu on the new model (app owner + spec 31 v2, 2026-11-02):** the **WAM
menu is removed from Pulse for every role**, because WAM moved to DRS. Live menus:
CAD/SAD/PAD have Dashboard, My Tasks, SO Mapping, Users, Reports; PM/EL/QL/CM have
the same without SO Mapping. Admin also has Configuration and a new "Admin RFI UI".
**Add User will also be removed from Pulse** (app owner), so specs asserting it
(04 v2's `navUsers`, the Add User icon checks in `online-role-regression.js`) must
change when that lands.

**Old Pulse specs this makes obsolete** (to remove later, per the app owner; not
deleted yet). Pulse user creation: 12, SM01, SM10, 40 (fleet setup via Add User)
and the Add User inspections. Pulse WAM: 06, 07, 13, 18, 25, 26, 27, 28, SM03,
SM04, SM11, SM12, SM13, SM19–SM22, SM27, OB03, and the WAM page objects
(`WAMPage`, `smoke-wam.js`). Confirm each with the app owner before deleting.

**v2 copies (app owner's rule, 2026-11-02):** an adapted spec is copied to
`<name>_v2.spec.js`, and the original stays on the old model. So far: `04_…_v2`,
`19_…_v2`, `21_…_v2`, `22_…_v2` and `31_…_v2`. Each skips on an environment without the
new-model block in `pulse-create-data.json`.

**v2 runs on pulse-qa, 2026-11-02:**
| v2 spec | Result | Finding |
|---|---|---|
| 01 login | 3/3 | DRS users log in as CI/EE/QI |
| 02 RFI CI screens | 7/7 after fixes | the original's sub-package "Piling (…) + IDT Civil & Structural" is no longer offered on A-06c (v2 uses `rfi.form`). The "Pending with others" tile badge reads 0, so v2 finds the RFI in that list instead. **Duplicates are now blocked by not offering a Work Section that already has an RFI** (it used to be offered and refused at Proceed); the original duplicate test never collided, because it always took a free section |
| 14 NC create | 1/1 | — |
| 19 dashboard filter | 26/28 | Work Location/Area are chips, Work Area is no longer locked, future dates are disabled. **Open: a Work Location filter applied on the RFI tab is still selected on the NC tab, and vice versa.** Either a shared filter or a leak; ask the devs. The 2 tests are kept failing until decided |
| 31 hierarchy menus | 7/7 | no WAM entry in Pulse menus; Users still there |

**App owner's answers, 2026-11-02:**
1. Spec 20's `BL016` / `BL018` are typos for `BL16` / `BL18`.
2. **From / To dates never allow the future**: both are today or earlier.
3. **A used Work Section is hidden when creating a new RFI** (expected). Not for
   NC: an NC can reuse a Work Section (39 v2 put 5 NCs on R01-T01/T02).
4. The new sub-package value for 02 v2 is correct.
5. **Tiles and the RFI/NC lists must be refreshed before reading**, because data is
   no longer kept locally. `MyTasksPage.getTileCount` now reloads first
   (`{ refresh: false }` opts out).
6. **Flow users come from `.env`.** The CR batch's CI/EE/QI are set there, old
   ones commented out, and the app owner switches them. Each role also has
   `<ROLE>_NAME`, because the create form's pickers choose by name. The
   `flowUsers` block in `pulse-create-data.json` is gone; `roleUsers` (Admin +
   hierarchy) stays.
7. 35 v2 may leave its rejected RFI + open NC on the flow ground (A-06c, the
   `linked-nc-flow` FIXTURE).
8. **SO Mapping is removed from Pulse** (DRS project setup covers it): no 05 v2.
9. **One filter is shared by the RFI and NC tabs** (expected): 19 v2 asserts it.
10. **A linked NC raised from an RFI review has no user pickers**: the RFI's CI,
    EE and QI are assigned to it automatically.

**Measured 2026-11-02 (pulse-qa), not guessed:**
- **My Tasks tile counts are a `<number-flow-react>` web component.** The digits
  are in its shadow DOM as a 0-9 wheel per digit; the shown digit is `--current: N`
  on each `[part~="integer-digit"]`. Plain text never contained the number, which is
  why every tile count read 0. `MyTasksPage.getTileCount` now reads `--current`
  (after the refresh). Verified 1 / 26 / 27 against the screen, and 02 v2's
  "Pending with others" went 26 → 27 on a submit. Inspector:
  `tests/specs/inspection/00_inspect_tile_markup.spec.js`.
- **Free Work Sections, A-06c, "Pre Pour Inspection - Pile"** (read from the form's
  own summary, nothing selected): BL05 has 267 total / 247 free. **BL07, BL09,
  BL16, BL17, BL18 and BL19 have 492 total / 0 free**, all used. That is why 20 v2
  (5 of 7 areas) and 29 v2 (BL09) found nothing to pick. Inspector:
  `tests/specs/inspection/00_inspect_free_work_sections_and_tiles.spec.js`.
- 30 v2's sub-package "Piling (MMS, Inverter, LT Cable Hangers) + IDT Civil &
  Structural" (`rfi-dependency-data.js`) is no longer offered, the same as spec 02.
- 35–38 v2 (linked NC) all passed on the new model: 4 + 8 + 7 + 7. That includes
  the linked NC getting the RFI's CI/EE/QI without pickers.
- **Later on 2026-11-02, after the app owner cleared the RFIs on BL06–BL11:**
  29 v2 passed 3/3 on BL09, unchanged. 20 v2 now uses BL08–BL11 and BL05–BL07,
  and passed 7/7 (RFI-…-CIV-85..91).
- **30 v2's sub-package is gone, re-checked live.** On BL09 and BL10, Civil
  offers 4 sub-packages: "Finishing & Miscellaneous", "MMS Installation",
  "Module Installation, Robot Works, IDT Fencing & Gravel Laying" and "Piling
  (MMS, Inverter, LT Cable Hangers)". The activity "IDT Civil & Structural" is
  now listed under "Piling (MMS, Inverter, LT Cable Hangers)". Inspector:
  `tests/specs/inspection/00_inspect_sub_packages_offered.spec.js`.
  **App owner (2026-11-03):** this is the same sub-package, renamed in the
  package renaming. The old name was replaced in `rfi-dependency-data.js`,
  02, 02 v2, 03 (comment) and two inspectors.
- **30 v2 after the rename (2026-11-03):** the Cable Rack chain **passed**:
  the block was proven on BL09, then RFI-A-06c-BL10-CIV-92/93/94 were created.
  The **IDT Civil - HT / LT Platform chain fails**. Its Inspection Checkpoint
  list now offers "Inspection - Up to NGL - Stage 1", "Inspection - Up to NGL -
  stage 2", "Pre Pour Inspection for Column & Slab - Cast-in-Situ", "Post Pour
  Inspection for Column & Slab - Cast-in-Situ", "Canopy Erection with Sheeting
  after grouting" and "Grouting". "Pre Pour Inspection - Pile" and "- Pile Cap"
  are no longer offered there. The new dependency order is not known; asked the
  app owner. **App owner (2026-11-03):** the checkpoints are A2.1.1–A2.1.6
  (DRS Packages Configurator), in one linear chain, each depending on the one
  before. Grouting is also a prerequisite of "HT Panel Installation & Testing"
  in another sub-package. The chain data was rewritten to these 6 checkpoints:
  Micropiling checklists for Stage 1 and 2, and an exact-match `option` for
  "Grouting". Run on BL09/BL10: checkpoints 1–4 were created
  (RFI-A-06c-BL10-CIV-95..98), and every block check held. **Checkpoint 5,
  Canopy Erection, has a mandatory "Upload Documents \*" field** ("At least one
  document is required"), so Submit did nothing. The suite had no
  document-upload step. **App owner:** mostly a PDF.
  `RFIChecklistPage.attachRequiredDocument()` attaches
  `tests/fixtures/sample-document.pdf` when the field is shown. The dependency
  flow calls it before Submit.
  Re-run after BL09/BL10 were cleared (no CI drafts were found;
  `00_discard_ci_rfi_drafts`): checkpoints 1–5 were created
  (RFI-A-06c-BL10-CIV-99..103), including Canopy with the PDF. Grouting was not
  matched: each option's textContent carries a hidden "✓" ("Grouting✓"), so the
  pattern is now `/^\s*Grouting\W*$/i`, checked read-only to match 1 option.
  Also fixed: `RFICreatePage.selectOption`'s retry waited 30 s for a listbox
  that had already closed after a click that did select. Seen twice, on
  Package "Civil" right after a blocked attempt. It now counts as selected when
  the listbox is gone and the field shows the option.
  Third run (BL09/BL10 cleared again): 1–5 created again
  (RFI-A-06c-BL10-CIV-104..108). Grouting was selected, but its checklist is
  **"Grouting Works"**, not the Canopy one. The first inspector read was wrong:
  its substring pick of "Grouting" chose Canopy. The inspector now picks
  exactly, and its re-read confirms every checklist. The data was corrected.
  **Fourth run (BL09/BL10 cleared again, 2026-11-03): PASSED, 17.7 min.**
  Checkpoints 1–6 were created as RFI-A-06c-BL10-CIV-109..114, and the EE and
  QI approved each one. The next checkpoint was proven blocked on BL09 every
  time, including Grouting while Canopy was unapproved. Canopy's PDF was
  attached, and the EE/QI approved it through the normal review (box not
  ticked; the document status left at its pre-filled Ok). The existing approve
  step needed no change. Both 30 v2 chains have now passed (Cable Rack earlier
  the same day). A full 30 v2 re-run needs BL09/BL10 free again.
  Checkpoint-type rules are in `docs/rfi-checkpoint-types-and-review-scenarios.md`.
- **Flow regressions on the new model, with CI/EE/QI from .env (2026-11-03, pulse-qa):**
  - 21 v2: 9/9 in 14.8 min (images V1/V2/V3 asserted).
  - 22 v2: passed in 6.2 min.
  - **RFI pass chain v2 (08–10): all 9 passes passed** (`--no-deps`, one at a time).
    TC-01 finished at v1, TC-02..05 at v2 and TC-06..09 at v3, on
    RFI-A-06c-BL01-CIV-124..132.
  - **NC pass chain v2 (14–17): all 10 passes passed.** TC-01 finished at v1,
    TC-02/03 at v2 and TC-04 at v3.
  - The first try at the RFI chain's EE pass 1 died with "Target page closed"
    when `npm run test:ui` was opened during the run. It was resumed from that
    pass with the tracker intact. Do not open the UI mode while a chain runs.
  - **23 v2 (data integrity): 2/2 passed in 6.0 min.** The field values and
    numbered observations matched at the CI, EE and QI, before and after the
    resubmit (CIV-134; CIV-135 v1 → v2). A new routing check passed at all 8
    points: the list row's Contractor Incharge / Assigned EE / Assigned QI equal
    the .env CI and the picked EE/QI, in the CI's Pending with others and in
    each reviewer's Pending with me (`readRoutedUsers`). The first try read a
    mobile-only workflow strip; desktop has none (§3.13 of the conventions
    doc). It left RFI-A-06c-BL01-CIV-133 pending with the EE; the app owner
    kept it.
  - **Checklist integrity added (app owner, 2026-11-03).**
    - **23 v2:** photos per question at create (Q2:1, Q5:2). The resubmit
      changes only some of the checklist: it clears Q2, keeps Q5, adds Q9:3,
      and rewrites only the answers to Q3, Q7 and Q12. The EE and QI checked
      exact per-question photos and answers. The resubmit form was proven to
      keep V1's answers and photos. **2/2 passed in 5.2 min** (CIV-136,
      CIV-137 v1 → v2).
    - **21 / 08–10 (shared `rfi-flow-turns.js`), answer rule:** each resubmit
      first proves the form holds the previous version's answers. It then
      rewrites only q(k) and q(k)+8 as "Updated in V<v> - TC-0n - Q<i>", and
      the EE/QI check every answer under its own question. **21 v2: 9/9 in
      14.6 min**, with V2 changes on 8 TCs and V3 changes on 4 TCs, earlier
      rounds' changes kept.
    - **Every checklist mismatch is noted down (app owner, 2026-11-03),** for
      both photos and answers. Each check compares per question and, on a
      mismatch, throws a TAGGED error listing every wrong question, expected vs
      got (`assertChecklist` in `rfi-flow-turns.js`). The tags are
      `CHECKLIST_ANSWER_MISMATCH`, `CHECKLIST_IMAGE_MISMATCH` and
      `RESUBMIT_LOST_PREVIOUS_ANSWERS`.
      - **Tracked flows (21, 08–10):** the tracker gets `failureScenario`, and
        `failureDetail` with `{who, version, what, mismatches:[{q, expected,
        actual}]}`. Every check that PASSES is added to the TC's `checks` list.
        21 v2's summary prints the wrong questions and a CHECKLIST CHECKS
        section.
      - **23 v2:** not tracker-based, so the same tagged, per-question message is
        its Playwright failure.
- **Remaining v2 copies, plus the new draft specs (2026-11-03, pulse-qa; all PASSED):**
  - **24 v2, RFI draft levels: 11/11, 11.7 min.**
    - Nine levels in CR5 order: Work Location → Package → Work Area → the
      **EE/QI pickers** (new level L4) → … → the checklist page. The three
      triggers rotate across them.
    - Each resume kept its fields, picks included. The restore checks now
      WAIT, because a resumed form fills a beat late.
    - The drafts were completed as CIV-161..169. The EE/QI saw each routed to
      them, with its marker.
  - **32 v2, NC draft levels:**
    - It is NEW in spirit, because the original is parked on the old Work
      Section floor. The QI drafts at 13 depths, from Work Location only up to
      the full form with the photo.
    - Each draft is resumed with Continue and its fields checked, then the NC
      is completed at V1. Every NC is its own record. **14/14, 8.0 min.**
  - **33 v2, negative authorisation: 7/7.** CAD/PM/EL/QL/CM come from the CR
    batch and CI from .env. Each is redirected from Configuration and Admin RFI
    UI. CAD's menu still lists SO Mapping. **Expected (app owner,
    2026-11-04):** all roles are online, and the entry hands off to DRS
    (conventions §3.9). Not a defect.
  - **34 v2, RFI attachments: 4/4,** on A-06c/BL01. The original's ground is
    S05b/BL11, where the CR users are not mapped.
  - **68 (new), RFI draft delete & discard: 2/2 on desktop and 2/2 on mobile.**
    - The creation draft is deleted with the trash button.
    - On the resubmit, "Discard draft" appears only after the CI drafts an
      edit. Discarding restores V1's answers, and the EE/QI then see V1.
  - **69 (new), NC draft for the EE and QI: 2/2 on desktop and 2/2 on mobile.**
    A Work-Location-only draft is listed, resumed and deleted.
  - **Fixes on the way:**
    - **Mobile cards render collapsed:** the draft helper taps a card open first.
    - **Long mobile lists load more cards on scroll:**
      `RFIListPage.scrollCardsUntil`, mobile branch only. Without it, the EE
      could not find a new RFI that sat at the bottom of 29.
    - **`selectAssignees(null)`** = leave the pickers alone.
  - **Left on qa:** RFI-A-06c-BL01-CIV-159 is pending with the EE, from 68's
    first mobile try. CIV-133 is still pending, as kept.
- **Reassignment and its WAM are PARKED (app owner, 2026-11-03).** Some
  scenarios and business rules change on the new model. The family (11, 41–55)
  is reworked only after every other v2 spec is built and tested, and only
  after going through the changed rules with the app owner first.
  One earlier 30 v2 run failed once on a Package "Civil" click: the
  first click selected it, then the fallback click waited 30 s for a listbox
  that had already closed. It did not happen again on the next run.

**APIs seen (reads):** `GET /api/v1/pulse/{roles,users,assignments,scopes,me}`,
`GET /api/v1/vendors`, `GET /api/v1/PersonnelRoles`, `POST /api/v1/query/{PERSONNELS,ROLES}`.

### 2026-11-04 — WAM scenarios on the new model: specs written, NOT yet run

> **Superseded** by "WAM specs on the vendor-type users" below: the specs now
> use the batch-253 users of spec 73, the agreed ground, and are confirmed.

App owner: "first we will cover wam scenarios with new cr based". Eight specs,
positive path, `tests/specs/` only. **They skip until
`tests/fixtures/drs/wam-scenarios.json` has `confirmedByAppOwner: true`**: the
ground, users and expectations in it are my proposal, not agreed yet.

| Spec | Scenario | Checked in Pulse |
|---|---|---|
| 62 | W1 exclude `excludeArea` (BL03) per WAM user | the area is gone from the user's own form, and the user is gone from that area's picker (with a before-look) |
| 63 | W2 clear the exclusion | both come back |
| 64 | W3 Remove from this place | the location is gone from the user's form and the user from the picker; an NC raised earlier still names the WAM EE (CR6), left open with the .env CI on BL02 |
| 65 | W4 move to `moveTo` | new location offered, old one not. **Skips: `moveTo` is null** |
| 66 | W5 two EEs on one place | both mapped, no eviction; the EE picker offers both + the flow EE (routing = spec 61) |
| 67 | W6 who may grant which roles | **Skips: `hierarchy` is empty** (rules not given) |
| 70 | W7 a new Work Area is auto-included | **Skips: `newWorkArea` is null** (app owner adds the area in DRS) |
| 71 | W8 an Inactive user isn't offered in "Pick a user" | — |

- **Own users:** WAMEE, WAMEE2, WAMQI, WAMCI (+ WAMINACT), created on first
  use through `UserManagementUsersPage` (now takes `status`). Exclusions and
  removals are per user, so the flow users' ground is untouched.
- **How Pulse is read** (`tests/utils/drs-wam.js`): a fresh login, then the
  create form, cancelled and confirmed (no Work Section touched). A user's own
  scope comes from their own form: CI on the RFI form, EE/QI on the NC form.
  Picker offers come from a creator's form: the .env QI on the NC form for
  CI/EE, the .env CI on the RFI form for QI.
- **Not yet measured live:** how a card's exclusion edit and "Remove from this
  place" are staged. `UserAssignmentsPage` gained `userCard`,
  `readCardExclusions`, `setCardExclusions`, `removeFromPlace`, `offeredRoles`
  and `saveChanges`. `addAndSave` now ends by calling `saveChanges` (same
  steps, so spec 57 is unchanged). The first run is also the recon.
- **Open:** does Pulse pick up a DRS change at once, or only on the next login?
  Every probe logs in fresh, so either works.

### 2026-11-04 — Vendor types and users of every kind (specs 72, 73; spec 57 mapping)

App owner: users are named `<kind>user<role>` + 3 letters + batch. The kinds
are AGEL (every role except CI/CM), SC (CI/CM), TPIA (EE/EL/QI/QL) and TA
(QI only; corrected by the app owner on 2026-11-04, see spec 57 below). Vendors are created in Vendors → Add Vendor, separately from Add User.
Round 33 (read-only) found Category is a combobox with *Service Contractor*,
*Third-Party Inspection Agency* and *Testing Agency*. 13 TPIA vendors already
existed.

- **Spec 72:** M S CHOUHAN, SHREEJI and PRATIBHA (SC) were found. It created
  `AUTOMATION THIRD PARTY INSPECTION AGENCY` (995638) and
  `AUTOMATION TESTING AGENCY` (994704), both 200, with the category read back.
  5/5.
- **Spec 73:** batch 253 created 20 users, all Active, in 1.1 min. That is 12
  AGEL, SCuserCIC/CM under M S CHOUHAN, 4 TPIA and 2 TA. Fixture:
  `tests/fixtures/drs/vendor-type-users.json`.
- **Spec 57** (`MAP_ONLY="^(AGEL|SC|TPIA|TA)user"`): 19/20 mapped, each save
  200 and re-verified. **TAuserQLjjj253 (Testing Agency, Quality Lead) is not
  offered in "Pick a user" at A-06c**, on two runs. TAuserQIctl253 from the
  same vendor mapped fine as QI. **Answered by the app owner (2026-11-04): a
  Testing Agency user may hold Quality Inspector only, not Quality Lead.** So
  the app is right and 19/19 of the valid users are mapped. TA QL was removed
  from the fixtures. TAuserQLjjj253 stays in DRS and in
  `last-created-users.json` as an unused record; nothing maps or uses it.

### 2026-11-04 — WAM specs on the vendor-type users (62–67, 70, 71)

Ground agreed with the app owner (`tests/fixtures/drs/wam-scenarios.json`,
`confirmedByAppOwner: true`): place A-06c; Work Area level = Civil **BL05**;
package level = all of **Electrical**; probe area BL06; NC record check BL02;
move target **A16c** (SC users left out: at A16c the SOs are SHREEJI, Civil
4810023236, and PRATIBHA, Electrical 4810026931); who grants = Super Admin only;
no new Work Area yet (spec 70 skips).

- **Users:** the batch-253 users of spec 73. Read in Pulse (`pulseUsers`):
  AGELuserEE/QI, SCuserCIC, TPIAuserEE/QI, TAuserQI. Card-only
  (`drsOnlyUsers`, no known Pulse create form or picker): AGELuserEL/QL,
  SCuserCM, TPIAuserEL/QL. Spec 71 creates its own inactive AGEL EE, named
  `AGELuserEE…` and recorded as `AGELuserEE_INACTIVE`.

**User card, measured live (auth-mgmt-dev):**

- One section per package (a `<p>` with the name plus a combobox). Each
  excluded Work Area is a **chip** with an x. The input's placeholder is
  "Exclude work areas", or "Add more…" once chips exist. There is no
  package-level switch.
- The list's first row is **"Select All (n)"**. On A-06c, n is 85 for every
  package (BL01–40, Culvert1–5, Drain1–20, Road1–20). Pulse offers fewer: 42
  Civil, 40 Electrical.
- The input is a **search** (app owner): typing a keyword filters the list
  ("BL01" → "Select All (1)", BL01), and search + pick can be repeated any
  number of times.
- A contractor's card shows its vendor's SOs under the package ("From
  4810024058 – M S CHOUHAN…"): "a contractor's packages come from their
  vendor's service orders in Pulse".
- Automation gotchas, fixed in `UserAssignmentsPage`:
  - The input sits **inside** the toggle `<button>`, so `getByRole('combobox')`
    never finds it; use `input[data-part="input"]`.
  - While a list is open, the rest of the page is hidden from the
    accessibility tree, so role locators (tab panel, name button) stop
    resolving mid-edit. The card is found by CSS/XPath from the name button.
  - Every package's list (and its Select All) stays in the DOM. The card's
    own list is reached through the input's `aria-controls`; "open" is
    `aria-expanded="true"`.

**Spec 62 (run 6): 2 passed, 1 failed on an environment error.**

- Before: all 6 Pulse users see BL05 and Electrical, and creators' pickers offer
  them at both. TPIA EEs share the "AGEL Execution Engineer" picker with AGEL
  EEs, and AGEL, TPIA and TA QIs share one QI picker.
- Exclude (9.1 min): all 11 users have BL05 and all 85 Electrical areas
  excluded (Select All). Each card was saved and read back after reopening.
- After, own forms: BL05 is gone and the rest of Civil stays (41 areas; 39 for
  SC CI, which also lacks BL24/BL27). **At package level Electrical disappears
  from the Package dropdown**, rather than showing no areas.
- After, creators' pickers: not reached, because pulse-qa returned
  `ERR_HTTP_RESPONSE_CODE_FAILURE` on login (it answered 200 again minutes
  later). The same check ran as spec 63's "before" and passed: no excluded user
  is offered at Civil BL05 or Electrical BL01.

**Planned test cases, not built yet (app owner, 2026-11-04):**

1. **Search and select:** type a keyword in a card's exclusion box, pick the
   area, and repeat for several areas. Check that each becomes a chip, survives
   Save, and is gone in Pulse.
2. **Select All, then remove some:** Select All on a package, clear a few chips
   with their x, then Save. Check that only the remaining areas are excluded and
   that the cleared ones are offered in Pulse.

**Spec 63: 3/3 passed (31.7 min).**

- **Before:** while excluded, no user is on their own form or in a creator's
  picker at Civil BL05 or Electrical BL01. This covers the picker check spec 62
  could not reach.
- **Clear (18.7 min):** BL05 and all 85 Electrical chips were cleared with each
  chip's x, then saved and read back, for all 11 users.
- **After:** both are back on every form and in every picker.

**Spec 64: 5/5 passed (25.5 min, second run).**

- **Before:** all 6 users are offered at BL06.
- **NC raised:** `NC-A-06c-BL02-CIV-61` (EE `AGELuserEEccp253`, CI
  `CICRomdUser252`). An earlier run also left `NC-A-06c-BL02-CIV-60`. Both are
  open, pending with the CI.
- **Removal (9.0 min):** all 11 users were removed (x, then Save) and confirmed
  gone.
- **After the removal:**
  - A-06c was each user's only place, so **Pulse refuses every one of them at
    login**: "You do not have access to this application. Please contact the
    administrator (…) for access." This held for all 11, every role and kind
    (app owner, 2026-11-04: expected).
  - No creator's picker offers them any more.
  - CR6: the NC still names `AGELuserEEccp253` as its EE.
- **Clean-up:** every user is mapped back to A-06c.
- **Fix:** the first run waited 5 minutes for a dashboard that never comes.
  `drs-wam.js` `pulseLogin` now races the app against the no-access page.

**Spec 65: 3/3 passed (22.5 min).**

- The 9 non-SC users were moved A-06c → **A-16c**. The name has a hyphen: the
  fixture first had "A16c" and found no such option.
- Before the move, all 5 users checked in Pulse see only A-06c. After it they
  see only A-16c, with Civil and Electrical.
- Everyone is moved back at the end.

**Spec 66: 3/3 passed (1.5 min).** EE (AGEL + TPIA) and QI (AGEL + TPIA + TA)
are mapped together at A-06c, and none evicts another. At BL06 one EE picker
offers AGEL EE, TPIA EE and the .env EE (`EECRbsqUser252`). One QI picker offers
AGEL, TPIA and TA QI and the .env QI (`QICRchkUser252`).

**Spec 67: 1/1 passed.** Super Admin is offered all 14 Pulse roles in User
Assignments.

**Spec 71: FAILED. This is a real finding (possible defect, for the app
owner).**

- The Inactive `AGELuserEEgeg254` (AGEL, Execution Engineer, created Inactive)
  **is offered in "Pick a user" at A-06c, and the mapping saves.**
- That goes against the rule "an Inactive user is not visible for mapping"
  (app owner, 2026-10-31).
- The spec removed the mapping again, and a re-check confirms the user is not
  placed at A-06c.
- Users list: it shows **Active users only by default**. Its Filter funnel
  opens a popover with All / Active / Inactive checkboxes, Active ticked. So
  `UserManagementUsersPage.findUser(email, { status })` now ticks the wanted
  box first.
- The first spec-71 run created this user but could not find it under the
  default filter, so it was recorded afterwards as `AGELuserEE_INACTIVE` (qa).

### 2026-11-04 — One person, several Pulse roles (spec 74)

App owner's design: one user may hold Admin, CAD, SAD, PAD, PM, EL, QL, EE and
QI (AGEL); an SC user CI + CM; a TPIA user EE, EL, QI and QL. Users are created
fresh on every run (`tests/fixtures/drs/multi-role-users.json`,
`tests/utils/multi-role-flow.js`).

**Records seeded each run:**
- 16 RFIs on A-06c / BL07 and 16 NCs on A-06c / BL02. NCs need their own area,
  because an open NC blocks RFI creation where it sits.
- Stages: 1 approved; 2 pending with CI (one EE-rejected, one QI-rejected);
  2 pending with EE (v1, v2); 3 pending with QI (v1, v2, v3).
- Split across records: pair A has AGEL as EE and TPIA as QI, pair B the
  reverse; CI is always the SC user. Each NC is raised by its pair's QI.

**Pulse UI, measured live:**
- A user with 2+ roles gets a header button **"Switch role"** showing the
  current role. It opens one `menuitem` per role.
- Picking a role sends `POST /api/v1/auth/switch-role` and reloads the app in
  that role. A fresh login lands on Admin.
- A single-role user (e.g. the .env Admin) has no such button.

**Run 5 (batch 260): 9/10 passed in 51.5 min.**
- DRS setup: 6/6.
- "Switch role" lists exactly each person's roles.
- Seeding: 32 records in 8 rounds, 30.2 min.
- **CI / EE / QI:** each person's "Pending with me" holds exactly their records:
  - CI: 4 RFI and 4 NC (both pairs);
  - each EE: 2 RFI and 2 NC;
  - each QI: 3 RFI and 3 NC.

  "Approved" includes the approved ones.
- **Hierarchy (9 roles: AGEL Admin, CAD, SAD, PAD, PM, EL, QL; TPIA EL, QL):**
  - Each role's dashboard totals **equal the .env Admin's filtered to that
    role's scope**. Admin 53,902 / 1,562; CAD (Gujarat) 48,986 / 1,450; SAD
    (Khavda) 35,269 / 1,431; PAD, PM, EL and QL, AGEL and TPIA (A-06c)
    2,328 / 139.
  - Every seeded RFI is on every role's dashboard.
- The 1 failure was in the automation, not the app. The NC Detail Records
  check read the RFI grid, because `DashboardFilterPage.switchToNC` clicks the
  TAT Summary card's toggle. Fixed in `multi-role-flow.js` (the Detail Records
  toggle is the last one, proven by the "NC ID" header). Re-checked on run 5's
  data: PM on BL02 reads 86 NCs, none of the 16 seeded missing.

**Automation traps found, all worked around in `multi-role-flow.js`; shared
page objects unchanged:**
- **nc-nav:** the NC tab locator `button:has-text("NC")` matches "Switch role"
  for a CI, because of "Contractor I-nc-harge".
- **goToMyTasks** does not move a page already under `/my-tasks/...`, so
  rfi-nav and nc-nav then hit the other list's tab. Records are now opened
  from the list URL, proven by its ID header.
- **switchToNC** takes the wrong toggle, as above.
- **Users status:** findUser could read Status before the cell filled.

**Ground used by the five runs:** 64 RFIs on BL07 (one Work Section each) and
64 NCs open on BL02. Batch 257 created no records. Runs 1, 3 and 4 left theirs
part-way through the stages.

## Spec 75 — multi-role dashboard, My Tasks, notifications, downloads (2026-11-05)

`tests/specs/63_drs_pulse_multi_role_dashboard.spec.js` (+ `tests/utils/multi-role-dashboard.js`) reads what spec 74 leaves behind:
the three fresh users (`last-created-users.json`) and the 32 seeded records, which spec 74 now saves to
`tests/fixtures/drs/multi-role-seeded-records.json` (per environment, overwritten each run). It creates and changes nothing.
Run spec 74, then 75 (~18 min). Expected card / row values: `dashboard` block of `multi-role-users.json`.

Per person, per role held (Switch role): dashboard home loads (RFI / NC Distribution, TAT Summary, Detail Records / Summary View;
real totals for hierarchy roles); every My Tasks tile of the RFI and NC tabs opens its list (a single-number tile equals the list's
"Total …: N"); the notification bell opens the Notifications panel; seeded records are visible where they should be (hierarchy
roles see all, CI / EE / QI only their own and nothing else of the seed); the approved RFI / NC downloads from the Actions column.
Then as Project Manager: desktop rows show every column; on a phone-sized screen every approved card shows header + all fields.

Measured live (pulse-qa):
- **Bell**: `button:has(svg.lucide-bell)`, name = unread count; opens a full-height "Notifications" dialog ("Mark all as read", items with title / text / age / open-link icon).
- **Desktop list**: react-data-grid, columns virtualized; **Actions** (eye = view, download icon) is the last column and off-screen until the grid is scrolled right. RFI columns: RFI ID, Version Status, Status, Work Location, Work Area, Contractor Incharge, Assigned EE, Assigned QI, Package, Vendor Name, Activity, Sub Activity, Created AT, Updated AT, Last Reviewed By.
- **Downloads**: RFI → `Approved_Inspection_Checklist.pdf` (~39 KB), NC → `Non_Conformance_Report.pdf` (~33 KB); both real PDFs.
- **Mobile list = cards, each a collapsible**: header (code, version badge, status, Work Location / Work Area / Package / Contractor Name) always shown; Activity, Sub-Activity, Created at / Last updated on (+ "n hours ago"), C.I. › E.E. › Q.I. chips and the buttons ("Download PDF" for RFI, "Download" for NC, "View") appear after tapping the card.
- **Traps**: tile counts and "Total …: N" paint as 0 first (read until three identical reads); a virtualized grid can unmount a row if scrolled before its rows paint (start from the top).
- **Contractor Manager rule (app owner, 2026-11-05)**: a CM sees every record of their own vendor in their mapped work regions and packages, whatever the SO. Asserted: the SC user as CM sees all seeded records and can download the approved ones.

Run it with `--workers=3`: one window per person (AGEL 9 roles, TPIA 4, SC 2 + the desktop-row and mobile-card tests as the SC user's Contractor Incharge), in parallel. The Notifications panel is closed with Escape, falling back to its X (Escape alone failed with three windows open). Notification click-through is left to a separate spec (app owner).

Result 2026-11-05 on batch-264 data (fixture held only the 4 approved records): 17/17 passed in 17.5 min sequentially, 11.1 min with 3 workers. The pending-stage visibility
checks run in full once spec 74 has been re-run and has saved all 32 records.
Not covered here: notification content / click-through (own spec later).

## 2026-11-23 — User Assignments screen rework: round 34, UserAssignmentsPage rewritten

The "WAM screen rework pending" block (from 2026-11-05) is resolved: the app owner gave the new
screen's behaviour directly (with screenshots), confirming the client-requested changes are live on
drs-dev. `tests/drs/inspection/00_drs_explore_round34_user_assignments_new_screen.spec.js` (read-only,
every non-GET aborted) mapped the exact DOM before `UserAssignmentsPage.js`, `tests/utils/drs-wam.js`
and specs 57/63/66/67/70/71/74 were rewritten against it.

**The screen is per-USER now**, not Role | Place | Users columns:
`/pulse/user-assignments` - stat cards (Total/Active/Inactive/With a role/No role), a Name/Email
search, and a table **Name | Email | Type | Roles | Places | Status**. Clicking a row opens a modal
for that one user:
- **ROLES HELD**: "No Pulse role yet", or one `<p>` per role held followed by one button per place
  ("Gujarat › Khavda › A-06c"). Clicking a place button loads it back into "Assign a role" to edit its
  exclusions or remove it.
- **ASSIGN A ROLE**: a Role combobox **filtered by the target user's own type/vendor category** -
  measured live: AGEL offers Cluster Admin, Execution Engineer, Execution Lead, Management User, Plot
  Admin, Project Manager, Quality Inspector, Quality Lead, Site Admin, Site Head (10 - confirms "every
  role except CI/CM", app owner); a Service Contractor vendor offers only Contractor Incharge /
  Contractor Manager; a Third-Party Inspection Agency vendor offers EE/EL/QI/QL; a Testing Agency
  vendor offers Quality Inspector only. Picking a role reveals the place cascade the role needs
  (measured: Cluster Admin = Cluster; Site Admin = + Site; Management User = + Work location + Work
  area; the rest (Plot Admin/PM/CI/CM/EE/EL/QI/QL) = + Work location, with per-package "Exclude work
  areas" once Work location is picked). The place card's own heading is the BARE leaf value ("A-06c"),
  not the full path - only the ROLES HELD buttons show the full " › "-joined path. A role can stage
  several places before Save ("Pick another place to add it below", confirmed live) - not used by this
  suite, see below.

**Two Save buttons (app owner, 2026-11-23, with screenshots):** the modal's own Save commits that one
user's change immediately; a page-level Save beside the table batches several users' popups that were
closed by clicking OUTSIDE them (not their own Save or Cancel) instead. `UserAssignmentsPage` and every
caller use ONLY the modal's own Save, one user at a time - confirmed live (`PUT
/api/v1/pulse/users/{id}/roles/{id}/assignments`, 200) against EECRbsqUser252 on 2026-11-23.

**Finding: Admin and Super Admin are never offered**, for an AGEL target, under ANY login tried
(including the User Management Admin account) - confirmed on 3 different AGEL users, one of which
already held Cluster Admin. **App owner (2026-11-23): "keep it as bug failing"** - `ADMCR`,
`AGELuserADM`, `AGELuserSUPADM` (spec 56/57) and AGELuserMULTI's "Admin" role (spec 74) stay in their
plans; the grant is expected to fail every run, soft-failed so it doesn't block the other roles in the
same test/user. Not a scope reduction - a documented, permanent red to flag to the devs. (Context from
the app owner: Super Admin differs from Admin by also being able to perform user-management actions,
on top of the Pulse Admin features.)

**Finding: the WAM data behind this screen was reset by the redeploy.** Every batch mapped before the
rework (251, 252, 253, 262) came back "No Pulse role yet" / "No role" / 0 places, verified both via the
modal and the table row. A legacy, unrelated user (`testwam2`, from the app owner's own screenshot)
still showed its 3 roles correctly, ruling out a reading bug. **App owner: expected, given the new
deployment - go ahead and re-map.** Spec 57 re-ran its full plan (30 prefixes, 38 places) from zero on
2026-11-23; see the run result where this doc's dated entries continue.

**The engineering choice for the known multi-role bug** (app owner, reported earlier: granting a SECOND
role in one modal session, left with an incomplete place, can still be Saved and the API then fails):
`UserAssignmentsPage` never stages two roles/places in one session - every grant is its own
open → pick role → fill one place → Save → close round trip. This avoids the bug by construction
instead of working around it, and was a deliberate choice (app owner: "just document it, no new spec" -
not worth a dedicated reproduction, since the root cause is already reported).

Rewritten: `tests/drs/pages/UserAssignmentsPage.js` (full rewrite, new per-user API:
`openUser`/`readRolesHeld`/`pickRole`/`fillPlaceChain`/`addPlace`/`save`/`openHeldPlace`/
`removeFromPlace`/`readExclusions`/`setExclusions`/`offeredRoles`), `tests/utils/drs-wam.js`
(`ensureMapped`/`ensureNotMapped`/`ensureExclusion` rewritten against the new API, signatures kept the
same so specs 62/64/65 needed no changes; added `readExclusions`/`isMapped` exports), spec 57 (full
rewrite), specs 63/66/70 (one direct `ua.*` call each, swapped for a drs-wam.js helper), spec 67
(reworked: role availability is now read against TWO targets, an AGEL user and a Service Contractor
vendor user, since CI/CM only ever appear for a vendor target regardless of the granting login), spec
71 (reworked: no more global "Pick a user" search - the Inactive user's own row is opened directly), spec
74's grant loop (soft-failed per role, so the known Admin gap doesn't stop AGELuserMULTI's other 8
roles from being granted and checked).
`tests/fixtures/drs/pulse-user-assignments.json`'s format is UNCHANGED (still cluster/site/workLocation/
exclude/only per place) - only the automation layer changed, not the data.

**TPIA/TA vendor role-grant bug, ruled out as "stale vendor" (2026-11-23):** the app owner's
alternative theory was that the old TPIA/TA vendor was deleted and recreated, leaving the existing
TPIAuser*/TAuserQI records pointing at a dead vendor reference. Checked: `AUTOMATION THIRD PARTY
INSPECTION AGENCY` (995638) and `AUTOMATION TESTING AGENCY` (994704) are both still present in DRS's
Vendors list, unchanged. Created brand-new users today under both (batch 266:
`TPIAuserEEcrx266@adani.com`, `TAuserQIdcs266@adani.com`) and repeated the role grant: **identical
400, identical vendor UUIDs** as the two-week-old users. So the gap is on the **vendor record itself**
(Pulse's own vendor-sync table has no entry for either category), not a stale per-user reference - a
fresh create does not route around it. Bug report: `docs/bug-report-tpia-ta-vendor-role-assignment.md`.
`wam-scenarios.json` narrowed to AGEL + Service Contractor only (app owner: option 1); spec 57's plan
still carries TPIAuser*/TAuserQI as a documented failing case.

**Spec 62 live-run status, and a SECOND new bug found (2026-11-23/24): PAUSED pending a fix.**
Spec 62's own WAM logic (the rewrite) passed cleanly every time - `ensureMapped`/`ensureExclusion`
correctly granted and excluded for all 6 users, 3 runs in a row. The failure is entirely downstream, in
pre-existing Pulse login/dashboard code this rework didn't touch: reading the WAM effect in Pulse
(`ownScope`, via `pulseLogin`) logs in as several different users in sequence, and by the third login in
the same run (`SCuserCICduj262`, Contractor Incharge) the dashboard's reload-driven background calls
(`GET /api/v1/ncs/report?...`) come back `429 Too Many Requests`, and the dashboard then fails to render
any content within 5 minutes - reproduced 3/3 times, identically. An isolated single login to the same
account tolerated a few 429s and still rendered, so the working theory is rate-limiting that accumulates
across several logins in quick succession, not a fixed per-account block. **The app owner reproduced
this manually too and confirmed it's a real bug** (`docs/bug-report-pulse-dashboard-429-after-reload.md`).
**Decision (app owner, 2026-11-24): wait for this to be fixed before continuing the WAM-scenario specs'
live verification (62-67, 70, 71) or the planned RFI/NC flow work** - both involve logging into Pulse as
several users back to back and would hit the same wall. The code for 62-67/70/71 stays as rewritten and
ready; only the live run is paused.

### 2026-12-01 — Backend white-box check (Pulse source) on two open items

A cloned copy of the Pulse app repo (`Pulse-DRS/`, read-only reference, gitignored, never a test
target) was read to settle two open points from black-box exploration alone.

**The "1-2 min DRS->Pulse WAM sync delay" does not match the code.** WAM/user writes from DRS are a
synchronous push, not a lagging sync: `backend/src/personnel-region-assignments/` exposes `PUT
/api/v1/users/:userId/roles/:roleId/assignments` (`assignment-replace.service.ts`), which replaces the
place/exclusion rows for one (user, role) in one DB transaction and invalidates that user's auth cache
(`backend/src/auth/user-cache.service.ts`) in the same request - no queue, no cron, on Pulse's side. The
only real cron delay in the codebase is `drs-integration/drs-integration.service.ts`'s `@Cron(... EVERY_5_MINUTES)`
pull-sync, and its entity list (`drs-integration/drs-endpoint.config.ts`) is catalog/mapping data only
(Design Elements, Projects, Service Orders, Packages, Vendors, etc) - `PERSONNELS` and the WAM tables are
explicitly NOT in it. So a ~1-2 min wait observed for a pure WAM/person change is very likely something
on the DRS side (its own queuing before it calls Pulse's API), not a Pulse-side delay - worth
re-confirming with the app owner which kind of change they meant before [[feedback_drs_pulse_wam_sync_delay]]
is relied on for WAM-only waits. A new Work Location/Work Area/vendor-mapping change in DRS, by contrast,
genuinely can take up to ~5 minutes to reach Pulse via that cron.

**CR6 ("assignees stored on the record, don't move on remap") has one exception our suite doesn't cover:
reassigning the RFI itself cascades to its still-open linked NC(s).** `backend/src/rfi/services/rfi-linked-nc-cascade.service.ts`
walks every non-"completed" NC reachable via `RFICHECKLISTRESPONSE.LINKED_NC_ID` from any version of the
RFI and reassigns them to match whenever the RFI's own CI/EE/QI are reassigned; a *completed* linked NC is
left alone. This is separate from the inheritance-at-creation rule already proven in specs 35-38 v2 (the
linked NC gets the RFI's CI/EE/QI with no eligibility check, because "a refusal here would roll back the
whole review" - `ncs/services/nc-assignees.service.ts::fromRfi`). Net effect: "stored on the record" is
true until an explicit RFI reassignment happens, at which point its open linked NC(s) move with it. Not
yet a test: create RFI -> reject -> linked NC raised -> reassign RFI's EE -> verify the open linked NC's
EE changed too, and that an already-completed linked NC does not.

Not acted on yet (parked with reassignment, per [[project_non_admin_wam_on_hold]]): both items are
documentation for now, to be picked up when WAM-scenario and reassignment work resumes post-429-fix.
