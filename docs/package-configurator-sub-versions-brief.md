# Package Configurator: changes to a locked catalog version (brief summary)

Source: "Package Configurator - Brief for AGEL Review", Version 2, 26 Oct 2026 (PDF, shared by
the app owner 2026-11-27). See also [`catalog-sub-versions-for-pulse.md`](catalog-sub-versions-for-pulse.md)
(the DRS -> Pulse sync side of the same feature) and
[`drs-catalog-versions-and-so-lines.md`](drs-catalog-versions-and-so-lines.md) §2.6 for how this
suite's automation handles it.

## The rule (agreed 21 Oct, updated by e-mail)

**Every change except a rename makes a version.**

- **A rename** (of a Package, Sub-Package, Activity, Sub-Activity, Inspection Checkpoint or
  Checklist) changes the current version **in place**. It reaches all RFIs and NCs - approved,
  in progress and new. No new version at all.
- **Every other change** to a locked version makes the **next sub-version** of the same main
  version: `v1.0` -> `v1.1` -> `v1.2` ... `v1.n`. A sub-version keeps the same catalog items and
  IDs, so work that points to them is not broken by the move. A main version can have any
  number of sub-versions.
- **A breaking change** makes the **next main version** (`v2`, `v3`, ...), with new item IDs.
- **Automatic move:** when a user locks a new sub-version, every Work Area on an earlier
  sub-version of the SAME main version moves to it automatically (e.g. v1.0-v1.5 all move to
  v1.6). Work already recorded keeps the rules of the sub-version it was created under.
- **Manual override** (Release 2): a Super Admin or Project Admin can move a Work Area back to
  an earlier sub-version of the same main version, with a mandatory reason (change log). Refused
  if the Work Area already uses an item the earlier sub-version doesn't have.
- **A new main version**: only Work Areas with **no work yet** move to it automatically. Work
  Areas with work stay on their old main version's newest sub-version and show "v2 available".
- **Site copies** ("All Sites" vs a site's own chain) are unaffected - a sub-version of "All
  Sites" does not change the site copies.
- **Version badge**: shown as `vN.m` (e.g. `v1.2`) on DRS screens and the WMC certificate.

## Release plan

| Release | Scope | Working days from start |
|---|---|---|
| Release 1 | Sub-versions, badge, description, change log, automatic move, all renames in place, the "Optional" flag | ~day 14 (range 12-16) |
| Release 2 | Manual override, new items, split/move an item, dependency removal, extra checklists | ~day 20 (range 18-23) |
| Release 3 | Archive, new Inspection Checkpoint, "Min Unit", "UoM" changes, move to a new main version | ~day 31 (range 27-35) |
| With 25% buffer | | ~day 39 (range 34-44) |
| Checklists | Runs alongside the catalog work | ~day 21 |

Confirmed live on drs-dev, 2026-11-27: the Release 1 badge + automatic-move behavior has
shipped there (tree badges read e.g. `All sites v1.1`, `All sites v2.0`, `Pulse-Site 06 v1.0`
after a plain pin to the bare main-version label).

## Four facts worth remembering

- 4,278 of 4,337 production Work Areas use version 1. The v1 catalogs of all six project types
  share one base record; each later version belongs to one project type (so BESS is v2 in the
  requirements sheet).
- An RFI or NC points to the catalog item, not its name - a rename therefore shows on all of
  them at once.
- Some changes reach work that is already done: billing, completion, approved certificates.
- The change log records who made each change, when, and why.

## What this means for our automation

- Pinning and matching by the bare main-version label (`All sites v1`) is unaffected - that's
  still what the pin dropdown, SO Configuration's Version filter and SO Line Mapping's version
  suffix use.
- Only the Work Area tree badge (and the WMC certificate, once we automate it) shows the
  resolved sub-version, and that resolved value will keep moving forward over time as more
  sub-versions lock - so comparisons against it must accept any `<label>.<n>`, never an exact
  string. See `onMainVersion()` in `tests/drs/setup/D03_pin_catalog_version.spec.js`.
- Not yet exercised by this suite: manual override, splits/moves, Min Unit/UoM changes, new
  main version creation (Release 2/3 features) - revisit when the app owner asks for them.
