# Bulk download of Approved RFIs/NCs (specs 84+)

New feature (app owner, 2026-11-24): a checkbox at the start of the Approved list
(desktop grid) and on the mobile card lets several Approved records be selected
(max 50 at a time) and downloaded. Offered to **every role**; delete (specs 76-82,
`tests/utils/request-delete.js`) stays Admin / Super Admin only. Covered by
`tests/specs/72_bulk_download_rfi_nc.spec.js` + `tests/utils/bulk-download.js`.

---

## 1. What's actually there (measured live, pulse-dev, 2026-11-24)

| | RFI | NC |
|---|---|---|
| Selection counter copy | "Selected N" / "Selected for download (N)" | "Download selected (N)" |
| Click the download control | Opens an **Ark UI menu**: "Merged PDF" / "Individual PDFs (zip)" | **Downloads immediately, no menu, no format choice** |
| Filename | `Approved_Checklists_<activity-or-"Mixed">_<timestamp>.pdf` / `...zip` | `NCs_<date>.pdf` |
| Delete control | Red trash icon, Admin/Super Admin only | Same |

**Confirmed by the app owner (2026-11-24): NC's single consolidated PDF, no
format menu, is the expected/intended behavior** - not a gap versus RFI's two
formats. The two record types are simply designed differently here.
`downloadSelected()` still returns `menuShown` so a spec can assert on
whichever shape applies, and spec 84 asserts NC's single-download behavior
directly rather than treating it as provisional.

---

## 2. Bugs found and fixed while building this (not re-opened by the feature itself)

### 2a. A reserved/frozen placeholder column broke every "find a row by its ID" helper

The new checkbox column pushed the RFI ID / NC ID column from `aria-colindex="1"`
to `"2"` **in multi-select mode** - already correctly handled by
`request-delete.js`'s `selectableRow` (matches by visible text, not position).

But a SEPARATE, bigger issue surfaced during this work: on screens with **no
checkbox UI at all** (e.g. "NC Pending with me"), `aria-colindex="1"` is STILL
occupied - by an empty, frozen (`rdg-cell-frozen`) placeholder cell with no
content. Confirmed by inspecting the live DOM (app owner, via browser DevTools):

```html
<div role="gridcell" aria-colindex="1" ... class="rdg-cell ... rdg-cell-frozen ...">
</div>
```

Every helper that matched `[role="gridcell"][aria-colindex="1"]` to find a row
by its code was therefore matching an empty cell and finding nothing - looking
exactly like a timing/propagation delay (retries with reloads "fixed" nothing,
because there was nothing to fix). Fixed by matching the code against **any**
gridcell's exact text instead of a fixed column position, in:

- `tests/pages/RFIListPage.js` (`getRowByCode`, `listRowCodes`, `widenIdColumnIfTruncated`)
- `tests/pages/NCListPage.js` (same three)
- `tests/pages/ReassignPage.js` (`getRowById`, `getRowId`)
- `tests/utils/rfi-nav.js` / `tests/utils/nc-nav.js` (their own diagnostic-only scans)
- `tests/utils/linked-nc-flow.js` (`openRfiRow`)

This was mistaken for a "CI can't see a just-created NC" timing bug for a
while (three separate failures today) before the DevTools inspection settled
it. Lesson: when a *visually present, human-visible* row can't be matched by
automation, check column identity before assuming propagation lag.

### 2b. An NC needs the CREATING QI's approval too, not just EE's, to actually close

Spec 61 already established this ("the creating QI closes both NCs"), but it
was missed when building spec 84's own NC setup: CI responds, EE approves, and
then **the creating QI must also approve** before the NC is actually
"Approved" - without that last step the NC sits indefinitely pending with the
QI, which looks exactly like a list-indexing delay (the NC genuinely never
appears in the Approved list, because it genuinely isn't approved yet). Caught
live by the app owner watching the run and spotting it still pending with QI.

### 2c. The Approved list is NOT sorted newest-first the way "Pending with me" is

A just-approved record can sit well past the first several hundred rows of a
1500+-row Approved list. `tickRows()` in `bulk-download.js` uses
`request-delete.js`'s `selectableRow` with a much larger scroll-pass budget
(200, vs the delete specs' default 40) to reach it - NOT `listPage`'s own
`scrollToRowByCode`, which jumps straight to `scrollTop = scrollHeight` each
pass and skips straight past a row in the middle of the list without ever
rendering it.

---

## 3. Files

| File | Role |
|---|---|
| `tests/specs/72_bulk_download_rfi_nc.spec.js` | The spec: creates+approves 2 RFIs and 2 NCs, then checks Admin bulk download (both RFI formats, NC's single download) and that a non-admin (CI) gets download but not delete |
| `tests/utils/bulk-download.js` | `tickRows`, `downloadSelected`, `readSelectedCount` |
| `tests/specs/inspection/00_inspect_bulk_download_and_list_columns.spec.js` | Read-only: checkbox column, headers, role-based download/delete visibility |
| `tests/specs/inspection/00_inspect_bulk_download_modal.spec.js` | Read-only: the download menu's contents |
| `tests/specs/inspection/00_inspect_bulk_download_files.spec.js` | Triggers both RFI formats for real, inspects the downloaded files |
| `tests/specs/inspection/00_inspect_nc_download_menu.spec.js` | Confirmed NC has no format menu (see §1) |
