# Bug report: DRS User Assignments can stage and save multiple cascade levels as separate place entries

**Module:** DRS Common User Management — User Assignments ("Assign a role" place cascade)

**Bug Description:** When granting a role whose place cascade goes through more than one level
(e.g. Cluster → Site, or deeper), selecting each level in sequence can leave the SHALLOWER
level(s) staged as their own independent place entries alongside the intended, deeper one. A
single Save then commits all of them — so one grant action can silently create several place
entries instead of the one intended.

**Preconditions:** A user with no existing "Management User" (or any multi-level-cascade role)
grant. Logged in to DRS Common User Management (`auth-mgmt-<env>`) as Super Admin, on the User
Assignments screen.

**Steps:**
1. Open a user with no existing grant for a role whose place cascade is more than one level deep
   (confirmed on Management User, cascade Cluster → Site → Work Location → Work Area, though the
   bug reproduced at just Cluster → Site depth).
2. Click "Assign a role", pick the role (e.g. Management User).
3. Select a Cluster (e.g. Gujarat).
4. Select a Site (e.g. Khavda).
5. Click Save.

**Expected:** The user holds exactly ONE place for that role — the deepest level actually
selected (here, "Gujarat › Khavda").

**Actual:** The user holds TWO (or more) place entries for that role — the intended one
("Gujarat › Khavda") AND a stray, shallower one ("Gujarat" alone, cluster-only) — confirmed via
"Roles Held" in the User Assignments modal after Save. The extra entry silently grants broader
access than intended (in this case, the equivalent of unrestricted cluster-wide visibility,
identical in effect to a dedicated Cluster Admin grant, layered on top of the intended Site-level
one).

**Notes for reproduction / severity:**
- Confirmed **not deterministic by code path** — our own automation reached this via two
  different helper functions on different attempts (a single combined Cluster+Site fill, and a
  batched multi-place fill) and got inconsistent results (one single-item case produced 2 entries,
  another single-item case with the same shape produced only 1) — consistent with a timing/race
  condition in the app's own place-card staging, not something tied to a specific UI sequence our
  own code controls.
- Confirmed via direct "Roles Held" inspection, not inferred from report behavior — this is what
  originally surfaced it: a Management User test account's RFI status report Total Count matched
  a Cluster Admin account's count exactly, which led to finding the stray cluster-wide entry.
- Workaround in our own automation: after any multi-level grant, re-open "Roles Held" and verify
  ONLY the intended place is present before relying on that user's scope in a test; remove any
  stray shallower entries (`UserAssignmentsPage.openHeldPlace()` + `removeFromPlace()` +
  `save()` — note `removeFromPlace()` only STAGES the removal, `save()` is what commits it, easy
  to miss).

**Found:** 2026-12-02, while building Reports module role-wise automation
(`docs/reports-module-automation.md`). App owner confirmed this is an app-side bug, not an
automation artifact.
