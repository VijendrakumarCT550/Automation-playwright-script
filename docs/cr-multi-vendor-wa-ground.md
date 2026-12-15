# CR multi-vendor Work Area ground: 5 WAs, full RFI + NC matrix

**Status:** recorded 2026-11-06, from a brainstorming chat (not yet explored or
built). This is a **`tests/specs/` plan only** — per the golden rule in
`CLAUDE.md` and the standing instruction that CR work stays in `tests/specs/`
until explicitly promoted, nothing here goes into `tests/smoke` or an e2e spec
until the user says so.

**Builds on:** `docs/cr-drs-user-management-and-assignment-model.md` (the CR
set itself — CR1 user creation, CR2 WAM, CR3 multiple same-role users, CR4
multiple roles, CR5 creator-picks-assignees, CR6 stored assignment). That doc
covers the model change; this one covers the **ground** — the Work Areas,
vendors and users built to exercise CR3/CR4/CR5 at full depth, running the
existing 9-TC RFI and 4-TC NC engines unchanged.

---

## 1. Why this exists

The old ground ran the 9-TC RFI matrix on one Work Area with one CI, one EE
and one QI, because the old model evicted the previous holder on every WAM
pick (conventions §3.7) — more users on one area would have fought each
other. That constraint is gone under CR2/CR3: a Work Location can hold many
users of the same role, and WAM no longer evicts anyone.

So instead of one area, this ground runs the full matrix on **five Work
Areas**, each adding one more layer of the new model on top of the last,
so a single run proves vendor scoping, package scoping, multi-vendor
competition, multi-reviewer routing, and cross-package vendors — all at
once, in parallel.

---

## 2. Vendor / SO pool (fixed, shared by all 5 WAs)

| Vendor | SOs |
|---|---|
| Civil Vendor 1 | SO1, SO2 |
| Civil Vendor 2 | SO3, SO4 |
| Electrical Vendor 1 | SO5, SO6 |
| Electrical Vendor 2 | SO7, SO8 |

Four vendors, eight SOs total — nothing beyond this pool gets created at any
tier. **An SO is not package-bound in the app**: "Civil"/"Electrical" in the
vendor name is this doc's own bookkeeping label, not an app restriction. An
SO can be mapped against any package's activity, and the CI tied to that
vendor then simply sees whatever package/activity that SO is mapped to —
confirmed by the app owner, no special handling needed anywhere below.

---

## 3. The five Work Areas

| WA | CI / vendor roster | EE / QI per package | SO → activity mapping | What it isolates |
|---|---|---|---|---|
| **WA n** | 1 vendor, 1 CI spans both packages — WAM grants that CI **both** Civil and Electrical access (see §3a) | 1 EE, 1 QI, shared | Civil V1: SO1 → Civil, SO2 → Electrical | Baseline — one vendor, two packages, one reviewer pair |
| **WA n+1** | 2 vendors, 1 CI per package | 1 EE + 1 QI per package | Civil V1: SO1+SO2 → Civil; Elec V1: SO5+SO6 → Electrical | Packages fully separated — each vendor stays in its own package |
| **WA n+2** | 4 vendors, 2 CIs per package | 1 EE + 1 QI per package (shared by both CIs) | SO1 (Civ V1) + SO3 (Civ V2) → Civil; SO5 (Elec V1) + SO7 (Elec V2) → Electrical | Two vendors competing in one package, routed through one shared reviewer pair |
| **WA n+3** | same 4 vendors/CIs, but SO1+SO5 paired and SO3+SO7 paired — **Electrical V1's CI gets Civil-only WAM access, Civil V2's CI gets Electrical-only WAM access** (the cross; see §3a) | 2 EE + 2 QI per package | SO1 → Civil **and** SO5 → Civil (pair 1); SO3 → Electrical **and** SO7 → Electrical (pair 2) | The combined hard case — cross-package vendors *and* multiple reviewers, so a CI's EE/QI pick must route correctly even when the vendor isn't confined to one package |
| **WA n+4** | same 4 vendors/CIs, same SO mapping as WA n+2 (vendors stay single-package) | 2 EE + 2 QI per package | SO1+SO3 → Civil; SO5+SO7 → Electrical (identical to WA n+2) | Isolates "multiple reviewers" on its own — the control case for WA n+3, same vendor/SO setup as WA n+2 but doubled reviewers |

