# Request deletion (RFI and NC): test scenarios

Source: app owner, 2026-11-05.

## The feature

A new feature lets an Admin delete a request (RFI or NC) in the UI. The record
disappears from the UI, but the backend does not remove it: it is hidden/archived
and can still be reached through the backend if required. The scenarios below
describe what must hold in the UI after a deletion.

Specs follow the golden rule in `CLAUDE.md` (`tests/specs/` first, positive path
by default; negatives only when the user asks). Users: the .env CI / EE / QI and
the .env Admin. Ground: RFIs on A-06c / BL07, NCs on A-06c / BL02 (app owner,
2026-11-05).

| Spec | Scenarios | Result (pulse-qa, 2026-11-05) |
|------|-----------|-------------------------------|
| `64_request_delete_visibility` | R1, N1 | 9/9 pass, 9.3 min |
| `65_rfi_delete` | R2, R3 | 5/5 pass, 4.9 min |
| `66_nc_delete_statuses` | N2 | 5/5 pass, 7.6 min |
| `67_rfi_delete_versions_work_sections` | R4 | 4/4 pass, 5.4 min |
| `68_rfi_delete_approved_dependency` | R5, R6 | 4/4 pass, 9.1 min |
| `69_nc_delete_unblocks_rfi` | N3 | 4/4 pass, 4.4 min |
| `70_rfi_nc_linked_delete` | L1, L2 | 3/3 pass, 3.7 min (run 2) |

What each of 79-82 does:

- **79 (R4):** P is rejected on Page 1 and resubmitted on another Work Section;
  Q is resubmitted under another Activity (Piling - Inverter, its own section);
  Z stays pending. The Admin deletes P and Q. Then an RFI is raised again on each
  of the four sections P and Q held across their versions, and Z's section stays
  refused ("not offered").
- **80 (R5, R6):** A (one version) and M (three versions: EE reject, QI reject,
  then approved) are approved and deleted, with B as the control. "Pile Cap" is
  refused on A's and M's sections and raised on B's. "Pile" is raised again on
  M's section.
- **81 (N3):** a Raised NC and a Sent for Rework NC, each on its own free BL07
  section (Piling - MMS), block the RFI there. After the Admin deletes both, an
  RFI is raised on each section.
- **82 (L1, L2):** two RFIs, each rejected by the QI with one linked NC. After
  R1 is deleted, its NC stays in the CI's queue and on the Admin list, and it
  opens. After NC2 is deleted, the CI resubmits R2. Spec 36 already proves the
  block while the NC is open.

App messages measured (pulse-qa, 2026-11-05):

- Dependency, after the prerequisite was deleted: "Validation Error / Missing an
  RFI for Dependent Inspection Point: Pre Pour Inspection - Pile of the
  Activity: Piling - MMS on the workSections R02-S05."
- Open NC on the section: "Validation Error / NC Has been raised for atleast one
  workSection, on the given Activity for Contractor."
- **The RFI code did not change on resubmit**, although P changed its Work Section
  and Q its Activity and Work Section (RFI-…-CIV-282 / -283 kept their codes).
  This differs from the earlier note that a Work Section change changes the code.

Shared helper: `tests/utils/request-delete.js`. Each spec raises its own records
and the Admin deletes exactly those; anything a failed run could not delete is
kept in `tests/fixtures/request-delete-leftovers.json` and deleted by the next
run's cleanup.

## RFI deletion scenarios

| # | Scenario | Expected behaviour |
|---|----------|--------------------|
| R1 | Delete button visibility | The Delete button is visible only to Admin users and is not accessible to any other role. |
| R2 | Removal from pending tiles | Once an RFI is deleted, it is removed from all relevant pending tiles across every role: CI, EE, QI and the Lead roles. |
| R3 | Work Section release | Deleting an RFI releases the Work Section it consumed, so the section is available for creating another RFI. |
| R4 | Work Section tracking across versions | The system tracks and releases only the Work Sections associated with the RFI being deleted. This covers every Work Section and activity-related change made across versions, particularly when the CI modifies the Work Section, Activity, Sub Activity or Inspection Checkpoint during resubmission. |
| R5 | Approved RFI deletion: checkpoint dependency | Deleting an approved RFI does not bypass the checkpoint dependency rule. The system prevents creating an RFI for the dependent next checkpoint and shows the appropriate validation error. |
| R6 | Deletion of an RFI with multiple versions | When an RFI with several versions is deleted, none of its previous versions affects the creation of a new RFI for the same details. All historical versions of the deleted RFI are excluded from duplicate and dependency validations, wherever applicable. |

