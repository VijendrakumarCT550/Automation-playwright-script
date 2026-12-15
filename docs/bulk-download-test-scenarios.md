# Approved RFI checklist report and NC bulk download: test scenarios

Source: app owner, 2026-11-05.

## The feature

Users can select several approved records on a list and download their reports in
one go.

| | RFI | NC |
|---|-----|----|
| Formats | ZIP of individual PDFs, or one consolidated PDF | Consolidated PDF only |
| Where | Approved RFI list | Approved NC list only |
| Maximum selection | 50 records | 50 records |

Status: scenarios recorded, no spec written yet. When specs are built they follow
the golden rule in `CLAUDE.md` (`tests/specs/` first, positive path by default;
negatives only when the user asks).

## A. RFI bulk download

Scenario A: bulk download of selected RFI checklist reports as a ZIP (individual PDFs).
Scenario B: bulk download of selected RFI checklist reports as a single consolidated PDF.

Every scenario below applies to both formats.

| # | Scenario | Expected behaviour |
|---|----------|--------------------|
| RB1 | Availability across roles | Bulk download is available to all roles, in both formats (ZIP of individual PDFs and consolidated PDF). |
| RB2 | Download with filters | Bulk download works when any available filter is applied and records are then selected. Only records that match the filters and are selected end up in the download. |
| RB3 | Selected records only | Only explicitly selected records are included. Selecting and deselecting updates the download selection correctly. |
| RB4 | Maximum selection | If more than 50 records are selected, the system shows an appropriate validation message and prevents the download. |
| RB5 | Selection count | The displayed count matches the number of currently selected records and updates on every select and deselect. |
| RB6 | Mobile view | RB1 to RB5, both formats, work in mobile view across all applicable roles. |

## B. NC bulk download (consolidated PDF only)

| # | Scenario | Expected behaviour |
|---|----------|--------------------|
| NB1 | Availability by NC status | Bulk download is available only for Approved NCs. The option is not available under the Pending with Others (PWO) or Pending with Me (PWM) tiles, for roles that have those tiles. |
| NB2 | Availability across roles | All roles can download approved NC records as a consolidated PDF. |
| NB3 | Download with filters | With filters applied, only the filtered records that the user selected are in the consolidated PDF. |
| NB4 | Selected records only | Only selected NC records are in the PDF. Selecting and deselecting updates the download selection correctly. |
| NB5 | Maximum selection | If more than 50 NC records are selected, the system shows an appropriate validation message and prevents the download. |
| NB6 | Selection count | The displayed count matches the number of selected NC records and updates on every select and deselect. |
| NB7 | Mobile view | The applicable NC scenarios (filtering, selection, selection count, maximum selection) work in mobile view. |

## Notes for building the specs

- **Ground for the 50-record limit (RB4, NB5):** selecting more than 50 needs more
  than 50 approved records of each kind. Spec 74 seeds only a few approved records
  per kind, and bulk creation of that many approved records costs ground
  permanently (see spec 39 for NC bulk create). Agree where the volume comes from
  before building: an existing large pool, or bulk-created data.
- **Checking the download content:** a ZIP can be opened and its PDFs counted. For
  the consolidated PDF, page or record count is the check. Filename and size alone
  (as in spec 75) are not enough to prove which records are inside, so decide how
  far to verify content.
- **Spec 75 overlap:** spec 75 already checks the single-record download from the
  row's download icon (desktop) and the card's download button (mobile). Bulk
  download is a separate spec, not an extension of that one.
- **Roles and sessions:** "all roles" means the hierarchy roles plus CI, EE, QI and
  CM. Spec 74's multi-role users cover them, but 74 is blocked until the WAM screen
  is final (see the memory note on the WAM screen rework).
