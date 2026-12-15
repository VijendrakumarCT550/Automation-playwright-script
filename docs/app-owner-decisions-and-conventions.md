# App-owner decisions, conventions and confirmed rules

**Purpose: so nothing here has to be explained twice.** Everything below came
from the app owner directly, or was confirmed live against a deployment. Each
entry says which.

This is the index of *durable* knowledge. Deep detail stays in the topic docs and
is linked, not duplicated:

| Topic | Doc |
|---|---|
| Smoke E2E chain design, ground allocation, findings | [smoke-e2e-framework.md](smoke-e2e-framework.md) |
| RFI business logic | [rfi-business-logic.md](rfi-business-logic.md) |
| WAM hierarchy | [wam-hierarchy-business-logic.md](wam-hierarchy-business-logic.md) |
| WAM CRUD coverage | [wam-crud-coverage.md](wam-crud-coverage.md) |
| RFI activity-dependency chains | [rfi-activity-dependency-chain.md](rfi-activity-dependency-chain.md) |
| RFI data-integrity scenarios | [rfi-data-integrity-scenarios.md](rfi-data-integrity-scenarios.md) |
| Work Region hierarchy | [work-region-hierarchy.md](work-region-hierarchy.md) |
| Wind activity/checklist reference | [wind-activity-checklist-reference.md](wind-activity-checklist-reference.md) |
| Mobile-view RFI flow | [mobile-view-rfi-flow.md](mobile-view-rfi-flow.md) |
| RFI/NC reassignment rules and scenarios | [reassignment-scenarios.md](reassignment-scenarios.md) |
| **RFI checkpoint types, "Inspection check not required", document review** (DRS Type / Optional; CI, EE and QI rules; scenarios S1–S11 for our own catalog) | [rfi-checkpoint-types-and-review-scenarios.md](rfi-checkpoint-types-and-review-scenarios.md) |
| **DRS user creation + WAM** (specs 56/57): how to run, the editable mapping file, exclusion rules, known issues | [drs-user-creation-and-wam.md](drs-user-creation-and-wam.md) |
| **CR set 2026-10-27**: users + WAM move to DRS, many users per role per area, multi-role users, creator picks assignees (stored on record). Supersedes §3.6, §3.7, §3.7a on `pulse-qa` / `drs-dev` | [cr-drs-user-management-and-assignment-model.md](cr-drs-user-management-and-assignment-model.md) |
| **RFI/NC version history + step markers (2026-12-01 feature set)**: checklist Not-OK history, RFI page-1 field-change history icon, NC root-cause/corrective-action history, CIC→EE→QI step markers, photo-capture widget, Users-tab new-tab (specs 76-81) | [rfi-nc-version-history-and-step-markers.md](rfi-nc-version-history-and-step-markers.md) |

---

## 1. Working conventions

These are instructions about *how to work*, not about the app.

**GOLDEN RULE: SPECS → SMOKE → E2E.** App owner, 2026-11-02. Full text is in
`CLAUDE.md` at the repo root. Every new feature or major change is first
explored and built as standalone specs in `tests/specs/`, one job each (for
example `44_drs_user_creation` creates users, and `45_drs_user_assignments` maps
the users that 56 created). Once those specs work, the feature is added to the
**smoke** chain, positive flow only, to confirm it fits the existing chain. Then
it is added to the **e2e** specs for depth. People can then run one feature
(spec), the positive flow (smoke) or everything in depth (e2e), as time allows.
Negative cases live in `tests/specs/`, and only when the user asks for them.

**DO NOT COLLAPSE THE SMOKE STRUCTURE TO SOLAR-ONLY.** App owner, 2026-09-04:
*"we will include different project type later in future so dont change this
smoke structure, as of now we are only going with Solar."*

Solar being the only ACTIVE project type is a matter of current focus, not a
reason to simplify. Specifically, do not:

* delete or inline the `WIND_E2E` profile, or fold the profile layer back into
  hardcoded literals;
* remove the `smoke-wind-*` projects from `playwright.config.js`;
* replace anything profile-driven with a solar constant — `workSectionGranularity`,
  `viewports`, `flowWorkAreas`, `users.prefixes`, `cluster`/`site` and the
  per-checkpoint `subPackage`/`activity` overrides all exist precisely so a new
  project type declares its own behaviour instead of inheriting solar's.

More project types are coming (the app offers SOLAR, WIND, INFRA, PSS, BESS,
TRANSMISSION_LINE and ADMIN), and DRS can host pilot projects of every kind. The
cost of keeping the seams is a little indirection; the cost of removing them is
rebuilding the whole parameterisation later.

**Every date picker in this app needs `:not([data-outside-range])`.** Ark's day
grid pads the month with the tail of the previous one and the head of the next,
and those padding cells are real DOM, "visible" to Playwright, and *disabled*.
So a cell for `today + 14` exists a month before it is clickable, and clicking
it spins on *"element is not enabled"* for the full 30s instead of failing.

> Found on 2026-09-05 in `DashboardFilterPage` (the first DOM match for an
> unqualified day cell was 31 August, greyed out) — and then hit AGAIN on
> 2026-09-17, because that fix never reached `NCCreatePage.selectTargetDate` or
> `RFIReviewPage.selectLinkedNcTargetDate`. A 14-day target from the 17th is
> 1 October, so NC creation broke for every run from the 17th of any month
> onwards while passing all month. **Any `today + N` date in this suite is
> date-dependent: it works for two weeks and then does not.** Exclude
> `data-outside-range`, `data-disabled` and `aria-disabled="true"` in the cell
> locator, navigate months until an ENABLED cell appears, and make the failure
> message say whether the cell was absent or merely disabled.

**One run at a time.** Never overlap flow-test invocations. Confirm the previous
one has fully exited before launching the next.

> Sharp edge found 2026-09-03: killing a backgrounded `npx playwright test` at
> the shell level does **not** kill the run. The
> `npx -> @playwright/test/cli.js -> workerProcess` tree survives, browsers and
> all. Two full runs then executed concurrently against the same tracker file for
> ~11 minutes and produced an incoherent failure pattern. Stop a run by killing
> the matched process tree — `node.exe` whose command line contains
> `playwright*test`, plus any `chrome.exe` under `ms-playwright` (never by image
> name alone) — and verify clean *before* launching.

**Build a new feature spec in `tests/specs/` first, then promote it.** App owner,
2026-09-06: *"if u want a feature related spec to create and run you can do it in
specs folder — once its working properly then u can add that in smoke folder as
part of chain."*

`tests/specs/` is the exploration tier, so a spec under development can be run
one at a time, iterated on and left broken without touching the chain. Only once
it passes live does it become an `SM*` replica and get a project in
`playwright.config.js`. This supersedes nothing about the smoke tier being
self-contained — the promoted copy still resolves its users through
`resolveSmokeUsers()` and its ground through `profile.featureGround`; it just
means the chain never carries an unproven stage.

