# DRS user creation and WAM (specs 56 and 57)

Since the client CR set of 2026-10-27, Pulse users are no longer created or
mapped in Pulse. Both steps happen in **DRS Common User Management**, a separate
app on its own host (`auth-mgmt-<env>`). Two feature specs automate them:

| Spec | What it does |
|---|---|
| `tests/specs/44_drs_user_creation.spec.js` | Creates one user per Pulse role (11 roles), Status **Active** |
| `tests/specs/45_drs_user_assignments.spec.js` | Maps those users to their role at a place (WAM) |

Both are positive-path only. They are DRS setup for Pulse testing, so no negative
cases are included (see `CLAUDE.md`, golden rule). Live on `drs-dev`, paired with
`pulse-qa`.

---

## 1. Running them

Run 56 first, then 57. One run at a time.

```bash
npx cross-env DRS_ENV=dev PULSE_ENV=qa playwright test tests/specs/44_drs_user_creation.spec.js --workers=1
npx cross-env DRS_ENV=dev PULSE_ENV=qa playwright test tests/specs/45_drs_user_assignments.spec.js --workers=1
```

- **Spec 56** takes about 35 s for all 11 users. Every run creates a **new batch** of
  users. They cannot be deleted.
- **Spec 57** takes about 6 min when mapping a fresh batch, and less on a re-run. It
  only adds what is missing: a user who is already at a place is skipped.
- To finish a batch that stopped halfway, keep its number:
  `USER_BATCH=252` (plus `-g "<role>"` to pick the missing roles).
- Credentials come from `.env`: `DRS_SUPER_ADMIN_EMAIL` and `DRS_SUPER_ADMIN_PASSWORD`.
  They also work on the User Management login page.
- Both specs refuse to run when `PULSE_ENV` is not paired with `DRS_ENV`
  (`tests/config/drs-environments.js`: `dev` → `qa`, `dev`, `test`).

---

## 2. Spec 56: user creation

**Screen:** DRS → profile icon → **User Management** opens in a new tab and has its
own login. Then App Settings → **Users** → **Add User**.

**Form:** `User Type*` (AGEL | Vendor), `Vendor*` (Vendor only), `Name*`,
`Email*`, `Phone*`, `Sap Id`, `Manager Email`, `Status*` (Active | Inactive).
The spec fills everything except Sap Id and Manager Email, and always sets
Status to **Active**, because an Inactive user is not offered for mapping.

**There is no role field.** The role is granted by spec 57. Spec 56 records the role
each user is *for*.

**Users created:**

| Prefix | Role | Type |
|---|---|---|
| `EECR` | Execution Engineer | AGEL |
| `QICR` | Quality Inspector | AGEL |
| `ELCR` | Execution Lead | AGEL |
| `QLCR` | Quality Lead | AGEL |
| `PMCR` | Project Manager | AGEL |
| `PADCR` | Plot Admin | AGEL |
| `SADCR` | Site Admin | AGEL |
| `CADCR` | Cluster Admin | AGEL |
| `ADMCR` | Admin | AGEL |
| `CICR` | Contractor Incharge | Vendor |
| `CMCR` | Contractor Manager | Vendor |

- **Name format:** `<prefix><3 random letters>User<batch>`, for example
  `EECRbsqUser252`. Email is `<name>@adani.com`. Phone is a random 10-digit number.
- **Vendor users** are created under the `vendor` set in
  `tests/fixtures/drs/pulse-user-assignments.json` (see §4). It **must** be the vendor
  mapped at the places the users will go to.
- **Proof of create:** the spec waits for `POST <auth-mgmt>/api/v1/Personnels`
  (200), then finds the user in the Users list as Active. A closed dialog is not
  proof: the form silently ignores a Save with a required field empty.
- **Recorded in** `tests/fixtures/last-created-users.json`, under the Pulse env
  (`qa`), keyed by prefix: name, email, phone, role, userType, vendor, batch.
  The `CR` prefixes never collide with spec 12's, the smoke suite's or the
  integration suite's users.

---

## 3. Spec 57: WAM (role at a place)

**Screen:** User Management → **Pulse** tab → **User Assignments**
(`/pulse/user-assignments`). **Reworked 2026-11-23** (round 34 inspection):
this is now a per-**user** list (stat cards, a Name/Email search box, a table
Name | Email | Type | Roles | Places | Status), not the old Role | Place |
Users columns. Clicking a user's row opens a modal for THAT user:

- **ROLES HELD**: "No Pulse role yet", or one block per role already held,
  each with a button per place ("Gujarat › Khavda › A-06c").
- **ASSIGN A ROLE**: a Role combobox, filtered by the target's own type/vendor
  category (see §5 below). Picking a role reveals the place cascade; once the
  deepest level is filled, a place card appears with an **Added** badge, the
  per-package **Exclude work areas** fields (package roles only) and
  **Remove from this place**.

There are **two Save buttons**: the modal's own (commits that one role/place
right away) and a page-level one beside the table (batches several users'
*unsaved* popups if you close them by clicking outside instead of using their
own Save). Spec 57 always uses the **modal's own Save**, one user at a time -
never the page-level batch Save.

**Place levels depend on the role** (unchanged):

| Role | Place |
|---|---|
| Admin, Super Admin | none ("Full access") - **see §5: neither is offered at all, kept as a failing case** |
| Cluster Admin | Cluster |
| Site Admin, Site Head | Cluster → Site |
| Plot Admin, Project Manager | Cluster → Site → Work location |
| CI, CM, EE, EL, QI, QL | Cluster → Site → Work location, plus **Exclude work areas** per package |
| Management User | Cluster → Site → Work location → Work area |

**Mapping one user, one place:**
1. Search the user by email, click their row to open the modal.
2. Read **ROLES HELD**; if the role is already held at this exact place, skip.
3. Otherwise pick the **Role**, fill the place chain it shows, set any
   exclusions, and click the modal's **Save**:
   `PUT /api/v1/pulse/users/{id}/roles/{id}/assignments` (200).
4. Close the modal, reopen the user, confirm the role+place is now in
   **ROLES HELD**.

If the role isn't offered in the dropdown (`pickRole` throws), the place is
reported as **NOT MAPPED** with the reason, and the remaining places and users
still run. **This page object never stages a second role/place in one modal
session** - the app owner's reported bug (an incomplete second role left with
a missing level can still be Saved, and the API then fails) only happens when
two are staged together, which the suite's own one-at-a-time flow avoids by
construction rather than by working around the bug.

**Recorded** back into `last-created-users.json`: `roleGranted: true` and the
places that actually saved.

---

## 4. The mapping file: `tests/fixtures/drs/pulse-user-assignments.json`

Who goes where is **data, not code**. To map users to a new cluster, site or work
location, edit this file and re-run spec 57.

```json
{
  "dev": {
    "vendor": "M S CHOUHAN INFRAVENTURES PVT LTD",
    "users": {
      "EECR":  { "places": [ { "cluster": "Gujarat", "site": "Khavda", "workLocation": "A-06c" } ] },
      "SADCR": { "places": [ { "cluster": "Gujarat", "site": "Khavda" } ] },
      "CADCR": { "places": [ { "cluster": "Gujarat" } ] },
      "ADMCR": { "places": [ {} ] }
    }
  }
}
```

- The file is keyed by `DRS_ENV`. Under it, `vendor` sets who Vendor users work for,
  and `users` is keyed by the prefix spec 56 recorded.
- Fill **only the levels the role offers** (see the table in §3). Names must match the
  dropdowns exactly.
- Optional per user: `role` (overrides the recorded role) and `email` (maps a
  different, existing user).
- Current plan on `dev`: EE/QI/EL/QL/PM/Plot Admin/CI/CM on **S05b** and **A-06c**;
  Site Admin on Gujarat › Khavda; Cluster Admin on Gujarat; Admin with full access.

### Work Area scope is exclusion-only

For CI/CM/EE/EL/QI/QL, **nothing excluded means every Work Area of every package**
on the Work location (Civil, Electrical; Mechanical applies to WTG only, not solar).
To narrow a user, use one of these per place:

| Key | Meaning | Example |
|---|---|---|
| `exclude` | leave these areas out; the rest stay covered | `"exclude": { "Civil": ["BL01", "BL02"] }` |
| `only` | cover **only** these: every other area of that package, and every area of a package not named, is excluded | `"only": { "Civil": ["WA01"] }` (Civil WA01 and nothing else) |

`only` reads the live dropdown, so you don't need to list the place's areas.
These options have not been run live yet; batch 251 and 252 used no exclusions.

### What a re-run does and doesn't do

- It **adds** the user at any new place in the file.
- It **does not remove** a place you deleted from the file. Remove it by hand in
  User Assignments.