Progression: WA n+2 (multi-vendor baseline) → WA n+4 (same vendors, add
multi-reviewer) → WA n+3 (same multi-reviewer, but vendors now also cross
packages). WA n+3 and WA n+4 share reviewer cardinality but differ in
whether the vendors stay confined to one package, so every tier is now
distinguished from every other.

Each tier's users are mapped **only** to their own Work Location, every
other Work Area excluded — so every run also proves WAM exclusion as a side
effect (CR2).

### 3a. CI → package WAM access, made explicit

Checked 2026-11-06: for every SO mapped in a WA, does that SO's own vendor's
CI actually have WAM access to the package the SO is mapped against? Three
of the five WAs are a plain per-vendor-label split and need nothing special.
WA n and WA n+3 don't, so they're spelled out here instead of being left to
a table column that could be misread as a plain Civil/Electrical split:

| WA | CI (vendor) | Package access via WAM |
|---|---|---|
| WA n | Civil Vendor 1 | **Both** Civil and Electrical — a dual-package grant, the only CI in the ground not confined to one package |
| WA n+1 | Civil Vendor 1 | Civil only |
| WA n+1 | Electrical Vendor 1 | Electrical only |
| WA n+2 | Civil Vendor 1, Civil Vendor 2 | Civil only |
| WA n+2 | Electrical Vendor 1, Electrical Vendor 2 | Electrical only |
| WA n+3 | Civil Vendor 1 | Civil only (SO1) |
| WA n+3 | **Electrical Vendor 1** | **Civil only** (SO5 — crossed into Civil, not its own Electrical label) |
| WA n+3 | **Civil Vendor 2** | **Electrical only** (SO3 — crossed into Electrical, not its own Civil label) |
| WA n+3 | Electrical Vendor 2 | Electrical only (SO7) |
| WA n+4 | Civil Vendor 1, Civil Vendor 2 | Civil only |
| WA n+4 | Electrical Vendor 1, Electrical Vendor 2 | Electrical only |