*(SM28 was built the other way round — straight into `tests/smoke/` — because it
was written before this rule was stated. Everything for G-01…G-26 follows the
rule.)*

**While developing, skip the flow stages.** App owner, 2026-09-06: *"our whole
smoke project full run takes about 1.5~2 hours so you can skip RFI and NC flow
which is much time taking, and once newly added features are working properly
then run a full smoke run to test everything together."*

`SM05` (RFI 9-TC, ~17 min desktop + ~22 min mobile) and `SM06` (NC 4-TC, ~9 min
each viewport) are roughly **57 of the ~120 minutes**. Iterate without them, then
prove the whole thing together once. Concretely, that means running the specific
`--project` under development with `--no-deps`, and reserving `npm run smoke:full`
for the confirmation pass.

**Every stage provisions its own prerequisites.** App owner, 2026-09-25: *"if
spec will not fulfill its prerequisite who the hell will do for you???"* Two
failures on one full run on dev prompted it:

* **SM24's CI could not create an RFI** because its own WAM did not cover the
  area. `ensureSmokeUsers()` only WAMs a user it has just *created*; an existing
  user was trusted to be mapped, which holds only if SM03 ran, passed and nothing
  later moved the row — and `--no-deps` skips SM03 entirely.
* **EL and QL dashboards read TOTAL 0 / "No records found".** SM04 maps them on
  BL06, SM13 on BL08/BL09, and nothing raised an RFI or NC on any of those before
  SM15-SM18 looked. The dashboard checks were proving that an empty screen
  renders.

Encoded as:

| What | Where |
|---|---|
| `ensureWorkAreaMapping(browser, profile, users, { roles, areas })` — Admin reads each role's work-area rows and assigns only what is missing (a read on a healthy chain) | [tests/utils/smoke-prereqs.js](../tests/utils/smoke-prereqs.js) |
| Called by every RFI/NC-creating stage for its own actors on its own ground: SM05, SM06, SM07, SM08, SM09, SM23, SM24, SM25, SM26, SM28 | each spec's setup |
| **SM29 `dashboard-seed`**, a setup stage straight after SM03: maps CI/EE/QI/CM/EL/QL on `featureGround.dashboardSeed` (BL11), raises one RFI and one NC there only if EL's or QL's dashboard shows 0, and hard-asserts both totals > 0 | [tests/smoke/SM29_dashboard_seed.spec.js](../tests/smoke/SM29_dashboard_seed.spec.js) |
| SM17 hard-asserts EL/QL RFI and NC totals > 0; logs them for the other roles | SM17 |

`SMOKE_GROUND_GUARD=0` turns the WAM guard off. BL11 rather than BL08/BL09
because in a laned run the `wam-sweep` lane re-assigns BL08/BL09 while the
`readonly` lane reads dashboards; SM23/SM24 only ever *add* RFIs to BL11. The
admin tiers (CAD/SAD/PAD/PM) are deliberately NOT mapped by SM29 — pre-filling
their rows would turn each SM04 cascade step into a no-op.

**A cascade field that is rendered must be waited for, not probed.** Same run:
SM10's Site Admin create failed with an empty toast because `fillLocationCascade`
checked Cluster with `isVisible({timeout})` — a single instant check — right
after the UserRole fetch, read it as absent, and skipped it. Site Admin's Cluster
is a multi-select (which `selectMultiAware` already handles); it simply never got
picked. Each field is now `waitFor`'d, and a rendered field left unpicked throws.

**No automatic commits.** Do not `git add`/`commit` unprompted. The app owner
stages and commits, or says explicitly when to.

**Validate one project at a time.** Prefer `--no-deps` and a single
`--project=...` over full dependency chains, and inspect the real tracker
afterwards rather than trusting a green exit code.

**Never break the existing specs.** `tests/specs/` 1-31 must keep working
unchanged — they are used alongside manual testing. Confirm edits do not break
them; be careful that a `Write` does not overwrite a shared page object or util
instead of creating a new file.

**Credentials live in `.env`, never in a spec.** Literal values get backticks in
prose. `.env` is gitignored and must stay so — the remote is public-facing.

**Scope wait-time changes to the specific action** that needs them, rather than
raising every timeout uniformly.

**Ask before multi-round DOM exploration.** Do not spend several runs
self-exploring structure without checking first.

**Dev-facing bug reports stay scoped to the RFI flow.** Do not fold in NC-flow
issues or raise them proactively.

**The app owner watches runs live** and gives precise root-cause corrections from
what they see. Treat those as authoritative over inference.

---

## 2. Environments

| Key | URL | Use |
|---|---|---|
| `dev` | `pulse-dev.cfapps.ap11.hana.ondemand.com` | WTG/wind inclusion + mobile-view development |
| `qa` | `pulse-qa.cfapps.ap11.hana.ondemand.com` | the E2E smoke chain |
| `test` | `pulse-test.cfapps.ap11.hana.ondemand.com` | where the solar regression suite has run |

Select with `PULSE_ENV=dev|qa|test`. With it unset, the raw `.env` `BASE_URL`
wins, and the config prints the resolved target on every run — read that line
before trusting where a run went.

**SUPERSEDED 2026-12-01 (app owner): the offline/PWA role distinction is
removed — every role is online-only now.** CI/CM/EE/QI no longer pay a PWA
first-load; all roles log in in seconds, same as the previously-"online"
tiers. The whole subsection below (PWA load times, the `.env` account
slowness table, the "data didn't finish downloading" banner) is **historical
only** — it described a real behaviour at the time, but that behaviour is
gone from the app. Do not budget PWA login time in new specs, and do not
reintroduce long per-login timeouts on CI/EE/QI on its account.

~~**Login timing differs by role class, and it matters for runtime estimates:**~~

~~- **Online roles** (Admin, Cluster/Site/Plot Admin, PM, EL, QL) log in in
  **seconds**.~~
~~- **Offline/PWA roles** (CI, CM, EE, QI) pay a **3-6 minute** first-load, and can
  show a "data didn't finish downloading" banner afterwards.~~

~~Measured on pulse-qa: creating 10 users took 1.4 min; WAM for 4 roles across 4
work areas took 59 s. Earlier estimates that assumed every login was a PWA load
were wrong by more than an order of magnitude.~~

~~**THE LONG-STANDING .env ACCOUNTS ARE NOW A LIABILITY ON QA** (measured
2026-09-04). Freshly created users log in fast; the .env role accounts do not:~~

| Account | Login on pulse-qa (historical, pre-2026-12-01) |
|---|---|
| created smoke users (CISL/EESL/QISL...) | fast — three in parallel, a whole RFI quick pass in 4 min |
| `.env` CI | **7.9 minutes** |
| `.env` EE | **hung** — screenshot shows the PWA spinner at **100%**, never reaching the dashboard, until the 10-minute test timeout |
| `.env` QI | never got to run |