- It **does not change exclusions** at a place the user already holds. They are
  only applied when the user is first added there.
- **Vendor users only show in Pick a user where their vendor is mapped.** If a new
  place has a different vendor, change `vendor`, re-create CI/CM with spec 56, then
  run spec 57. Edit User has no Vendor field, so a user's vendor can't be changed.

---

## 5. Known issues

| Issue | Status |
|---|---|
| **Admin and Super Admin are not offered in the Role dropdown**, for any AGEL target, even under the User Management Admin login (round 34, 2026-11-23). The old screen could grant both. | **Kept as a documented failing case** (app owner, 2026-11-23: "keep it as bug failing"). `ADMCR`, `AGELuserADM`, `AGELuserSUPADM` stay in the plan on purpose; specs 57 and 74 report these two as not-mapped every run until the app changes |
| **The WAM data behind this screen was reset by the redeploy that changed it** (2026-11-23): every batch mapped before the rework (251/252/253/262) came back showing "No Pulse role yet" / "No role" / 0 places. A legacy user unrelated to this suite (`testwam2`) still showed its roles, so this was a real data loss on drs-dev, not a reading bug. | **Expected, per the app owner** - re-mapped from zero by the 2026-11-23 spec 57 run. If it recurs, re-run spec 57 |
| **Two Save buttons**: the per-user modal's own Save (commits immediately) and a page-level Save beside the table (batches several users' popups closed without their own Save). | By design (app owner, 2026-11-23). This suite only ever uses the modal's own Save, one user at a time |
| **S05b refuses the package roles**: *"a Execution Engineer place needs a package; Cannot place on S05b: no package has work there, and Pulse needs one for this role"*. EE/QI/EL/QL are refused, and CI/CM are not offered. PM and Plot Admin map fine. | **App bug** (app owner). S05b stays in the plan on purpose, so spec 57 reports 6 failures until it is fixed |
| Add User: an empty required field (Name/Email/Phone/Vendor) gives **no message**; Save just does nothing. Only Status shows "Status is required". | Validation-message gap, reported. Not tested (no negatives on DRS) |
| The Users list and Edit User show no User Type, Vendor or Role | A user's type, vendor and role can't be read back from these screens |
| The vendor's name differs between apps: `M S CHOUHAN INFRAVENTURES PVT LTD` (DRS) vs `M S CHOUHAN INFRAVENTURES` (Pulse) | Use the DRS name in the mapping file |

---

## 6. Troubleshooting

| Message | Cause, and what to do |
|---|---|
| `no user recorded - run spec 56 first` | No user under that prefix for this Pulse env. Run 56, or give `email` + `role` in the plan |
| `<email> is not listed in User Assignments` | The user doesn't exist, or is filtered out of the table (e.g. Inactive) |
| `"<role>" is not offered in the Role dropdown (offers: …)` | For CI/CM: the target isn't a Vendor of the right category. For Admin/Super Admin: the known gap (§5) - this login can't grant it at all |
| `Not saved - the page says: …` | The page refused the place. The reason is quoted (e.g. the S05b bug) |
| `<Package> has no Work Area X here` | An `only` entry names an area that place doesn't have |
| PULSE_ENV not paired | Use `PULSE_ENV=qa` with `DRS_ENV=dev` |

---

## 7. Files

| File | Role |
|---|---|
| `tests/specs/44_drs_user_creation.spec.js` | Spec: create users |
| `tests/specs/45_drs_user_assignments.spec.js` | Spec: map users |
| `tests/drs/pages/UserManagementUsersPage.js` | Page object: Users tab, Add User |
| `tests/drs/pages/UserAssignmentsPage.js` | Page object: Pulse → User Assignments |
| `tests/drs/pages/UserManagementVendorPage.js` | Shared User Management login (and Vendors) |
| `tests/fixtures/drs/pulse-user-assignments.json` | Who goes where, plus the vendor |
| `tests/fixtures/last-created-users.json` | Created users (per Pulse env), plus their mapped places |
| `tests/drs/inspection/00_drs_explore_round30/31/32_*.spec.js` | Read-only exploration behind all of this |
| `docs/cr-drs-user-management-and-assignment-model.md` | The CR plan and the dated findings log |

**Next, per the golden rule:** after Pulse is verified with these users, specs 56
and 57 move into the smoke chain, then into e2e.
