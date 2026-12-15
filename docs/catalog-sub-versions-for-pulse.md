DRS → Pulse · status of 19 Nov 2026

# Changes to a locked catalog version: what Pulse needs to know

DRS can now change a locked catalog version without a new main version. Each change locks as a sub-version: v1.0, v1.1, v1.2 and so on. Every item keeps its ID. This page tells the Pulse team what reaches the Pulse sync, and what Pulse may need to adapt.

Source: shared by the app owner 2026-11-27 (DRS design note on sub-versions of a locked catalog version, feature AB#18239. Contact: Jatin Yarehalli). See also [`package-configurator-sub-versions-brief.md`](package-configurator-sub-versions-brief.md) (the AGEL review brief, same feature) and [`drs-catalog-versions-and-so-lines.md`](drs-catalog-versions-and-so-lines.md) §2.6 for how this suite's automation handles it.

## Where the build is

Done

Before Release 1

- A new Inspection Checkpoint always gets a new ID. Before, a new checkpoint with the serial of a deleted one took the old ID, and the old RFIs moved to it. Other records, mappings included, are not affected. When you map something again after a delete, DRS still brings back the same record.
- Every write that Pulse can see sets `UPDATED_AT`.

Built, waiting for code review

Release 1, slices 3 to 12

- Open, lock and discard a change on a locked version.
- The change log, with a description for each version.
- Renames in place.
- The "Optional" setting of a checkpoint.
- Work areas move to the new sub-version at the lock.
- DRS screens and the WMC certificate show vN.m.

Not started

Release 1, slice 13

- Test on UAT, after the code review and the merge.

None of the Release 1 work is on dev, UAT or production yet (per this note's own date of 19 Nov 2026 - confirmed live on drs-dev 2026-11-27 that the badge/automatic-move behavior has since shipped there).

## Release 1: the Pulse interface does not change

Pulse reads the same `/drs-api` projections, with the same columns. The new columns (`VALID_FROM_SUB`, `SOURCE_ROW_ID` and `SUB_VERSION`) are excluded from every projection that Pulse reads. The live catalog rows always hold the newest locked sub-version. Pulse finds each change by `UPDATED_AT`, as today.

The data behind the projections behaves differently in the ways below.

| Change in DRS | What Pulse receives | What Pulse may need to do |
| --- | --- | --- |
| A locked version changes through a sub-version | Updated rows with the same ID, the same `VERSION` and a new `UPDATED_AT`. | Accept updates to rows of a locked version. Do not treat a locked version as frozen. |
| A rename of a Sub-Package, Activity, Sub-Activity or Inspection Checkpoint (name and description) | The same ID with the new name and a new `UPDATED_AT`. A rename does not make a sub-version. | DRS rule: the new name shows on every RFI and NC, old and new. If Pulse stores a copy of the name on an RFI or NC, refresh it, or read the name from the catalog. |
| The "Optional" setting of a checkpoint changes | The same ID with the new `OPTIONAL` value. This makes the next sub-version. | Apply the new value. DRS does not use this setting, so DRS completion and billing do not change. |
| An item is added in a change | A new row with a new ID, in the same `VERSION`. | Nothing new. Treat it as a new item. |
| An item is removed in a change | The live row is deleted. Pulse gets no signal, because the sync never deletes. | Pulse keeps the old item until Release 2. Tell us if this is a problem before Release 2. DRS refuses to remove an item that work allocations, WMC scopes or service orders still use. |
| A change is open (not locked yet) | The open change is a hidden draft copy with its own draft `VERSION`. The checkpoint, dependency and checklist projections hide draft rows. The `SubPackages`, `Activities` and `SubActivities` projections do not filter drafts. | Ignore rows whose `VERSION` is not a locked version. Pulse already needs this rule for normal drafts. |
| A change locks, and the work areas of that version move to it | Every work area of that project type on that version gets a new `UPDATED_AT`. The fields that Pulse reads do not change. One lock can be thousands of work areas. | Expect the work areas of one project type again in one sync run. Nothing else to do in Release 1. |
| A user maps a work area to a service order line in DRS (the work-area mapping screen) | The new `AreaWorkMappings` row now carries the `VERSION` of its work area. Before, a row from this screen had no `VERSION`. Rows from the Pulse completion sync already had one. Rows made before the release keep no `VERSION`. | If Pulse reads `VERSION` on `AreaWorkMappings`, expect it to be set on new rows from DRS too. A row with no `VERSION` stays possible for older data and for an unpinned work area. |
| A user creates a work area again with the name of a deleted one, under the same parent | DRS brings back the deleted record, with its old ID, as before. New: the catalog version that the user chooses is now applied to it. Before, DRS dropped the choice. If the old record already had a different version, DRS refuses the save and shows the reason. | A `DesignElements` row that comes back can now also carry a new `VERSION`. Treat it as an update of the same work area. |
| A new main version locks | Every row of the new version gets a new `UPDATED_AT`. | Expect the whole new version in one sync run. |

**Version numbers**

Pulse keeps reading the main version in `VERSION`. DRS shows vN.m on its own screens and on the WMC certificate, for example "Solar · All sites v1.2". In Release 1, Pulse does not see the sub-version number.

## Release 2: a feed of each sub-version

Release 2 starts with a short design session with the Pulse team. The plan is:

- New read-only projections: `CatalogSubVersions`, plus one "states" projection for each of the six catalog tables. Each row carries `ID`, `VERSION`, `VALID_FROM_SUB`, `VALID_TO_SUB` and `UPDATED_AT`.
- `SUB_VERSION` on `DesignElements`, `ServiceOrderBlocks` and `AreaWorkMappings`.
- For a work area, Pulse shows the rows of its `VERSION` whose sub-version range contains its `SUB_VERSION`.
- Pulse saves the sub-version on each RFI and NC.
- A removed item reaches Pulse as a history row with a `VALID_TO_SUB`. This closes the gap of the sync that never deletes.

The existing projections do not change.

## Questions for the Pulse team

1. Does the Pulse sync apply an update to a row of a locked version? Some code can assume that a locked version never changes.
2. Does Pulse store the checkpoint or activity name on an RFI or NC? If yes, how does an old RFI get the new name?
3. Does Pulse ignore rows of a draft version in `SubPackages`, `Activities` and `SubActivities`?
4. Does Pulse read `VERSION` on `AreaWorkMappings`? From Release 1, new rows from the DRS mapping screen carry it.
5. Until Release 2, Pulse keeps an item that DRS removed in a change. Is that acceptable?
6. When can we hold the Release 2 design session?