So in WA n+3, the "2 CI" under Civil in §4 are **Civil Vendor 1 and
Electrical Vendor 1** — not Civil Vendor 1 + Civil Vendor 2, which is how
WA n+2's grouping would read if copied here — and the "2 CI" under
Electrical are **Civil Vendor 2 and Electrical Vendor 2**. EE and QI aren't
vendor-scoped (they're AGEL roles, not tied to an SO), so this check applies
to CI only.

---

## 4. User roster

| WA | Civil | Electrical | Subtotal |
|---|---|---|---|
| WA n | 1 CI + 1 EE + 1 QI (shared) | — | 3 |
| WA n+1 | 1 CI + 1 EE + 1 QI | 1 CI + 1 EE + 1 QI | 6 |
| WA n+2 | 2 CI + 1 EE + 1 QI | 2 CI + 1 EE + 1 QI | 8 |
| WA n+3 | 2 CI + 2 EE + 2 QI | 2 CI + 2 EE + 2 QI | 12 |
| WA n+4 | 2 CI + 2 EE + 2 QI | 2 CI + 2 EE + 2 QI | 12 |
| **Total** | | | **41** |

All 41 are **fresh creations** (not reused from the spec 56/57 batch), using
the same creation + mapping mechanism (DRS Common User Management, then
Pulse tab → User Assignments) spec 56/57 already validated. Each WA's users
are mapped at Work Location level with every other Work Area excluded.

WA n and WA n+3's CI counts above are **not** a plain per-vendor-label
split — see §3a for exactly which vendor's CI sits under which package, and
which one needs dual-package access.

---

## 5. Matrix scope per Work Area

Each of the 5 WAs runs, independently and in parallel:

- **RFI: the full 9-TC matrix**, using the existing engine
  (`tests/utils/rfi-flow-turns.js`, as proven by
  `15_rfi_flow_single_session.spec.js`) **unchanged**, including the full
  per-version checklist checks already built:
  - **images per question by version** — V1 puts 1 image on TC-n's question
    n; each resubmit puts v images on the next question; from V3 the CI also
    clears the question two back; EE and QI assert the exact per-question
    counts;
  - **answers per question by version** — each resubmit changes only two
    questions, proves the rest survived the resubmit unchanged, and EE/QI
    read every answer exactly as the CI left it.
- **NC: the full 4-TC matrix**, using the existing engine
  (`tests/utils/nc-flow-turns.js`, as proven by
  `16_nc_flow_single_session.spec.js`) **unchanged**. QI creates, picking
  the CI and EE on the form, per conventions §3.8c. Photos stay mandatory at
  every step, as already built.
- **Linked NC is explicitly OUT of this matrix.** Raising an NC from an RFI
  review (`RFIReviewPage.fillLinkedNc`) is its own, separate piece of work,
  to be planned and built on its own — not folded into this ground.

No new TC logic is needed for RFI or NC — this is the existing 21 v2 / 22 v2
engines, parameterized to run once per Work Area instead of once overall,
with that WA's own CI/EE/QI sessions and its own tracker.

### Routing checks, specific to this ground

- A CI's EE/QI pick must route the record to **only** that user's pending
  list — never to the other EE/QI mapped to the same package (WA n+3,
  WA n+4).
- A vendor's CI must be offered only its own vendor's activities (via its
  mapped SO) — never another vendor's, even one mapped in the same package
  on the same WA (WA n+2 onward).
- A WA-excluded user must never see or be offered that WA at all (CR2,
  proven implicitly by every tier's own-Work-Location-only mapping).
- A vendor's CI has WAM access to **exactly** the package(s) its mapped SO
  targets — per §3a, that's both packages for WA n's CI, and the crossed
  package (not the vendor's own label) for Electrical V1 and Civil V2 in
  WA n+3. Built literally off the vendor's own label instead, those two CIs
  would never see the activity their SO is actually mapped to.

---

## 6. Negative scenarios

Per the user's explicit request, negatives are in scope here (the golden
rule allows this: negatives go in `tests/specs/`, only when asked). To be
detailed at spec-build time, using the same tracked-failure pattern already
built for the checklist image/answer checks (a named scenario tag +
expected-vs-actual detail). Categories identified so far:

- **SO-mapping scope:** a vendor's CI is offered an activity not covered by
  its mapped SO; a vendor's SO is unmapped/changed and the activity
  disappears from that CI's picker.
- **WAM scope:** a CI/EE/QI excluded from a Work Area is not offered it; a
  user mapped to one package only never sees the other package's picker
  options.
- **Routing:** a decoy EE/QI (mapped to the same package, not picked) never
  receives the record and never sees it in its pending list.

---

## 7. Infra

Ground setup (vendors, SOs, Work Areas, users, WAM) will be loadable
**straight into the DB**, not only through DRS UI import, so this ground
does not depend on DRS→Pulse sync being up. DRS UI import stays available as
an alternative/verification path.

---

## 8. Explicitly out of scope for this doc

- **Linked NC** — separate, future doc/spec (see §5 above).
- **Dashboards, reports, pending-list counts, assignment history** (CR7) —
  separate, later phase; CR doc §6 already has the open question on whether
  counts follow stored assignment, mapping scope, or both.
- **Migration** of pre-CR records/mappings — untested, separate.

---

## 9. Environments

New-model environments only: `drs-dev` and `pulse-qa`. Other environments
(`pulse-dev`, `pulse-test`, `drs-uat`) stay on the old model and the old
single-area ground until the app owner says otherwise.

---

## 10. Where this lands in the suite

**`tests/specs/` only**, per the golden rule and the standing instruction
that CR work does not get promoted to `tests/smoke` or e2e until the user
explicitly says so. Likely shape: new specs that run the existing
21 v2 / 22 v2 engines once per Work Area (5 parallel RFI runs + 5 parallel
NC runs), rather than new flow logic. Promotion to smoke/e2e is a separate,
later decision.