~~Note it does NOT fail — it reaches 100% and stalls. Likeliest cause: these
accounts carry months of accumulated offline data across many work areas, so
their PWA sync payload is far larger than a fresh user's. This also supersedes
the older note that the `.env` CI got a 401 on QA — it authenticates fine now.~~

~~**Consequence for the smoke suite.** The SM* stages are unaffected (they use
created users). But six feature stages resolve `.env` users and are therefore
slow or flaky here: `23_rfi_data_integrity`, `24_rfi_draft_autosave`,
`29_rfi_activity_dependency`, `30_..._scarce_work_section`, and anything else
going through `loginAsRole`. Options, in increasing cost: raise the global test
timeout above 10 minutes as a stopgap; re-point those specs at created users (a
real rewrite); or have the accounts' offline data trimmed.~~ No longer
applicable now that every role logs in fast.

**Before any new login, clear the whole browser session** — cookies *and*
localStorage *and* sessionStorage. A cookie-only clear leaves PULSE's autosaved
RFI draft alive in localStorage, and that draft keeps holding its Work Section.

**User auth is automatic now** (app owner, 2026-09-03). Newly created users can
log in immediately; no manual DB step. This supersedes the note in
`18_wam_hierarchy.spec.js`'s header, which still says the app owner adds them
manually — that comment is stale. Verified live: all six freshly created
hierarchy-tier users logged in, 44.8 s for six logins.

---

## 3. Business rules confirmed by the app owner

These drive test design; getting them wrong produces failures that look like app
bugs.

### 3.1 The visible code is composed of FIVE inputs

```
<RFI|NC> + Work Location + Work Area + Package + <counter>
```

...but what *determines* it is **Work Location + Work Area + Package + Work
Section + Inspection Checklist** (app owner, 2026-09-03 — corrected an earlier
note that listed only the first three).

- **RFI:** the code changes on resubmission only if one of those five changed.
  Consequence that bites: a page-1 rejection can arrive with the **Work Section
  cleared**, so re-selecting must restore *the same* section. Picking "first
  available" changes an input and can legitimately change the code.
- **NC:** fixed at creation, never changes. QI raises it; CI only fills Root
  Cause and Corrective Action.

**Counters are per-flow, and RFI's is shared across work areas.** Observed on
pulse-qa: NC began at `CIV-0` on BL05 while RFI was at `CIV-19`; RFI ran
`CIV-0`..`CIV-9` on BL03 then continued at `CIV-10` on BL04. Never build a row
lookup that assumes the counter restarts per combination — match the whole code
cell (`exact: true`), or `-CIV-5` also matches `-CIV-50`.

**The unfinalized-code placeholder differs by flow** (live, 2026-09-03):

| Flow | Placeholder |
|---|---|
| RFI | the literal word `DRAFT` |
| NC | **the last 4 characters of the record's UUID** |

NC's is the dangerous one — it looks like a valid code, so a "not DRAFT" check
passes it straight through. Validate the **shape** instead: a finalized code ends
in its numeric counter.

### 3.2 A non-approved NC blocks RFI on the same details

If an NC exists in a non-approved state for a given (inspection checkpoint, work
section), the CI **cannot create or resubmit an RFI** for those same details. So
a bug-interrupted NC cycle permanently blocks RFI creation on that ground — which
is why NC needs work areas **disjoint** from the RFI areas. This is not about
consumption.

### 3.3 A work section is consumed FOREVER — only a DB delete releases it

App owner, 2026-09-04, and it corrects an earlier guess of mine that approval
released the section. **It does not. Nothing releases it except deleting the RFI
from the database.**

The reason is what an RFI *is*: a record that a piece of work was completed. Once
that work is done for a work section, its RFI cannot be raised against it again,
because the work is not there to do twice.

**The consumption key is (SUB-ACTIVITY, CHECKPOINT, WORK SECTION)** — app owner,
2026-09-04. Their example: sub-activities A and B, A with 4 checkpoints and B with
3, and each one's FIRST checkpoint depending on nothing. Both first checkpoints
can hold an RFI **in the same work area and the same work section**, because they
are different (sub-activity, checkpoint) pairs.

So the same work section stays selectable when the SUB-ACTIVITY and its related
checkpoint change — not merely when the activity label changes.

**Two ways to keep going when a work area runs dry**, and the second is the one
worth remembering:

1. **Change the work area** — the obvious lever.
2. **Keep the work area and change the ACTIVITY** (with its related checkpoint).
   Consumption is per activity/checkpoint, not per area, so a different activity
   shows the full set of work sections still needing an RFI in that same area.

### 3.4 What a resubmit may change, and what that costs

App owner, 2026-09-04. This answers the wind capacity question: **a resubmit
REUSES the same work section and checklist** — it does not consume a second
(checkpoint, work section) pair.

But CI's freedom on a resubmit is wider than that, and it has a consequence:

* **After a PAGE-1 rejection, CI may change ANY first-page detail** — work
  section, inspection checkpoint, the rest — and resubmit. Doing so RELEASES the
  previously selected details and effectively creates a new RFI against the new
  ones. (This is the one path by which a selection can be given back without a DB
  delete: it was never completed work, it was reassigned.)
* **Resubmitting WITHOUT touching page 1** keeps the same work section and
  checkpoint, and costs nothing extra.
* **The checkpoint dependency is still enforced when CI changes it.** Changing a
  rejected RFI's inspection checkpoint is only permitted if that checkpoint's
  dependency is satisfied. So CI cannot use a rejection to jump the dependency
  chain.

**Consequences for the suite:**

* Wind capacity is ~9 pairs per 9-TC pass, not ~21 — roughly 6 clean passes per
  provisioning of the 12-area RFI pool.
* The smoke resubmit path deliberately re-selects **this RFI's own** recorded work
  section rather than "first available", which keeps it in the
  nothing-extra-consumed case AND keeps the visible code stable (work section is
  one of the five code inputs, §3.1).

### 3.5 RFI consumes work sections; NC does not

- A 9-TC RFI pass spends ~9-10 (checkpoint, work section) pairs, and every rerun
  spends another ~10.
- **Multiple NCs against identical details are legal**, so NC ground is reusable
  indefinitely and both viewports can share one work area.

**The app does not filter spent work sections, and availability lags a create.**
With an RFI already raised against `R01-T01`, the form still offered it *and*
still counted it pending. A run starting seconds after a create read
`Selected 0 | Pending 264`; a run seven minutes later correctly read
`Selected 1 | Pending 263`. So "first option" is not "first available" — track
what the run has consumed, and treat the server's rejection toast as the
authority.

### 3.6 Per-tier role restriction, measured

Which roles a tier may assign, read live off the WAM Role dropdown during SM04's
cascade (2026-09-04):