## NC deletion scenarios

| # | Scenario | Expected behaviour |
|---|----------|--------------------|
| N1 | Delete button visibility | The Delete button is visible only to Admin users and is not accessible to any other role. |
| N2 | Deletion across NC statuses | Admin can delete an NC irrespective of its current status: Raised, Sent for Rework, Approved, In Review - EE, In Review - QI. |
| N3 | Unapproved NC deletion | Deleting an unapproved NC, whatever its status, does not prevent creating an RFI for the same details. The deleted NC no longer interferes with RFI creation validations. |

## RFI and NC linked deletion scenarios

| # | Scenario | Expected behaviour |
|---|----------|--------------------|
| L1 | RFI deletion with linked NC | Deleting an RFI that has one or more linked NCs does not automatically delete those NCs. The linked NC records remain available independently. |
| L2 | NC deletion with linked RFI | Deleting an NC linked to an RFI lets the CI proceed with the RFI's submission or resubmission, provided no other open NC is linked to that RFI. |

## Where the Delete control lives (pulse-qa, 2026-11-05)

Confirmed by the app owner's screenshots and the read-only inspection
`tests/specs/inspection/00_inspect_request_deletion.spec.js`, as Admin:

- **Desktop, single record:** a trash icon (`Delete`, `svg.lucide-trash-2`) in the
  row's Actions column, after the eye (view) and the replace (pending tiles) or
  download (approved tile) icon.
- **Desktop, multi-select:** a trash button above the grid, right of the total
  (`Select RFIs to delete`); it deletes the records selected in the grid.
- **Mobile:** a `Delete` button on the expanded card, between `Download PDF` /
  `Download` and `View`.
- **Confirmation dialog (RFI):** "Delete RFI — Delete <code>? Every version of it is
  deleted too. This cannot be undone from the app." with `Delete` and `Cancel`.
- **Confirmation dialog (NC):** "Delete NC — Delete <code>? Every version of it is
  deleted too. ..." (same shape).
- **Multi-select mode:** the top trash button adds a `Select` checkbox to each row
  and a `Select all` checkbox in the header, and shows "N of 50 selected" with
  `Delete N selected` and `Cancel` buttons (so 50 is the multi-delete limit too).
  Its dialog: "Delete RFIs — Delete N selected RFIs? Every version of each one is
  deleted too. ..." (`Delete NCs` for NC).
- The same controls are on all four lists checked: RFI and NC, Pending with others
  and Approved.
- The record page itself has no Delete control.
- **Measured while building 76-78:** NC statuses read `Raised`, `In-Review (EE)`,
  `In-Review (QI)`, `Sent for Rework`, `Approved` (RFI the same `In-Review (EE)`
  form). In multi-select mode the checkbox becomes the grid's first column, and
  the row checkbox is an Ark UI control (click `[data-part=control]`, not the
  hidden input). An empty mobile list shows "No RFIs found" / "No NCs found" and
  no total line.
- **Data note:** the .env CI (`CICRomdUser252`) had no RFI of its own on QA, so
  spec 76 raises its own records rather than reading existing ones.

## Notes for building the specs

- **Delete only what the spec created (app owner, 2026-11-05).** A spec deletes
  only records it raised itself in the same run, identified by code. Never delete
  pre-existing records, even ones that look like old test data.

- Several scenarios read the Work Section as ground that a deleted RFI gives back
  (R3, R4, R6). Specs that delete real records consume and release ground, so
  confirm the Work Area to use before running (see the ground rules in
  `docs/smoke-e2e-framework.md`).
- R5 and L2 build on the existing checkpoint-dependency and linked-NC work
  (`docs/rfi-checkpoint-types-and-review-scenarios.md`, specs 29/30 and 36-38).
- **Ground (app owner, 2026-11-05):** N3 runs its NCs on BL07 / Piling - MMS,
  because the NC must share the RFI's (activity, Work Section) to block it. Each
  run of 80 may leave two ("Pile Cap", section) pairs taken by its refused
  attempts.
- **Finding a linked NC:** read the CI's whole NC list and match the
  description (`findNcsByDescription`). linked-nc-flow's
  `ncCodesInPendingWithMe` reads only the rendered rows; in spec 82 run 1 it
  missed both new NCs. They were recovered by description and deleted.
- Nothing about the backend archive can be asserted from the UI; if archive
  verification is wanted, that needs a backend or API check, to be agreed first.
