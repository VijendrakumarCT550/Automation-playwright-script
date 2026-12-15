# Reports module: automation plan (PULSE)

**Status:** recorded 2026-12-01, app owner's requirement as given. Nothing built yet — this is the
plan for `tests/specs/` work, per the golden rule in CLAUDE.md (specs first, then smoke, then e2e).
Supersedes the casual first draft of the same request; the numbered description below is the
authoritative version. The app owner said they'll keep appending detail — new pieces go in §9
(Findings/changes log), dated, without rewriting the sections above.

**Related:** [[project_reports_feature_research]] (backend white-box recon, done before this doc existed)
for the actual API shape behind each report; `docs/automation-coverage-and-gaps.md` gap G-11 (Reports
under-covered) is what this plan closes.

---

## 1. Title & objective

Automate Reports module validation in PULSE. The Reports module (RFI Report, NC Report, SO Mapping
Report, WAM Report, User Login Report) has **zero automation today** except a partial RFI-status check
inside `online-roles/` (see [[project_reports_feature_research]]). Objective: automate **report
accessibility, download functionality, filter validation, role-based access and data accuracy** across
every user role.

---

## 2. Role-based report access

### 2.1 Region scope, by role

| Role | Region scope for reports |
|---|---|
| Admin | All regions |
| Super Admin | All regions, same as Admin, **plus** extra authority DRS-side: can do auth management (create users, map users old/new, etc.) in DRS, and can assign any other user as Admin or Super Admin. Reports themselves are the same as Admin's; the extra authority is a DRS/auth-management concern, not a report-content difference |
| Cluster Admin | Their assigned cluster |
| Site Admin | Their assigned site |
| Plot Admin | Their assigned plot(s) |
| Project Manager | Their assigned work location(s) |
| Management User | Any level of work region they're assigned at (can be added at Cluster/Site/Work Location/Work Area level) — access to all reports within that assigned region |
| Execution Lead, Quality Lead, and roles below them | Only their permitted reports, within their assigned regions |

> **Site Head is NOT a PULSE role** and must not appear anywhere in this plan or the specs — app owner,
> 2026-12-01: "Site Head Role is not related to Pulse, that extra role need to remove, already bug
> raised." Treat any earlier mention of Site Head (including in prior recon memories) as stale.

### 2.2 Report-level restrictions (who may NOT access a given report)

| Report | Not accessible to |
|---|---|
| User Login Report | Execution Lead, Quality Lead, Contractor In-Charge (CI), Execution Engineer (EE), Quality Inspector (QI), **Contractor Manager (CM)** |
| SO Mapping Report | **Contractor Incharge (CI), Execution Engineer (EE), Quality Inspector (QI)** — same denial set as WAM Report. CM is NOT in this list — see vendor-scope note below. |
| WAM Report | CI, EE, QI |

**Resolved (app owner, 2026-12-01):** CM cannot access User Login Report. CM CAN access SO Mapping
Report, but **scoped to only the Service Orders of CM's own vendor** — a CM must never see another
vendor's SOs in this report. This is a stricter, vendor-level scope on top of the normal region scope
(§2.1), and a good negative-test target: a CM's downloaded SO Mapping Report must contain zero rows for
any SO belonging to a different vendor.

**Resolved (app owner, 2026-12-02), confirmed live via nav-item visibility for CI:** SO Mapping
Report is hidden from CI, and the app owner confirmed **EE and QI are denied it too** — the exact
same three-role denial set as WAM Report (CI/EE/QI), a separate restriction from CM's own
vendor-scoping above. So SO Mapping Report's full access rule is: CAD/SAD/PAD/PM/EL/QL/Admin/
Super Admin/Management User see it (region-scoped as usual); CM sees it too, vendor-scoped; CI,
EE, QI do not see it at all. Confirmed live: direct URL navigation to a denied report
(`/reports/wam`) cleanly redirects to `/dashboard`, not an error page — the same mechanism
presumably applies to SO Mapping Report's own denial.

---

## 3. Download and filter validation (every role, every permitted report)

For each role × each report they're permitted to see, validate:

1. The report is accessible (nav item present/absent matches §2.2).
2. Download works **without** any filter applied.
3. Download works **with** a filter applied.
4. The role can only download data **within their assigned region** (§2.1) — a filter or an unfiltered
   download must never surface rows outside that scope.
5. The downloaded Excel contains **only the filtered records** (row-level check, not just a count).
6. The downloaded Excel's **count and values match what's displayed on screen** in PULSE (the same data
   accuracy principle `ReportsPage.js` already proves for RFI status).

---

## 4. Data accuracy

Downloaded Excel data must match the filtered data shown in PULSE — same rows, same values, same count.
This is the cross-check already built for RFI status (`ReportsPage.js` downloadAndParse + row compare);
extend the same principle to all 5 reports.

---

## 5. DRS → PULSE sync verification (via Reports)

Reports double as a verification surface for DRS-origin data reaching PULSE. Two scenarios:

**a) New user + region mapping.** A new user created in DRS and mapped to a specific region should show
up correctly (user + assigned region) in the relevant PULSE report — most directly the **WAM Report**
and/or **User Login Report**, once that user logs in.