| Logged in as | May assign | Count |
|---|---|---|
| Admin | everything | 10 |
| Cluster Admin | all but Cluster Admin | 9 |
| Site Admin | all but SAD, CAD | 8 |
| Plot Admin | all but PAD, SAD, CAD | 7 |
| **Project Manager** | Execution Lead, Quality Lead | **2** |
| **Execution Lead** | Contractor Manager, Execution Engineer | **2** |
| **Quality Lead** | Quality Inspector | **1** |
| **Contractor Manager** | Contractor Incharge | **1** |

**The "assigns every role below it" rule stops at Plot Admin.** CAD/SAD/PAD each
drop exactly their own row and everything above it, so they really do assign
every subordinate role. PM and below are strictly NEXT-TIER-ONLY. An earlier note
recorded the first half of this and did not establish where it stopped.

**Row granularity also changes with the role being assigned**, which is why this
cannot share SM03's single-dialog model:

| Assigning | Filters needed | Rows are |
|---|---|---|
| Cluster Admin | none | Clusters |
| Site Admin | cluster | Sites |
| Plot Admin, Project Manager | cluster + site | Work Locations |
| EE / QI / EL / QL / CM / CI | + work location, package, and a Service Order for VENDOR roles | Work Areas |

### 3.7 WAM's CI and QI rows are single-assignee

One pick **replaces** whoever held the row (`WAMPage.js`). So assigning a
freshly-created user to a work area **evicts** the incumbent. This is why the
smoke chain must stay off the regression's work areas — otherwise it strips the
`.env` CI/QI of the areas specs 02, 08-10, 21, 23 and 24 depend on.

### 3.7a Multi-assignee WAM rows are capped at 3 users — rule 2026-09-26

**Problem, seen live on pulse-dev (Site Admin, cluster Gujarat):** the Khavda row
had piled up ~40 SAD users. A multi-assignee row's trigger lists every assignee
inline, so it grew to fill the Add Details dialog and pushed the rows below it
(Ludbay, Mandvi) and their dropdowns out of reach, and WAM for some users failed.

**Where the pile-up came from:** the patch/update stages (SM19, SM20, specs 26,
28) add one extra user per run and never removed it, and the demap stages (SM21,
SM22, specs 25, 27) restored *every* captured name after clearing.

**The rule — `WAMPage.enforceRowCap`, run by every `addAssigneeToRow`:** a
multi-assignee row holds at most `MAX_ROW_ASSIGNEES` (3). When an add would go
past that, the row is cleared (Clear value = remove all) and refilled with:

1. the user being added,
2. every user this deployment's `last-created-users.json` records (never
   demapped, so one profile's run cannot strip another profile's current user
   from a shared row),
3. the most recently added of the rest, up to the free slots.

The patch specs call `enforceRowCap(row, { reserve: 1 })` before their snapshot
(and Submit if it trimmed), and the demap specs restore only
`capRestoreList(names, [testUser])` — at most 3 names. Single-assignee rows (CI,
QI, EE) are untouched.

