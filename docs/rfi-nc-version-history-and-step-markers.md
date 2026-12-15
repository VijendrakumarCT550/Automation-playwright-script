# RFI/NC version history and step markers

Source: the app owner, 2026-12-01, with screenshots of real RFI/NC records
(`RFI-BESS_PSS-12-BL07-CIV-867`, `RFI-S05b-BL01-CIV-28`,
`NC-BESS_PSS-12-BL03-CIV-12`, and `RFI-A-06c-BL07-CIV-675` with 11 versions),
followed by live exploration and automation on pulse-test. These are business
rules confirmed by the app owner and/or proven live by the specs below, not
guesses. See [app-owner-decisions-and-conventions.md](app-owner-decisions-and-conventions.md)
§3.13 for how routing/step-marker visibility fits the bigger picture — that
section and this doc are meant to agree; §3.13 is the summary, this is the
detail.

## 1. Checklist-level "Not OK" history (RFI)

A checklist question that was marked **Not Ok** at any past version keeps a
history of every prior answer. Mechanic, confirmed live:

1. Expand the question (the "expand all" icon, or the question's own
   chevron) — the link does **not** exist in the DOM until the question is
   expanded.
2. Once expanded, a question that was EVER marked Not Ok shows a **"View all
   responses (n)"** link below its current EE/QI verdict cards. A question
   **never** marked Not Ok shows **no such link at all** — this is the
   distinguishing signal, not just "fewer entries."
3. Clicking the link expands the history **newest first**: each entry is
   tagged `"V<n> · Rejected by <role>"` (the role name renders on its own
   line, not inline after "Rejected by" — matters for any locator/regex
   reading it), with a timestamp, that version's answer
   (`Observation/Measured Value`), its photo(s), and the EE/QI verdict
   cards from that version.
4. The count can exceed 1 — confirmed live with `(5)` on one question — and
   each round of reject/resubmit adds one more entry to the SAME list,
   accumulating rather than replacing.

Proven live: `tests/specs/76_rfi_checklist_notok_history.spec.js` — 2 rounds
on the same question, alternating QI then EE as rejecter, with a genuinely
different answer text and an incrementing photo count each round (not the
same value redisplayed), asserting the list's length, newest-first ordering,
and that both rejecting roles are correctly attributed.

## 2. RFI page-1 field-change history icon

Confirmed live on `RFI-A-06c-BL07-CIV-675` (11 versions) and automated:

A page-1 field that changed on any resubmit carries a small **clock icon with
a count badge** next to it. Clicking it expands **inline, directly below the
field** (not a popover) — click again to collapse. Each expansion is a
**full list** across every version that changed that field, newest first,
not just the latest change. Each entry shows:
- a `"V<n> · Rejected by <role>"` tag (same role-on-its-own-line shape as §1)
  and a timestamp;
- the field's old→new value for that version (old value struck through in
  the UI);
- a red **"Whole RFI rejected by \<role\>"** card with that version's
  rejection remark.

**Fields confirmed to carry this icon:** Work Area, Package (and everything
in its cascade — Sub-Package, Activity, Sub-Activity, Inspection
Checkpoint/Checklist all change together and each gets its own icon),
Activity + Sub-Activity independently of a Package change, Sub-Contractor
Name. **Work Section** changes as a side effect of any of the above (picking
a new Work Section is forced whenever upstream fields change) and was
likewise seen carrying history (5 entries, live screenshot) — not separately
automated as its own target field, since it always changes alongside another
field's own history-worthy change.

**Only reachable after a PAGE-1 rejection** (checklist/page-2 rejections
lock page 1 on resubmit — see §3.4 of the conventions doc) — a resubmit after
a page-1 reject may change ANY first-page detail, and doing so is exactly
what generates this history.

**Both EE and QI rejections are correctly attributed** — confirmed across
many rounds, never misattributed to the wrong role (this had been a known bug
class for the OLD "who rejected" display pattern; the history mechanism
itself does not inherit it).

Proven live: `tests/specs/77_rfi_field_change_history.spec.js` — 18 RFIs:
8 single-round (Work Area / Package+cascade / Activity+Sub-Activity /
Sub-Contractor Name, split 4 EE-rejected + 4 QI-rejected), 4 two-round
(proving the list accumulates across rounds, both EE-then-QI and
QI-then-EE, for both a text field and a cascading field), and 6 page-2
(checklist) cases — 2 of which ALSO carry an earlier page-1 rejection, proving
a single record can show BOTH kinds of history (this doc's §1 and §2)
simultaneously without one clobbering the other.

## 3. NC history — Root Cause / Corrective Action only

**Scope is deliberately narrower than RFI's.** NC's own form fields (Work
Location/Area/Package/Defect Type/...) **can never change after creation**
(see the conventions doc §3.1: "NC: fixed at creation, never changes"), so
there is no field-change history to show for them — nothing to build or
assert there.

What DOES have history is the CI's **Root Cause** and **Corrective Action**
responses. Confirmed live on `NC-BESS_PSS-12-BL03-CIV-12` (version 7): below
the current EE/QI verdict cards, a **"View all responses (n)"** link, same
mechanic as §1 — expanding it lists older responses **newest first**, each
tagged `"V<n> · Rejected by <role>"` with that version's Root Cause,
Corrective Actions, and photos.

Proven live: `tests/specs/78_nc_response_history.spec.js` — one reject round
(QI rejects after EE approves), CI's root cause/corrective-action text
genuinely different between v1 and v2, history list confirmed to hold the
v1 text after the final approval.

## 4. Step markers (CIC → EE → QI)

Covered in full in the conventions doc **§3.13** (routing, list ordering,
and the 2026-12-01 correction that desktop now also shows this strip — it
does not duplicate here). Short version: three boxes (naming who holds the
item and who's next) replaced the old stage tiles on the RFI view, the NC
view, and both list cards, confirmed on **both desktop and mobile**, for
**both RFI and NC**, at every status (pending-with-EE, pending-with-QI,
rejected, completed).

Proven live: `tests/specs/79_step_markers_cic_ee_qi.spec.js`
(`BasePage.hasStepMarkers`).

## 5. Photo capture widget (Use Camera + From Gallery)

Not a new label — the add-photo widget everywhere in the app (checklist
item, NC create, NC response) offers two options side by side, each with its
own icon: **"Use Camera"** (unchanged) and **"From Gallery"** (device
upload). See `tests/specs/80_photo_capture_widget_coverage.spec.js`
(`BasePage.hasPhotoCaptureWidget`) — that spec is self-documenting on exactly
which screens were checked.

## 6. Users tab opens in a new browser tab

Clicking **Users** in the sidebar hands off to the DRS "User Management" app
in a **new browser tab** — the same shape as DRS's own profile-menu hand-off
documented in [drs-pulse-integration.md](drs-pulse-integration.md). The
destination hostname is whichever of `auth-mgmt-dev` / `auth-mgmt-uat` is
paired with the current DRS env (only `-dev` observed live so far, on both
pulse-qa and pulse-test; `-uat` is coded for but not yet empirically
exercised). See `tests/specs/81_users_tab_new_tab.spec.js`
(`DashboardPage.clickUsersAndGetNewTab`).