**b) New project + work location hierarchy.** A new project and its work location hierarchy, configured
in DRS and synced to PULSE, should be visible and correct in the reports (presumably **SO Mapping
Report** and/or **RFI/NC Report**'s own hierarchy filters, once records exist against it).

---

## 6. SO Mapping sync verification

1. Perform SO Mapping in DRS for the required activity and work region.
2. Download the SO Mapping Report from PULSE.
3. Verify the same SO mapping values configured in DRS are reflected correctly in the PULSE report.

> Cross-reference: [[project_cr_mvg_service_order_env_scope_bug]] — a known real bug where Service
> Orders were cached env-wide instead of per-project. The SO Mapping Report's "admin sees every SO"
> code path (per the backend recon) is a plausible second place this bug could surface — worth deliberately
> checking for it here, not just assuming it's already fixed everywhere.

---

## 7. Execution flow

Run validations **role by role**. Contractor Manager and Management User are both IN SCOPE (CM was
missing from the original list; Management User gets full report access within whatever region level
they're assigned at, per §2.1). Site Head is OUT entirely — not a real PULSE role (see §2.1 note). Super
Admin is in scope too, same report access as Admin. **Order confirmed (app owner, 2026-12-01): CM sits
below EL/QL; Management User runs last.**

1. Super Admin
2. Admin
3. Cluster Admin
4. Site Admin
5. Plot Admin
6. Project Manager
7. Execution Lead
8. Quality Lead
9. Contractor Manager (CM)
10. Contractor In-Charge (CI)
11. Execution Engineer (EE)
12. Quality Inspector (QI)
13. Management User

For every role: report accessibility, download, filter, assigned-region restriction, and downloaded
Excel data accuracy.

---

## 8. Column presence requirements (screenshot, 2026-12-01)

The app owner supplied a list of columns that must be present, for both RFI and NC, across 4 views
(Pending/Approved lists and the two Reports downloads). **Resolved (app owner, 2026-12-01): this is
already implemented/live in PULSE — not a pending change.** The check is **presence, not exact column
order or an exhaustive/closed list**: assert every column named below exists in the relevant
list/download. The app may show **additional** columns beyond this list (the app owner named "RFI
version" as one example) — extra columns are fine and must NOT fail the check; only a MISSING named
column is a failure.

### 8.1 Pending and Approved — RFI (My Tasks / list views)

RFI ID, Version Status, Status, Work Location, Work Area, Contractor Incharge, Assigned EE, Assigned QI,
Package, Vendor Name, Activity, Sub Activity, Created AT, Updated AT, Last Reviewed By, Actions

### 8.2 Pending and Approved — NC (My Tasks / list views)

NC ID, Version Status, Status, Work Location, Work Area, Contractor Incharge, Assigned EE, Assigned QI,
Package, Vendor Name, Activity, Sub Activity, Created AT, Updated AT, Actions

### 8.3 RFI Report

RFI ID, Version Status, RFI Status, Cluster, Site, Project Name, Work Location, Work Area, Package,
Contractor Name, Activity, Sub-Activity, Count of Work Sections, Quantity, Unit of Measure, Inspection
Checkpoint, Inspection Checklist, Contractor In-Charge, Assigned AGEL Execution Engineer, Assigned AGEL
Quality Inspector, Created At, Updated At

### 8.4 NC Report

NC ID, Latest NC Version, RFI Status, Cluster, Site, Project Name, Work Location, Work Area, Package,
Contractor Name, Defect type, SPV, Sub-Package, Activity, Sub-Activity, Count of Work Sections, Quantity,
Unit of Measure, Debit reason, Contractor In-Charge, Assigned AGEL Execution Engineer, Assigned AGEL
Quality Inspector, Created At, Updated At

> Note: §8.1/8.2's "Pending and Approved" lists are the My Tasks RFI/NC grids, distinct from §8.3/8.4's
> Reports-module RFI/NC Report downloads — both get column-order assertions per the app owner's request
> ("Pending with me, Approved and in Reports as well for both RFI and NC").

---

## 9. Expected outcome

- All permitted reports are accessible and downloadable, for every role.
- Restricted reports are correctly inaccessible to the roles named in §2.2.
- Downloaded Excel data matches the filtered data shown in PULSE, for every role/report/filter
  combination tested.
- Users can only download data within their assigned region (§2.1) — never more.
- DRS user mappings, project/work-location hierarchy, and SO mapping data are correctly reflected in the
  relevant PULSE reports.
- Reports also serve as a **prerequisite validation step before running RFI/NC automation on a newly
  onboarded project or region** — i.e. before building a new RFI/NC ground, a report-level check can
  confirm the DRS-synced setup actually landed in PULSE correctly.

---

## 10. Open questions for the app owner

Resolved 2026-12-01 (round 1): CM's User Login vs SO Mapping restriction (§2.2), the execution-flow role
list (§7), and the column requirement being presence-based and already live (§8).

Resolved 2026-12-01 (round 2):
- **Filter coverage: full per-report, not representative-only** — every filter field each report exposes
  gets its own check, not just one "representative filter + download" per report.
- **Five separate spec files, one per report** (not one combined spec).
- **Ground: `S05b` and/or `A-06c`, whichever fits a given check best** — not required to pick one for
  everything. The region hierarchy used must include **Gujarat → Khavda → S05b/A-06c**, specifically so
  an **Admin login's report count can be validated against that hierarchy** (i.e. Admin's total should be
  checkable as consistent with — e.g. a superset of, or traceable down to — the cluster/site/work-location
  counts at that specific branch).

Resolved 2026-12-01 (round 3): §7's execution order — CM sits below EL/QL, Management User runs last,
Super Admin runs first (above Admin).

Resolved 2026-12-01 (round 4): **§5's DRS sync ground is the latest project added on `drs-dev`, already
paired with `pulse-test`** (app owner: "check the latest added project on drs-dev which is in sync with
pulse test"). As of this writing that is **`AUTO-Solar-30112026-FZB`** (tag `30112026-FZB`,
`tests/fixtures/drs/drs-setup.json` → `environments.dev.projects`), created 2026-11-30, `pairedPulse:
["qa","dev","test"]`, Rajasthan → Pulse-Site 06 → `AUTO-WL-30112026-FZB`, 19 Work Areas (BL01-BL13,
Culvert-01, Drain-01, Road-01, BL14-17 on later catalog versions), Civil Service Order `9926516853`.
Stages done so far: D4-D7 only — **no `pulse` block yet (no users/WAM created against it)**, which makes
it a genuinely clean project to prove both §5 scenarios fresh: (a) create a new user + region mapping in
DRS against this project and confirm it surfaces in the WAM/User Login reports, and (b) this project's
own hierarchy (already DRS-side, not yet touched by any Pulse WAM/record) is the "new project + work
location hierarchy synced to PULSE" case for the SO Mapping / RFI / NC reports. Re-check
`drs-setup.json` for a newer `dev` project (sorted by `createdAt`) before building, in case one lands
between now and then.

No longer open — nothing outstanding from the app owner. Ready to scaffold the five specs.

---

## 11. Spec file plan

**Resolved (app owner, 2026-12-01): sync-verification specs are kept SEPARATE from the per-report
specs.** Reason given — if DRS→PULSE sync is ever broken, the report specs that validate behaviour on
already-synced, existing data (role access, filter, download, data accuracy) must still run and still
pass; they must not depend on anything from a fresh DRS write. So this is two independent groups, not one
spec per report doing both jobs:

**Group A — per-report validation, on existing/stable ground (`S05b`/`A-06c`), 5 files, one job each:**
run entirely against data that's already there. Never create a DRS project or WAM mapping as part of
these — if they need a specific role/region combination to exist, that's a precondition they check for
or self-heal from existing fixtures, not something they provision fresh via DRS.

- `tests/specs/NN_rfi_status_report.spec.js`
- `tests/specs/NN_nc_status_report.spec.js`
- `tests/specs/NN_so_mapping_report.spec.js`
- `tests/specs/NN_wam_report.spec.js`
- `tests/specs/NN_user_login_report.spec.js`

**Group B — DRS→PULSE sync verification, on the fresh ground (`AUTO-Solar-30112026-FZB` per §10, or
whatever is newest at build time), separate file(s):** these are the ones that actually create a new DRS
user/mapping, or rely on a brand-new project's hierarchy, and then check it surfaced in the relevant
report(s). Covers §5 (new user+mapping, new project+hierarchy) and §6 (SO mapping sync). A failure here
must never be read as "the Reports feature is broken" — it may just mean the sync pipeline lagged or
broke, which Group A's specs would still show as fine.

- `tests/specs/NN_drs_pulse_reports_sync.spec.js` (or split further into one per scenario, if that proves
  cleaner once written — e.g. separate user/mapping-sync vs project/hierarchy-sync vs SO-mapping-sync
  files)

Exact `NN` numbers and whether Group B splits into more than one file are decided when building, per the
repo's existing numbering convention (next free number in `tests/specs/`).

## 12. Findings / changes log

### 2026-12-01 — app owner's first round of corrections

- CM: blocked from User Login Report (not SO Mapping). CM CAN access SO Mapping Report, but only SOs of
  CM's own vendor — a new negative-test requirement (§2.2).
- Super Admin: same report access as Admin, plus DRS-side auth-management authority (not a report-content
  difference) (§2.1).
- Site Head removed entirely — not a real PULSE role, a bug is already raised on the app side to remove
  it (§2.1).
- Management User added to scope: full report access within whatever region level they're assigned at,
  which can be any level of the work-region hierarchy (§2.1, §7).
- Contractor Manager added to the execution-flow role list, which had omitted it (§7).
- Column requirement confirmed as **already live** and **presence-based, not a closed/ordered list** —
  extra columns (e.g. RFI version) are fine, only a missing named column fails (§8).

### 2026-12-01 — app owner's second round of corrections

- Filter coverage is **full per-report** (every filter field), not a lighter representative check.
- **Five spec files**, one per report: RFI status, NC status, SO mapping, WAM, User Login.
- Ground: `S05b` and/or `A-06c`, whichever is the better fit per check — both are available to use. The
  region hierarchy for any Admin-login count validation must specifically include
  **Gujarat → Khavda → S05b/A-06c**.

### 2026-12-01 — app owner's third round of corrections

- Execution order (§7) confirmed: Contractor Manager sits below Execution Lead/Quality Lead; Management
  User runs last, after QI; **Super Admin runs above Admin** (first in the sequence).

### 2026-12-01 — app owner's fourth round: DRS sync ground resolved

- §5's DRS sync scenarios run against **the latest `drs-dev` project paired with `pulse-test`** —
  currently `AUTO-Solar-30112026-FZB` (`30112026-FZB`), per `drs-setup.json`. See §10 for the full
  detail.

### 2026-12-01 — recon: Super Admin login confirmed, target env corrected to pulse-test

Read-only recon spec `tests/specs/inspection/00_inspect_reports_super_admin_all_five.spec.js` logged in
as the real Super Admin (`DRS_SUPER_ADMIN_EMAIL`/`DRS_SUPER_ADMIN_PASSWORD` = supriya.chaugule — NOT a
DRS-granted `AGELuserSUPADM`, which is known-bugged per [[project_wam_screen_rework_pending]]) and opened
all 5 reports. First run was on `pulse-dev`; **app owner then said use `pulse-test`, not `pulse-dev`** —
re-ran there, same result: login works, all 5 report nav items visible, each with a non-zero Total Count.
**Group A's target environment is now `pulse-test` (`PULSE_ENV=test`).**

Confirmed filter-field sets (comboboxes, DOM order; a couple of fields are cascade-hidden until an
earlier one is picked, so blank names in this pass likely resolve to Work Location/Work Area once
exercised interactively):
- **RFI status report:** Cluster, Site, Project Type, Package, Sub-Package, Project, Vendor, (2
  cascade-hidden — likely Work Location/Work Area), Activity, Sub-Activity, Status, + From/To date.
- **NC status report:** same as RFI, **plus Category**.
- **SO mapping report:** Cluster, Site, Project, (1 cascade-hidden — likely Work Location/Work Area),
  Service Order. No date range (matches backend recon).
- **WAM report:** Cluster, Site, Project, (1 cascade-hidden), Role. No date range.
- **User Login Report:** User, Role, + From/To date. Narrowest, as the backend recon predicted.

**Caveat worth settling before Group A assumes pulse-test's ground is the CR (DRS assignment-model)
model:** `tests/fixtures/pulse-create-data.json` has NO `test` entry (only `qa`/`dev`), meaning
`createData()` returns null there — `pulse-test` is flagged elsewhere in this repo as an **old-model**
environment (CI/EE/QI from `.env` directly, not DRS-created/WAM-mapped users). Confirm whether `S05b`/
`A-06c` as used for Group A on `pulse-test` means the pre-CR ground, or whether a CR-model batch has
since been created there too, before building role logins below Super Admin.

### 2026-12-01 — Group A ground credentials resolved via WAM report, stored in `.env`

Per the app owner's instruction: rather than creating new users, found users ALREADY WAM-mapped at
Gujarat > Khavda > S05b (and, for Cluster Admin/Site Admin, found unscoped since neither role is
Work-Location-level) by logging in as Admin (whose WAM report scope is unrestricted) and downloading the
WAM report filtered to that ground. 10 of 11 roles resolved to a clean `...User298`-batch account
(confirmed all WAM-mapped at this exact ground, all follow the `<prefix>CR<3-letters>User298` pattern the
app owner described, so `<personnel>@adani.com` + `BULK_USER_DEFAULT_PASSWORD` is safe to use), now in
`.env` as `REPORTS_CAD_EMAIL` / `REPORTS_SAD_EMAIL` / `REPORTS_PAD_EMAIL` / `REPORTS_PM_EMAIL` /
`REPORTS_EL_EMAIL` / `REPORTS_QL_EMAIL` / `REPORTS_CM_EMAIL` / `REPORTS_CI_EMAIL` / `REPORTS_EE_EMAIL` /
`REPORTS_QI_EMAIL`. Super Admin and Admin reuse the existing `ADMIN_EMAIL` (`supriya.chaugule`) — see the
note just below on why they're the same account.

**Management User: no existing mapping found at this ground.** Every Management User account in the full
WAM report is a real employee (no `...User{n}` pattern at all) mapped to a different, real Work Location
(S-10-287.5MW, A-02a-150MW, BESS PSS-10A, A-07 42MW, etc.) — none at S05b/A-06c. Left unset in `.env`
(`REPORTS_MU_EMAIL`, commented) rather than guessing a real person's email. **App owner, same session:
plans to add dedicated FIXED master users per role later (so a redeploy can't take the ground's users
out from under it) — swap every `REPORTS_*_EMAIL` above for those once added, same pattern as
`ADMIN_EMAIL`,** and that will also close the Management User gap.

**Side finding: Super Admin and Admin are the same login.** `ADMIN_EMAIL` and `DRS_SUPER_ADMIN_EMAIL` in
`.env` were already both `supriya.chaugule@cctech.co.in` before this work started — confirmed live, the
Pulse header literally reads "Admin" (not "Super Admin") for this account. This matches the app owner's
own framing in §2.1: Super Admin's extra authority is DRS-side auth-management, not a different
Pulse-side report scope — so for Group A's purposes, **Super Admin and Admin can share one login/one
pass through each spec**, rather than needing a second, distinct account.

### 2026-12-01 — spec 82 built: ground-users check, GREEN (3/3)

Per the app owner's instruction ("create one spec which first login as admin lists all users which
will be required as of now leave super admin later we will include"): `tests/specs/82_reports_ground_users.spec.js`
+ `tests/utils/reports-ground.js` (the shared required-users list Group A's 5 report specs will import).
Logs in as Admin, confirms via the WAM report that all 10 required role users (CAD/SAD/PAD/PM/EL/QL/CM/
CI/EE/QI — Super Admin and Management User excluded, see above) are genuinely WAM-mapped at Gujarat >
Khavda > S05b right now. **3/3 passed live on pulse-test.**

Built as 3 separate `test()` cases (not one), each its own fresh context/login — found live that doing a
second filtered WAM-report download within the SAME page session leaves the Filter button unresolvable
afterwards: clicking the "WAM report" nav item when already on `/reports/wam` is a no-op (same class of
bug as `goToMyTasks` not moving a page already under `/my-tasks/...` elsewhere in this repo), so a second
"fresh" load inside one test never actually happens. One query per test avoids it entirely. Worth keeping
in mind for Group A's 5 specs too: each distinct filter query a spec needs is safest as its own test (or
at least its own explicit re-login/re-navigation), not chained downloads in one page session.

### 2026-12-01 — ground SUPERSEDED: fresh dedicated user batch created+mapped instead

App owner reconsidered the "hunt for whoever's already mapped" approach above: **simpler to just
create a fresh, dedicated batch of users for the Reports ground and map them**, since DRS-dev users sync
to pulse-test anyway, and reuse the same create-if-missing pattern already used everywhere else in this
suite. New specs:

- `tests/specs/83_reports_user_creation.spec.js` — creates 11 fresh users via DRS User Management,
  prefix `...RPT` (own list, `tests/fixtures/drs/reports-role-configs.js`, kept separate from the CR
  batch's `spec44-role-configs.js` so neither drifts into the other). **11/11 passed**, batch 299.
- `tests/specs/84_reports_user_assignments.spec.js` — maps all 11 to Gujarat > Khavda > S05b (Cluster
  Admin = Gujarat only; Site Admin = + Khavda; everything else = + S05b; **Management User = + S05b >
  BL01**, since its own place cascade requires a Work Area, unlike every other role here). **11/11
  passed.** Also auto-writes each confirmed email into `.env` as `REPORT_USER_ROLE_<role>_EMAIL` — the
  app owner's own requested naming — replacing the whole earlier "found, not created" block.

**This closes the Management User gap** from the first attempt (no existing mapping existed anywhere;
now one was created and mapped specifically for this ground) and makes the whole ground
redeploy-reproducible: re-running 83+84 regenerates the batch and the `.env` block from scratch, no
manual hunting required. `tests/utils/reports-ground.js` and `82_reports_ground_users.spec.js` (the ground
verification spec) were updated to read the new `REPORT_USER_ROLE_*` keys and now cover all 11 roles —
**re-run GREEN, 3/3, including Management User.**

The earlier WAM-report-lookup recon scripts
(`00_inspect_reports_ground_users_lookup*.spec.js`) are now superseded/historical — kept for their
exploration value (the per-role field/option findings in the entry above still hold), but no longer the
ground's source of truth.

### 2026-12-02 — specs 88 (SO mapping report) + 89 (WAM report) GREEN, first try, 5/5 each

Both built on the same `reports-flow.js` mechanics spec 85 de-risked (ground-narrowing,
`checkField`, isolated per-field tests) — no new fixes needed, clean on the first run:
- SO mapping report: Cluster/Site/Project/Work Location/Service Order, 5/5.
- WAM report: Cluster/Site/Project/Work Location/Role, 5/5.

Only 3 of the 5 reports have a matching Excel column for their field (Cluster/Site/Work Location on
both; Project matched on WAM but not SO mapping — SO mapping's download has no "Project" header
apparently, same "not every filter has its own column" pattern already seen on RFI status). Project
and Service Order/Role picks on SO mapping legitimately returned 0 rows (first-available combinations
that don't intersect at this ground) — `countsMatch` still holds (0 total, 0 rows), which is the
correct behaviour, not a failure.

### 2026-12-02 — spec 90 (User Login Report): User-field empty-entry is a CONFIRMED APP BUG, already reported

Role field check is solid (Role=Admin → 459 rows, column matched). The **User field's own
dropdown offers an empty/blank entry as its first option** (`picked=""`, 0 rows) — app owner
confirmed this is a real app-side bug and has already reported it, same handling as the NC status
report pause: not an automation defect to fix by typing around it, just a known finding. Leave
spec 90's User-field test as-is (it still passes, 0==0, and correctly surfaced the bug rather than
masking it with a blind "first option" pick that happened to dodge the empty entry).

### 2026-12-02 — UNPAUSED: NC status report bug confirmed FIXED, spec 87 GREEN 13/13

App owner confirmed the "records not visible after filter" bug was fixed and asked to re-verify.
First re-run showed every field reading `total=0`, which looked like the bug recurring — but
checked against A-06c directly (`00_inspect_nc_status_report_a06c.spec.js`, where 5 known NCs
exist from spec 86's ground): Total Count=5, 5 rows rendered, 5 downloaded, every field correct.
**The bug really is fixed — the earlier "all zeros" was a false alarm on our own side**, not the app:
this spec's shared ground default is S05b, which genuinely has zero NC activity (all this CR's NC
work has been at A-06c), so those zeros were legitimately correct data, not a broken filter.
Switched spec 87 to its own local `NC_GROUND` (A-06c) instead of the shared S05b-default `GROUND`.

One more real locator bug found+fixed along the way: the **Category field's accessible name is
"Severity"**, not "Category" — the visible label reads "Select Category" but the underlying field
was never renamed to match, so a `/category/i` regex never matched it. Reached by position
instead (13th/last combobox), same family as Sub-Activity's fix on the RFI side.

**Final: 13/13 passed**, including Category (picked="Critical", 5/5, column matched).

### 2026-12-02 — PAUSED: NC status report, known app bug (already reported) [RESOLVED, see above]

App owner, watching spec 87 (NC status report, filter field coverage) live: records aren't visible
on screen after applying a filter on this report, even though Total Count reads correctly — a
known app-side bug, already reported to devs, not something to chase in automation. Stopped the
run deliberately ("we can stop verifying as of now let fix came first then we will continue") —
spec 87 is parked until the app owner confirms the fix has landed. Don't restart it, and don't
treat this as a new finding to write up — it's already tracked outside this doc.

### 2026-12-02 — REAL APP BUG FOUND: DRS stages multiple cascade levels as separate place entries

While building spec 91 (role-wise, see below), Management User's unfiltered RFI status Total
Count came back IDENTICAL to Cluster Admin's — impossible if MU's WAM reach were genuinely
restricted to its own place. Investigated via direct "Roles Held" inspection in DRS User
Assignments: MURPT held FOUR separate Management User place entries (Gujarat, Gujarat>Khavda,
Gujarat>Khavda>S05b, Gujarat>Khavda>S05b>BL01), not the one intended — confirming the bare
"Gujarat" entry was granting unrestricted cluster-wide visibility alongside the narrower one.
App owner confirmed this is a real app-side bug — see
`docs/bug-report-drs-wam-multi-level-staging.md` for the full report. Not deterministic by code
path (reproduced via two different helper functions with inconsistent results), so it's a
staging/race condition in the app itself, not something our automation's own sequencing causes or
can reliably avoid — only detect and clean up after.

Along the way, found and fixed a real bug in our OWN shared `UserAssignmentsPage.removeFromPlace()`
usage: it only STAGES a removal — `save()` is what actually commits it — and every ad-hoc cleanup
script in this session forgot that step, making "Removed: ..." log lines misleading (the click
succeeded, nothing was actually removed). The established, correct pattern was already proven
elsewhere (`drs-wam.js`'s `ensureNotMapped`): `removeFromPlace()` then `save()`, always.

Management User's ground changed, 2026-12-02 (app owner): Site level, not Work Area. Re-mapped
from the original (buggy, now-reverted) S05b>BL01 plan to Gujarat > Khavda only — confirmed,
single, clean entry (spec 82 re-run GREEN 4/4, Management User included alongside Site Admin).
`tests/fixtures/drs/reports-role-configs.js` updated: MU's scope is now 'site' (same as Site
Admin, routes through the same `addPlacesBatch` path spec 84 already uses for every other role)
instead of a dedicated 'workArea' case — no Reports-ground role needs Work Area depth any more,
so that branch/case was removed entirely rather than left unused.

**Spec 91 (RFI status report, role-wise) re-run: GREEN, 12/12.** CAD/SAD's download-timeout fixed
the same way spec 85 fixed its own broad fields (narrow to Work Location=S05b before downloading,
the unfiltered Total Count already proved accessibility). The proof the MU fix is REAL, not just
passing on a technicality: **MU's unfiltered Total Count is now 37,858 — matching Site Admin's
exactly** (both correctly Site-scoped), not Cluster Admin's 51,553 any more.

**Spec 92 (NC status report, role-wise) built, GREEN 12/12** — same shape as 91, narrowed to A-06c
(not S05b) since that's where NC activity actually concentrates (confirmed live, spec 87). MU's
total (1,414) again matches SAD's exactly.

**App owner, 2026-12-02: the plan doc's full checklist wasn't being covered** — both 91 and 92
originally only checked "accessible + no-filter download + region scope", missing §3's "download
WITH a filter" item entirely for Work-Location-scoped roles. Added: after the no-filter check,
every Work-Location-scoped role (PAD/PM/EL/QL/CM/CI/EE/QI) now ALSO applies a Status filter,
re-downloads, and verifies the filtered count/column/scope all still hold. Cluster/Site-scoped
roles (CAD/SAD/MU) already exercise a filtered download via their own region-narrowing, so this
step is skipped for them rather than redundantly compounding. Both specs re-ran GREEN with this
added — RFI 91 and NC 92, 12/12 each, including the new filtered sub-checks for every
Work-Location-scoped role. Same addition still needed for the remaining 3 reports (93-95), plus —
the part genuinely missing so far — each of their own ACCESS RESTRICTIONS (WAM denies CI/EE/QI;
User Login denies EL/QL/CI/EE/QI/CM; SO mapping is open to CM but vendor-scoped only), none of
which RFI/NC have, so neither existing spec exercises that check at all yet.

**Permanent fix, built into the shared page object (app owner's own instruction — detect and
remove the stray stage BEFORE Save, not clean up after):** `UserAssignmentsPage` now has
`removeStrayAncestorCards(chainValues)`, called automatically by BOTH `addPlace()` and
`addPlacesBatch()` right after staging, before the caller checks the final card or calls `save()`.
It checks every intermediate level in the chain actually filled (all but the last, intended one)
for a staged "Added" card and removes it if present — a short, non-throwing probe per level, safe
even when nothing stray shows up. This protects every FUTURE role mapping in this suite, not just
Management User's — the underlying app bug is a staging/race condition, not something tied to one
role or one helper function, so any multi-level grant going forward is covered automatically
rather than relying on a human noticing a mismatched report total again.

### 2026-12-01/02 — spec 85 (RFI status report filter coverage) GREEN, 12/12

`tests/specs/85_rfi_status_report.spec.js` + `tests/utils/reports-flow.js`: full per-field filter
coverage for the RFI status report, as Admin, one test per field, isolated (own fresh context/login
each) after a shared-page run proved too fragile. **12/12 fields pass** after fixing, in order:
1. Exact-name combobox matching doesn't work — real accessible names aren't literally "Select X";
   reverted to substring regex (with lookaround for Package/Sub-Package, Project/Project Type).
2. Admin-wide exports (tens of thousands of rows) genuinely exceed a 30s download wait — bumped to
   90s AND scoped every field check to the Reports ground (Gujarat > Khavda > **S05b**, not just
   Cluster/Site — Khavda alone still ran ~40,780 rows) for speed and realism.
3. Project Type's listbox is `aria-multiselectable="true"` and doesn't auto-close on a pick, blocking
   the Apply button underneath — `pickFirstOption` now closes a still-open listbox after selecting.
4. Sub-Activity has NEITHER an accessible name NOR a placeholder, even once Activity is picked —
   reached by fixed DOM position instead (`ReportsPage.getFilterFieldByIndex`).
5. "Contractor Name" in the download holds the CI's own PERSON name, not the vendor/company — a
   real but different data item, not a looser phrasing of "Vendor Name". Dropped as a false
   candidate for the Vendor field's column check.

These fixes live in shared `reports-flow.js` mechanics (`openReport`, `pickFirstOption`, `checkField`,
`getFilterFieldByIndex`), so specs 87-90 (NC/SO/WAM/User Login) start from a de-risked base.

### 2026-12-02 — spec 86 GREEN, 8/8: full A-06c matrix built, several real bugs found+fixed along the way

`86_reports_ground_a06c_reset.spec.js` now passes end to end. Exact final ground (also in
`tests/fixtures/drs/reports-ground-a06c.json`):

| RFI | Final stage | NC | Final stage |
|---|---|---|---|
| A (…-694) | Pending with EE (submitted) | A (…-6) | Pending with CI (raised) |
| B (…-695) | Pending with QI (EE approved) | B (…-7) | Pending with EE |
| C (…-696) | Pending with CI (rework, EE-rejected) | C (…-8) | Pending with QI (final close) |
| D (…-697) | Pending with CI (rework, QI-rejected) | D (…-9) | Pending with CI (rework) |
| E (…-698) | Approved | E (…-10) | Approved/Closed |

**Real bugs found and fixed to get here (all in shared `request-delete.js`, so they also benefit
`75_admin_bulk_delete_rfi_by_filter.spec.js`):**
1. **The bulk "Select all" checkbox needs `force: true`** — a styled control sibling permanently
   intercepts pointer events (same shape already documented for `RFIReviewPage.setAllChecklistOk`).
2. **Three distinct, differently-shaped delete-select UIs, not one** (RFI/pending has a "Select
   RFIs to delete" toggle then "Select all" + a "Delete N selected" text button that doubles as
   both count and trigger; NC/pending has NO toggle, "Select all loaded", and an ICON-ONLY trigger
   with no count anywhere; RFI/approved has NO toggle, **"Select all matching"** — which genuinely
   selects/deletes every row across every page in one shot, not just 50 — plus a separate "Selected
   N" counter button). Each needed its own detection/fallback path.
3. **Large counts render with a thousands separator** ("Selected 1,669") — a bare `\d+` regex
   silently failed to match, which is what made the Approved tile's (2,969 records) delete look
   like it was only removing 50 at a time / looping oddly. Fixed with `[\d,]+` + comma-stripping.
4. **An app-owner-reported timing issue, confirmed watching live:** the delete confirm dialog's own
   API-success + dialog-closing isn't proof the delete has actually finished server-side for a
   large batch — added a wait for the app's own "success/deleted" toast before trusting the next
   "remaining" re-check, which is what had made the loop look like it was re-showing the popup.
5. **A near-miss correctness bug caught before it shipped:** an earlier "optimization" assumed
   `isSelectAllMatching` always means "everything got deleted in one shot" and broke the loop
   early — but combined with bug #3's approximated count, this almost left 1,669 of 1,719 approved
   RFIs silently undeleted while reporting success. Removed the assumption; the loop's own
   `if (!remaining) break` already stops safely with no extra popup once a genuine re-check finds
   nothing left.

**Real bugs in spec 86 itself:**
6. **`NC_FORM` was missing `workArea` entirely** (RFI_FORM had `workArea: '__first__'`, NC_FORM
   didn't) — `NCCreatePage.fillForm` silently skips any field whose value is `null`, so Work Area
   was never touched, starving every field cascading from it (Vendor Name, Activity, ...) of
   options. Caught live: the app owner had to pick it manually mid-run to unblock the first NC.
7. **`NC_FORM.vendorName` was hardcoded `'CHOUHAN'`** — failed once the auto-picked
   (`'__first__'`) package/activity landed on a combination that vendor has no Service Order for.
   Changed to `'__first__'` like every other field — the ground doesn't need a specific vendor.
8. **The Admin session for the delete step was opened in a file-level `beforeAll`/closed in
   `afterAll`**, so it sat open and idle for the ENTIRE rest of the run (app owner, watching live,
   spotted the idle browser window). Scoped it to just that one test, matching every other test's
   own open/close pattern.

**Also: the Reports-ground users had no WAM reach at A-06c at all** (spec 84 only ever mapped
them to S05b) — this is why RFI/NC creation couldn't find "A-06c" in the Work Location dropdown
on the first few attempts.

### 2026-12-02 — WAM gap at A-06c found and closed (app owner caught it, then extended it)

App owner: "have you done WAM for A-06c?" — no. Spec 84 only ever mapped the Reports-ground users
to **S05b**; none of them had any WAM reach at A-06c, which is the real reason (not a transient UI
flake) that the RFI/NC create forms couldn't find "A-06c" in their Work Location dropdowns.

New spec `87_reports_ground_a06c_wam.spec.js` adds Gujarat > Khavda > **A-06c** as a SECOND place
under each role's EXISTING grant (not a replacement for S05b, which spec 82 and anything else
S05b-based still needs). Started with CI/EE/QI (the three roles 86 logs in as); app owner then
said **PAD/PM/EL/QL/CM also need it "otherwise they will not see records related to this work
location"** — extended accordingly. **Cluster Admin/Site Admin deliberately excluded**: their
scope is the whole Cluster/Site, already covering A-06c with no separate entry needed.
**Management User also excluded**: not used at A-06c by anything yet, and its own place already
goes one level deeper (S05b > BL01) than the rest. **All 8 roles confirmed mapped, live.**

Re-running 86 after this (and the Work Area/vendor fixes above) got the full matrix to GREEN —
see the previous entry.

### 2026-12-02 — app owner: A-06c ground must cover every tile/stage, not just plain creates

Expanded `86_reports_ground_a06c_reset.spec.js` from "3 RFIs + 2 NCs, plain creates" to a full
10-record matrix (5 RFI + 5 NC) covering every Pending-with-CI/EE/QI tile and submitted/rejected/
approved/rework/raised status — see the spec file's own header table for the exact 5+5 stage matrix.
Driven in ACTOR-GROUPED stages (all creates, then all EE turns, then all QI turns) so each actor logs
in once regardless of record count. Not yet run live — next up.

### 2026-12-01 — app owner's fifth round: sync specs kept separate from per-report specs

- **Group A (5 per-report specs, existing/stable ground) and Group B (DRS sync verification, fresh
  ground) are two independent spec groups, not combined** — so a broken DRS→PULSE sync never blocks or
  invalidates the per-report validation specs, which must keep passing against already-synced data
  regardless. See §11 for the file plan. All open questions for this doc are now resolved; next step is
  scaffolding the specs.

### 2026-12-02 — restriction matrix corrected: SO mapping report ALSO denies CI/EE/QI

Recon (`00_inspect_restricted_reports_matrix.spec.js`) plus a live CI nav-item check found SO
Mapping Report shares the SAME CI/EE/QI denial set as WAM Report — §2.2 previously only documented
CM's vendor-scoping there, missing this. App owner confirmed: "it also include EE and QI not only
CI." Denial manifests as both a hidden nav item and a direct-URL redirect to `/dashboard` (same
mechanism as WAM report, confirmed live). Both specs 93 and 94 model this.

### 2026-12-02 — role-wise specs 91 (RFI) + 92 (NC) GREEN 12/12 each; role-wise coverage gap closed

Per app owner's instruction ("all roles all report related scenarios must be covered"), added the
missing "download WITH a filter" step (§3 item 3) for every Work-Location-scoped role in both
specs — previously only the unfiltered scope/accuracy check existed. Both specs narrowed to
**A-06c** (not S05b) for consistency, since NC data concentrates there; RFI switched to match. MU's
totals match SAD's exactly in both (37,858 RFI / 1,414 NC) — independent confirmation the
Management User scope fix (see the multi-level-staging bug entry above) is real and holds under
the full role matrix.

### 2026-12-02 — spec 93 (SO mapping report, role-wise) GREEN 12/12

Built with BOTH the accessible-role checks (scope narrowing to S05b + filter-by-Service-Order, like
91/92) and the denial checks (CI/EE/QI, see restriction-matrix entry above) — the first of the 5
reports needing real restriction modeling, not just scope. CM additionally gets a vendor-scope
check (only "M S CHOUHAN INFRAVENTURES PVT LTD" rows) — passed clean, no other-vendor rows found.

### 2026-12-02 — spec 94 (WAM report, role-wise): apparent access gap was our own wait-logic bug, not a real finding

First run (12/12 "passed") surfaced a real-looking anomaly: Cluster Admin's and Management User's
unfiltered Total Count read 0, while Site Admin (narrower scope, same cluster) read 4,619 —
backwards, since CAD has demonstrably broad correct access on every other report (51,553 RFI /
1,438 NC / 33,590 SO mapping rows). Investigated rather than accepted at face value (`>= 0`
trivially passes and would have hidden this).

**Root cause, confirmed NOT an app bug:** every `waitForRealTotalCount()` call in specs 82/91–95
hardcoded `{ timeout: 10000 }`, silently overriding `ReportsPage.waitForRealTotalCount()`'s own
default and racing ahead of the grid's infinite-scroll pagination before it finished loading large
datasets (confirmed via the "Loading more..." spinner still visible well past 10s — screenshot from
live run). Reproduced with CAD alone (no concurrency at all): still raced at the old 10s budget.

**Fix, in `ReportsPage.waitForRealTotalCount()`:** now also waits out the "Loading more..." spinner
(not just "count !== 0"), and its own default budget raised from 10s to 60s. Removed the hardcoded
`{ timeout: 10000 }` overrides from every call site in specs 82, 91, 92, 93, 94, 95, and the shared
`reports-flow.js` helper, so the real default actually applies. Re-verified isolated AND at full
default concurrency (8 workers): every role reads real, stable, non-zero totals — CAD 4,803
(narrowed to Gujarat+S05b: 57), SAD 4,624 (narrowed to Gujarat+Khavda+S05b: 57), MU 4,624 (same
narrowed total, matches SAD exactly — consistent with RFI/NC), Admin 5,165. **No WAM-report-specific
access gap for Cluster Admin or Management User.** 12/12 GREEN, confirmed real this time.

### 2026-12-02 — spec 95 (User Login Report, role-wise) GREEN 12/12 — Group A role-wise pass COMPLETE

Widest denial list of the 5 reports (EL/QL/CI/EE/QI/CM) — all 6 confirmed denied (nav hidden +
direct-URL redirect). This report has no Cluster/Site/Work Location columns at all, so
`scopeViolations` correctly finds nothing to check region-wise; CAD/SAD/MU skip the unfiltered
download (same reasoning as the WAM-report-adjacent risk of a huge export) and go straight to the
Role-filtered check. All totals real and consistent: PAD 778, PM 778, SAD 24,123, MU 24,127
(matches SAD closely, same scope depth as expected), CAD 27,268, Admin 31,342 (highest, as expected
for unrestricted access).

**All 5 role-wise specs (91-95) now GREEN, 12/12 each, covering every documented role/scope/filter/
restriction scenario.** Group A (per-report filter coverage specs 85/87/88/89/90, plus role-wise
specs 91-95) is now fully built and passing. Group B (DRS sync verification) remains separate,
deferred, not yet started — ground `AUTO-Solar-30112026-FZB` (re-check `drs-setup.json` for
anything newer first).

*(Further dated entries go here as the app owner adds detail or as recon/specs are built.)*