**Verified live 2026-09-26 on pulse-dev** (SM13 "Admin can assign SAD at site
granularity"): Khavda held 31 SAD users → cleared, 2 kept, `SADSLcjeUser175`
added, Submit → "Assigned successfully", and the 3-user row **persisted after
reopen**. So Clear + add in one Submit is saved as one change.

### 3.8 Keep NC files independent of RFI's

Standing instruction: NC work stays in its own files even where the logic looks
reusable. See the decision log for how this was resolved for the smoke chain (option C).

### 3.8a NC's Defect Type is a data-dependent dropdown — app change 2026-09-17

**Reported by the app owner, with a screenshot of the QI's Create NC form:**
*"there is slight change in NC creation form, everywhere now we need to select
defect type from dropdown and defect list will appear based on other selected
details in NC form."*

What changed, and what it costs the automation:

| Before | After |
|---|---|
| Free-text input, placeholder `Enter Defect Type` | Searchable single-select, trigger reads `Select Defect Type`, with its own in-listbox `Search...` box |
| Any string was accepted — `'Workmanship defect'` was used everywhere | Only the app's own list is accepted, and **the list is derived from the fields chosen above it** (Work Location / Work Area / Package / Activity / Sub-Activity) |

Two consequences that are now baked into the page objects:

1. **Defect Type must be filled AFTER the cascade**, never before — the options
   do not exist until the app knows the activity. `NCCreatePage.fillForm`
   already filled it in form order, so the order is unchanged, but it is now
   load-bearing rather than cosmetic.
2. **No fixed literal can be guaranteed to be on offer.** So `defectType` in
   every data block is a **preference**, not a value to type:
   `'__first__'` (the sentinel the other dropdowns already use) means *whatever
   this activity offers*, and a real label is tried first and falls back to the
   first option, logging that it did. `NCCreatePage.selectDefectType` returns
   and caches the label ACTUALLY picked (`lastDefectType`) — that, not the
   requested string, is what a test may assert on. Shared mechanics live in
   `BasePage.selectSearchableOption`.

The old free-text value `'Workmanship defect'` is in no list and has been
removed from `projects.js` (`nc`, `ncBlock`), `nc-flow-turns.js`, specs 14 / 32 /
35 / 39 and `RFIReviewPage.fillLinkedNc`'s defaults.

**Resolved 2026-09-24 — the linked-NC panel changed too.** It was confirmed live
that the "Raise NC" panel inside an RFI review also renders Defect Type as a
dropdown. The free-text half of `RFIReviewPage.setLinkedNcDefectType` (and the
`linkedNcDefectTypeInput` locator) was the dead half and has been deleted; the
locator is now `linkedNcDefectTypeDropdown(index)`.

**`defectType` value types (2026-09-24),** accepted by both
`NCCreatePage.selectDefectType` and `RFIReviewPage.setLinkedNcDefectType`:

| Value | Picks |
|---|---|
| `'__first__'` (the default everywhere) | the first option |
| a **number** | the option at that index, **wrapping round** the list (`index % count`) |
| any other string | the option matching that text, else the first option (logged) |

Spec 39 (bulk NC create) uses the numeric form: NC *i* passes `defectType: i - 1`,
so the NCs cycle through whatever the activity offers, and the picked label is
logged per NC and in the end-of-run summary. Note that index `0` is falsy —
`fillForm` tests `defectType != null`, not truthiness.

### 3.8c NC can be raised by FIVE roles — app change 2026-10-08

**App owner:** NC can now be created by the Execution Engineer, Project Manager,
Execution Lead and Quality Lead as well as the QI. The new creators can ONLY
create — no draft feature — and the Create NC button is in the same place as it
was for QI. So the 4-TC NC matrix runs once per creator: 5 x 4 = 20 TCs.

| What | Where |
|---|---|
| TCs keyed `TC-0n-<ROLE>`, each carrying `creator`; `SMOKE_NC_CREATORS=QI,PM` narrows it | `smoke-tracker.NC_CREATORS` / `ncSeedFor`; `flow-tracker` honours `tc.creator` |
| Round order: PM, EL, QL, QI, CI, EE (EE-raised NCs wait one extra round for CI) | `smoke-nc-turns.runNcRound` |
| WAM prerequisite per creator; **PM maps at its Work Location row**, not the work area | `ensureWorkAreaMapping` |
| Smoke: SM06 (matrix), SM26 (create + V1, one test per creator) | `tests/smoke/` |
| DRS: IN04 (one cycle per creator), IN06 (20-TC matrix); DRS profile gained PM/EL/QL users | `tests/integration/`, `drs-profile.js` |

Tracker filenames now carry the creator set (`...full-QIEEPMELQL.json`), so old
4-TC trackers are never resumed. Regression specs 14-17/22 stay QI-only: their
`.env` has CI/EE/QI accounts only. Draft specs (32 / IN13) stay QI-only.

**Assumed, unverified live:** CI → EE → QI review the NC whoever raised it, and an
EE-raised NC is still reviewable by that same EE.

### 3.8b NC review's OK radio is pre-selected — app change 2026-09-24

The NC review form (seen on the QI's turn) now opens with **OK already checked**,
and the hidden `<input>` then refuses even a `force: true` click ("Element is not
visible"). `NCReviewPage._selectRadio` skips a radio that is already checked,
otherwise force-clicks it and falls back to the element named by its
`aria-labelledby`, then verifies it is checked. `approve()` (OK) and `reject()`
(Not Ok) both go through it.

### 3.9 SO Mapping hands off to DRS — all landing pages are correct

**App owner, 2026-09-06. This is a NOT-A-BUG rule.** Following PULSE's
"SO Mapping" menu entry may end on **any** of these, and every one is expected
behaviour:

| # | Landing page | When |
|---|---|---|
| 1 | The PULSE SO Mapping screen | older deployments that still have it |
| 2 | PULSE's "Desktop Mode Required" migration notice | PULSE route kept, screen removed |
| 3 | The **DRS login page** (`drs-*.cfapps…/login`) | handed off, no DRS session yet |
| 4 | A **DRS application page** (e.g. `/projects`) | handed off, DRS already logged in as admin |

Verbatim: *"if after clicking SO mapping screen user either lands on SO mapping
screen or on drs login page (or on dashboard if drs platform is already logged
in with admin credential) is expected behaviour not a bug."*

SO mapping moved out of PULSE to DRS on 2026-09-04 (§4.2 / the decision log), so
the sidebar entry is a **live hand-off, not a dead link**. Do not report any of
the four as a defect, and do not "fix" the app-side navigation.

**Why this needed code, not just a doc entry.** Outcomes 3 and 4 leave the PULSE
origin. The menu sweeps (`SM17`, spec 31) assert `not.toHaveURL(/\/login/i)`
after opening each item — and DRS's own login URL ends in `/login`, so the
hand-off was going to be reported as *"SO Mapping bounced to /login"*, i.e. a
PULSE session failure. Anything driving the page afterwards is also on the wrong
origin, where no PULSE locator resolves.

Encoded as:

* `isDrsUrl(url)` / `isPulseUrl(url)` — [tests/config/environments.js](../tests/config/environments.js).
  Matched on **hostname prefix** (`drs-…`), so the DRS deployment can track the
  PULSE one without any test knowing which; `DRS_BASE_URL` in `.env` can name an
  exact host as well.
* `SOMappingPage.DESTINATIONS` + `SOMappingPage.classifyDestination(page)` —
  returns which of the four happened, and asserts nothing.
* `returnToPulse(page)` — [tests/utils/helpers.js](../tests/utils/helpers.js).
  Closes a DRS tab if the hand-off opened one, and navigates back to PULSE if it
  navigated in place.

Call sites updated: `SM17_hierarchy_dashboard_menu.spec.js`,
`31_hierarchy_roles_dashboard_menu.spec.js` (the two menu sweeps) and
`online-role-regression.js` (which now reports the hand-off as an expected
outcome instead of only recognising the migration notice).

### 3.10 Draft rows have a Delete button — app change 2026-10-23

A draft row now carries a **Delete** button next to the eye icon: in the grid's
Actions column on desktop, and on the record card in mobile view. What it does
depends on the row:

* **Newly created draft** (never submitted): deletes the draft.
* **Draft of a record already in the flow** — only at the **creator's resubmit
  step** (CI for RFI, the NC creator for NC, editing a REJECTED record): the
  same button acts as **Discard**. It throws away the drafted edits and
  restores the record to the fresh state it was in when it came back to the
  creator. A created record can never be deleted this way (app owner,
  2026-10-23).
* Reviewers (EE/QI) get no draft/discard at their review step.
* **In development, do not build for yet:** Admin-only delete of a request,
  which only hides it in the backend.

Applies to **both RFI and NC**. Not automated yet.

**Confirmed live 2026-10-23** (`tests/specs/inspection/00_inspect_draft_delete.spec.js`, pulse-test):

* Desktop: the Actions cell holds two buttons — the eye (`svg.lucide-eye`, no
  label) and `button[aria-label="Discard draft"]` (`svg.lucide-trash-2`). Same
  for RFI (CI) and NC (QI).
* Clicking it opens a dialog **"Discard this draft?"** with **Yes** / **No**. No
  toast after Yes. The In-Draft row is gone afterwards (1 → 0, RFI and NC).
* After deleting, Create RFI opens with Work Location `S05b` and Package `Civil`
  already set but Work Area empty. Those two are the form's defaults for this
  user (Package was never in the draft), not leftovers from the draft.
* Drafts are **still browser-local**: a draft made on desktop did not appear in
  a separate mobile login of the same user. **Clarified 2026-11-04 (app owner), RFI and
  NC:** a draft survives a relogin in the same browser and is lost when
  cookies are cleared. A separate mobile login is a different browser, so it doesn't see it.
* Mobile NC card: the DOM holds `Discard draft` + a **Continue** button, but
  neither is visible on the card as rendered — how they are revealed is still
  open. Locators that find the eye icon by its own icon
(`svg.lucide-eye`, as `RFIListPage.openDraftRow` does) are unaffected; anything
that clicks "the last button in the Actions cell" would now hit Delete.

**UPDATED 2026-11-03 (app owner, pulse-qa screenshots). Where the two differ, this
replaces the text above:**

* **RFI drafts at TWO points, for the CI:**
  * **at creation:** the draft row ("New RFI", DRAFT, In-Draft) has a trash
    button, which **deletes** the draft;
  * **at resubmission:** when the CI edits a rejected RFI, the edits are
    drafted. The rejected RFI's row (e.g. `RFI-…-CIV-70 v1 Rejected`) then
    carries the trash button as **"Discard draft"**, which throws away the CI's
    changes. **Continue** resumes either kind of draft.
* **NC drafts ONLY at creation, and only for the EE and QI** as NC creators. No
  other creator role gets a draft, and there is **no resubmit draft/discard for
  NC**.
* **The NC draft floor has moved:** a QI's draft holding only Work Location
  (A-06c) shows as "New NC DRAFT In-Draft". The 2026-09-05 rule "an NC draft
  starts from the Work Section" no longer holds.
* **Both desktop and mobile.** On mobile, the card now shows the trash button
  and **Continue** visibly. On desktop, they're in the grid's Actions column.
* **Measured 2026-11-03, pulse-qa (spec 69):**
  * **A mobile card renders COLLAPSED** (Work Location / Work Area / Package /
    Contractor Name). Its trash and Continue appear only after the card is
    tapped open. `tests/utils/draft-rows.js` taps a plain label of the card
    first.
  * ~~NC drafts are still browser-local.~~ **Replaced 2026-11-04 by the app
    owner's own check, for RFI and NC both:** a draft **survives a logout and
    login in the same browser** (the CI still sees their RFI drafts, the EE/QI
    their NC drafts). It **disappears when the browser's cookies are cleared.**
    So the draft is tied to the browser session; a relogin by itself doesn't
    lose it. My original line
    was inferred, not tested, and blurred those two cases.
  * **What this means for the suite:** our login rule (§ PULSE login, "clear the
    whole browser session before any login") wipes every draft. A spec that
    must show a draft surviving a relogin has to log in **without** that clear,
    and has to delete or finish the draft afterwards, because a creation draft
    holds its Work Section.
  * A resumed NC draft opens at `/my-tasks/nc/create/<draft id>`.

### 3.11 NC Target Date for Closure may be auto-filled — app change 2026-10-23

The backend may fill **Target Date for Closure** from the selected Defect Type,
but not for every Defect Type. Automation leaves an auto-filled date alone and
picks a date only when the field is still empty
(`NCCreatePage.selectTargetDateIfEmpty`,
`RFIReviewPage.selectLinkedNcTargetDateIfEmpty`), logging which path it took.

### 3.12 Checkpoint type (question / report), "Optional", and the document review — app owner 2026-11-03

DRS sets these per checkpoint: **Type** `question` or `report`, the bound
checklist, and **Optional**. `report` adds a mandatory Upload Documents field,
and its questions appear only if a checklist is bound ("Routine Testing" in
Piling has none: upload only). Optional adds the CI's **"Inspection check not
required"** checkbox. With it ticked, the questions are disabled, and the EE/QI
must choose **Select Inspection Status OK / Not OK** (mandatory, not pre-filled).
Documents have their own Select Status, pre-filled to Ok, and every Not Ok
needs a Remark. An RFI approved this way counts as completed for dependencies.
Full rules plus the scenario list for our own catalog:
[rfi-checkpoint-types-and-review-scenarios.md](rfi-checkpoint-types-and-review-scenarios.md).

### 3.13 Where a record shows, and in what order — app owner 2026-11-03

**UPDATED 2026-12-01 (app owner, confirmed live).** The line below no longer
holds: desktop now ALSO shows a workflow strip. Three CIC -> EE -> QI step
markers (boxes naming who holds the item and who's next) replaced the old
stage tiles, on the RFI view, the NC view, and both list cards (RFI list and
NC list) — confirmed on BOTH desktop and mobile. Automated in
`tests/specs/79_step_markers_cic_ee_qi.spec.js` (`BasePage.hasStepMarkers`).
Full detail (and the related RFI/NC version-history features built
alongside it) lives in
[rfi-nc-version-history-and-step-markers.md](rfi-nc-version-history-and-step-markers.md)
§4 — this entry stays the short summary, not duplicated there.

~~On **desktop** the RFI view/review has **no workflow strip** (the "C.I. ›
E.E. › Q.I." names appear only on the mobile layout).~~ Routing is checked in
the **lists** instead. Each row has **Contractor Incharge / Assigned EE /
Assigned QI** columns.
- A record waiting on the EE: the CI and the QI see it in **Pending with
  others**, and the EE in **Pending with me**. The same pattern applies at
  every turn.
- **Pending with me: the latest updated is at the BOTTOM.** An EE/QI reject
  lands at the bottom too. The exception is the CI's own drafts.
- **Pending with others: the latest updated is at the TOP.**
- So a reader scrolls the whole grid to find a row, and reloads first (§ tiles
  and lists are not kept locally).

Helper: `readRoutedUsers(page, kind, code)` in `tests/utils/pending-with-me.js`.
It finds the columns by header text, never by index. First used by 23 v2.

---

## 4. Ground: what data to use, and what not to

### 4.1 Solar

- **Every `BL{nn}` work area supports the solar activities** and returns a usable
  Work Section list. **Only `Road*` and `Drain*` areas fail** to show work
  sections — never use those. The activity dropdown is misleading here: it offers
  Piling activities on a Culvert/Drain/Road area and nothing fails until the Work
  Section list comes back empty.
- `S05b / BL01 / Piling - MMS / Pre Pour Inspection - Pile` reports **264** work
  sections, named `R0x-T0x`.
- `A-06c` is the app owner's **manual-testing ground** — the smoke chain must not
  touch it. **ONE EXPLICIT EXCEPTION (app owner, 2026-09-16): the RFI/NC
  REASSIGNMENT work may use `A-06c`, including once its specs move into
  `tests/smoke/`** — *"no issue for reassignment u can use a06c"*. It sits on
  `A-06c / BL07+`, the band the app owner confirmed unused in both `A-06c` and
  `S05b`. Do not "fix" that by re-basing it onto `S05b`: the exception is
  deliberate, and S05b has only one free area anyway (see
  [reassignment-scenarios.md](reassignment-scenarios.md) §6.2).
- Smoke solar sits on `S05b`, areas `BL03`-`BL06`. Detail and reasoning in
  [smoke-e2e-framework.md](smoke-e2e-framework.md) §4.2.

### 4.2 Wind — PARKED 2026-09-04, focus is solar

**App owner: "I am going to drop the idea of testing wtg rfi flow and going to
focus on Solar itself, no need WTG as of now."** Everything below is left intact
and correct as of that date so wind can be picked up later without re-deriving
it. Nothing wind-related should be run meanwhile.

State when parked — all of it working:

| Stage | Result |
|---|---|
| SM01 users | 10 roles created, scoped `Gujarat / Mandvi / WTG-Mandvi`, 2.3 min |
| SM03 WAM | 4 flow roles across all 7 areas, 1.1 min |
| SM05 RFI `quick` | passed twice — `RFI-WTG-Mandvi-MNP29-CIV-0` on `A1.18.1`, then `CIV-1` on `A1.18.2` |

Also settled before parking: all four DRS-observed activity labels
(`1. Stone Column Installation`, `1. DT`, `2. HT Foundation`,
`3. Burnt Oil Tank`) resolve correctly in PULSE, as does a bare
`Pre-Activity Work` sub-activity.

**One thing left UNRESOLVED, recorded so it is not lost.** With only Crane Pad's
`A1.18.1` raised on `MNP29`, the create form reported
`selectedForRfi=1 pendingRfi=0` for the first checkpoint of the four OTHER
activities too — which looks like it contradicts the (sub-activity, checkpoint,
work section) key above. Two candidate readings, untested:

1. The Work Section Summary is **section-level, not per (sub-activity,
   checkpoint)** — in which case those four were viable and the walk's pre-check
   skipped them needlessly. This suite already records that the summary is not a
   reliable spent-detector on solar.
2. The app keys consumption on the sub-activity/checkpoint **NAMES**, and all five
   independent starts share both (`Pre-Activity Work` / `Pre-Activity
   Checkpoint`) — which made them the worst possible case for demonstrating that
   varying the activity frees the section.

Settling it needs one attempt with the pre-check bypassed, to see whether the
server accepts or rejects. Costs one pair on wind if accepted. Not worth doing
while wind is parked.

### 4.2a Wind reference (retained) — WTG-Mandvi and DRS

**Changed 2026-09-04.** SO mapping was **removed from PULSE**; it now lives in the
**DRS** application, and PULSE syncs project and work-location configuration from
DRS. Consequences for this suite:

* **SM02 (SO mapping) and SM08 (SO demapping) are no longer stages** — there is no
  PULSE screen for either to drive. Both spec files are kept as documentation of
  how the screen behaved, but the chain is now users -> WAM -> flows.
* The "SO Mapping app bug" recorded on 2026-09-03 was really this feature being
  taken out.
* If SO demapping coverage is still wanted, it belongs against DRS — a different
  application.

**The already-mapped WTG work location on QA is `WTG-Mandvi`, not Khavda.** From
DRS: project "Mandvi (WTG-Mandvi)", Configuration -> 4. SO Configuration, package
Civil.

| | |
|---|---|
| Work location | `WTG-Mandvi` |
| Work areas (complete set) | `MNP29`, `MP-P1`, `MP561`, `MP611`, `MP738`, `MP758`, `MP763` |
| Vendor / SO | `5710017045 - GODARA INFRATECH PVT LTD` |

**Naming breaks from Khavda.** Khavda's areas always contained a space ("KH 34",
"WTG 423"). Mandvi's do not, use mixed prefixes, and one is hyphenated. Any
lookup assuming a space or a plain numeric tail does not apply.

**Watch the dash.** DRS renders the SO with an EN DASH; PULSE's dropdowns have
used a plain hyphen. The profile stores the hyphen form, because that is what the
PULSE selectors and the `"<number> - <NAME>"` guard expect.

**Wind's one-section-per-area behaviour is CONFIRMED on Mandvi** (live,
2026-09-04): the create form reported `total=1 selectedForRfi=0 pendingRfi=1`,
and the single section is named after the area (`MNP29`). Exactly what §2d of
[work-region-hierarchy.md](work-region-hierarchy.md) predicts — depth follows the
Sub-Activity's Min. Unit of RFI (*Per WTG* -> Block -> collapses onto the Work
Area), so it is a property of the activity, not the site.

**Wind is proven end to end on Mandvi** (2026-09-04): SM01 created all ten users
scoped `Gujarat / Mandvi / WTG-Mandvi` in 2.3 min, SM03 WAM'd the four flow roles
across all seven areas in 1.1 min, and a `quick` RFI pass went create -> EE
approve -> QI approve in 3.5 min. First code: `RFI-WTG-Mandvi-MNP29-CIV-0`.

Two things that run also settled:

* `1. Crane Pad` and its `A1.18.1`..`A1.18.5` chain exist on Mandvi unchanged —
  the activity master is shared with Khavda.
* PULSE's WAM dialog DOES see the DRS-side SO mapping: the CI is a VENDOR role
  whose WAM dialog carries a Service Order field, and GODARA resolved. WAM also
  assigned `MP763` fine, so WAM is per (work area, package) and NOT
  activity-sensitive — the Crane Pad gap there only bites at RFI creation.

---

## 4a. A recording bug of mine, not an app bug — 2026-09-04

**Do not trust `workSection` in the smoke RFI tracker.** It records the label
that `RFICreatePage.selectWorkSection` returned at CLICK time, and that value has
been proven wrong against the app.

Proof, from one TC:

| | |
|---|---|
| Log at create | `selected work section "R01-T01"` — accepted, id `55217178-cf9d-4744-ba21-3fa6dec9393f`, `RFI-S05b-BL04-CIV-15` v1 |
| After QI's P2 reject + resubmit | new id `d4f8738a-b969-4016-b97e-bd60f83aa86a`, same code, v2 |
| **App shows for that record** | Work Section **`R01-T06`** |
| Separately | `RFI-S05b-BL04-CIV-10` (id `a580eda0-...`) holds `R01-T01` |

So one section per record, nothing reused, and §3.3 holds exactly as the app owner
stated it. The log even shows the server REJECTING `R01-T01` with "already used"
on every other TC that tried it — the rule working, visibly.

**What went wrong in the analysis, worth remembering:** the tracker's recorded
value was treated as ground truth and used to allege an application defect. It is
the least trustworthy artefact in the picture, because it is the part this suite
writes. A missing `R01-T06` in the consumed list was noticed and explained away
rather than followed. **Verify against the app or the DB before attributing
anything to the application.**

**Fix required (not yet made):** after submit, read the Work Section back from the
saved record and store that, rather than the click-time label. The value is
load-bearing — the resubmit path re-selects `tc.workSection` when a page-1
rejection clears the field, so a wrong value would attach a resubmit to the wrong
section.

## 5. Decision log

| Date | Decision |
|---|---|
| 2026-11-04 | **Draft persistence, RFI and NC** (app owner's check): a draft survives a logout/login in the same browser, and clearing cookies removes it (§3.10). Our pre-login session clear therefore wipes drafts. CAD's menu showing SO Mapping is **expected** while all roles are online; it hands off to DRS (§3.9). The app owner is noting it |
| 2026-11-04 | **Vendor types and their roles** (DRS User Management): a vendor is a Service Contractor (users may hold CI / CM), a Third-Party Inspection Agency (EE / EL / QI / QL) or a Testing Agency (**QI only**, not QL). AGEL users hold every role except CI / CM. A vendor user is offered in "Pick a user" only for its type's roles. Naming: `AGELuser<role>`, `SCuser<CIC/CM>`, `TPIAuser<role>`, `TAuserQI` + 3 letters + batch |
| 2026-11-04 | **A user with no place at all has no Pulse access** (DRS User Assignments, new model): removing a user from their only place makes Pulse refuse them at login, "You do not have access to this application. Please contact the administrator (…) for access." This is **expected**, not a defect. Spec 64 asserts it for every role and kind. Exclusion edits are done on the user's card: a chip per excluded Work Area, a search box (type, pick, repeatable), and "Select All (n)" for a whole package |
| 2026-11-03 | **Checkpoint type / Optional / document review** rules recorded in §3.12. Spec 30's chain answers the questions and attaches a PDF; the "Inspection check not required" path is not automated yet |
| 2026-09-03 | **Solar smoke band shifted** to `BL03`/`BL04`/`BL05`/`BL06` instead of the originally requested `BL01`-`BL03`, because of the single-assignee WAM eviction in §3.7 |
| 2026-09-03 | **NC shares one work area** across both viewports — NC consumes nothing |
| 2026-09-03 | **Wind Service Order** = `5710008038` |
| 2026-09-03 | **Wind pool** = the 21 `WTG 4xx` areas, replacing the older `KH ...` set |
| 2026-09-03 | **Wind NC**: recon the form first, then desktop-only |
| 2026-09-03 | **Viewports**: solar desktop + mobile; wind desktop only |
| 2026-09-03 | **Session model**: reuse `21_rfi_flow_single_session.spec.js`'s shape — one login per role, in parallel, kept alive, round-robin turns. Worth ~9 logins a pass |
| 2026-09-03 | **Quick TC set kept** alongside full — it is TC-01 of the same matrix over a filtered seed, so it costs no runtime and no extra implementation |
| 2026-09-03 | **NC separation: option C.** `nc-tracker-utils.js` stays completely untouched, so specs 15/16/17 and 22 keep their exact behaviour. Only the new smoke code uses the shared `flow-tracker`. The 4-TC matrix is *imported* from the regression's seed rather than copied |
| 2026-09-03 | **Wind is setup-only for now** — do not run wind RFI/NC flows, because RFIs already exist on the WTG work areas |
| 2026-09-04 | **Smoke specs renamed** `s0*` -> `SM0*`; the 31 `00_inspect_*` recon specs moved into `tests/specs/inspection/` |
| 2026-09-04 | **Commit shape**: split the mechanical rename/move from the framework work. Recon captures and smoke tracker state **are** tracked in git |
| 2026-09-25 | **Stages provision their own prerequisites** — per-stage WAM guard + SM29 dashboard-seed setup stage on BL11 (see §1) |
| 2026-12-01 | **Offline/PWA role distinction removed — all roles online-only now.** CI/CM/EE/QI no longer pay a 3-6 min PWA first-load; every role logs in in seconds. §2's PWA timing subsection is retained struck-through for history only |
| 2026-10-31 | **DRS User Management: create users with Status = `Active`.** An `Inactive` user is not offered for role/place mapping (User Assignments). CR1, [cr-drs-user-management-and-assignment-model.md](cr-drs-user-management-and-assignment-model.md) §7 |
| 2026-12-01 | **RFI/NC version history + step markers feature set explored live and proven**: checklist Not-OK history, RFI page-1 field-change history icon, NC root-cause/corrective-action history, CIC→EE→QI step markers (desktop too — see §3.13's UPDATED note), photo-capture widget (Use Camera + From Gallery), Users-tab new-tab hand-off. Full detail in [rfi-nc-version-history-and-step-markers.md](rfi-nc-version-history-and-step-markers.md); automated in `tests/specs/76-81` on pulse-test |

---

## 6. Known blockers

**None.** Both previous blockers are resolved:

* The s02 SO Mapping blocker is gone — the feature moved to DRS and the stage was
  removed (§4.2).
* Wind's Cluster/Site is resolved from
  [work-region-hierarchy.md](work-region-hierarchy.md) — see §4.2.

---

## 7. Open questions for the app owner

1. *(Answered 2026-09-04 — SM04 is written and passes 10/10 in 2.2 min. The row
   granularity per tier is recorded as §3.6, read live rather than assumed.)*

   **One caveat worth carrying:** the Contractor Manager -> Contractor Incharge
   step failed ONCE, on its first full run, with a 30s timeout waiting for the
   Role combobox inside the WAM dialog — and the screenshot showed no dialog at
   all, just CM's own read-only "My Assignment" page. It then passed in isolation
   AND on a full re-run, and the defensive reopen-the-dialog guard added
   afterwards NEVER FIRED on either. So the failure was transient and its cause is
   NOT identified; that guard is unexercised code, not a fix. If it recurs, the
   likeliest reading is order-dependence — it failed running tenth on a shared
   page after nine prior logins, and passed running first in a fresh context — in
   which case a fresh context for that step is the real answer.

2. **Wind NC form** — never opened for wind, so `WIND_E2E.nc` is deliberately
   `null`. Needs a recon pass before SM06 can run for wind.

3. *(Withdrawn — was the SO demapping `x` control. Moot now that SO mapping is in
   DRS.)*

4. *(Answered 2026-09-04 from [work-region-hierarchy.md](work-region-hierarchy.md),
   the Location Master snapshot exported from DRS. Its Cluster/Site table reads*
   *"Gujarat | Mandvi | 2 work locations | 70 work areas | wind, pss", so*
   *`WTG-Mandvi` is Cluster `Gujarat` -> Site `Mandvi`. Wind no longer shares*
   *solar's `SITE` constant.)*

   Note it is stored as a plain string, not the `CLUSTER_CANDIDATES` list. That
   list exists because the KHAVDA site's Cluster field has been seen rendering as
   either "Gujarat" or "Khavda" — a quirk with no evidence either way for Mandvi.
   Widen it the same way if a live cascade cannot find "Gujarat".

5. **Six usable areas against nine wind TCs — and it is a MAPPING limit, not a
   data limit.**

   Per [work-region-hierarchy.md](work-region-hierarchy.md) Appendix B,
   `WTG-Mandvi` actually holds **69** work areas (`MP{n}` x66, `MNP{n}` x2,
   `MP-P{n}` x1). The seven in the profile are simply the ones **SO-mapped in
   DRS**, and a CI can only raise against mapped ground. Of those seven, DRS shows
   **"1. Crane Pad" UNMAPPED on `MP763`**, leaving six for a Crane Pad RFI.
   `MP763` is parked for NC, which uses a different activity.

   Wind wants one area per TC because the preceding-checkpoint rule blocks
   checkpoint N+1 until N is approved, so six areas cannot carry a 9-TC pass.

   **The ceiling is now CONFIRMED, not predicted.** The first Mandvi run reported
   `total=1` work section for the area, so one area really does carry one RFI per
   checkpoint. Six areas therefore cannot host a nine-TC pass, which needs nine
   areas all sitting at checkpoint A1.18.1.

   **Mapping more areas is deferred** (app owner, 2026-09-04): DRS can host pilot
   projects of every kind and work sections can be created to order, but that is
   "a different big journey" — use the existing ground for now.

   So the live options are a reduced wind TC set, or a different wind activity
   mapped across all seven. **Awaiting the app owner's preference; nothing is
   blocked meanwhile, since wind setup and a `quick` pass both fit inside six
   areas.**
