# Bug report: an Inactive user can be granted a Pulse role in User Assignments

**Written for:** the DRS / User Management dev team.

**Found:** 2026-11-24, on `drs-dev` (auth-mgmt-dev), granting via User Management →
Pulse → User Assignments, re-verifying spec 71 after the TPIA/TA vendor-role-grant
and Pulse-dashboard-429 fixes.

**Severity:** Violates a confirmed business rule (app owner, 2026-10-31: "an
Inactive user is not offered for mapping"). An Inactive user should never be
grantable a Pulse role/place, but the per-user modal (introduced in the
2026-11-23 User Assignments rework) currently allows it.

---

## Summary

Search an Inactive user by email in User Assignments, open their row, pick a
role, fill a place, and Save: the grant succeeds (`200`-class response, no
client-side refusal), and the place card is saved under "Roles held" exactly
as it would be for an Active user.

## Repro steps

1. Create (or use an existing) user with Status **Inactive** (e.g. an AGEL
   Execution Engineer).
2. Confirm their Status is Inactive under Users (filter: Inactive).
3. Go to Pulse → User Assignments, search the user by email - **their row is
   listed and clickable, same as an Active user's**.
4. Open their row, pick a role (e.g. Execution Engineer), fill a place
   (Cluster → Site → Work location), Save.

**Expected (app owner, 2026-10-31):** the Inactive user should not be
offered/mappable at all - either absent from the User Assignments list, or
refused when a grant is attempted.

**Actual:** the grant succeeds. The place card appears under "Roles held" on
reopening the user, identical to an Active user's.

## Evidence (drs-dev, 2026-11-24)

User `AGELuserEEwub263@adani.com` (AGEL, Execution Engineer, Status Inactive,
created by spec 71's own ground). Reproduced twice:
- First attempt: the grant succeeded; the spec's own undo step (remove +
  Save) had a client-side bug of its own (fixed in the test, not the app) and
  left the mapping in place.
- Second attempt, from a confirmed clean (unmapped) starting state: the grant
  succeeded again, identically, confirming this is not an artifact of the
  leftover state from the first attempt.

## Impact on the automated suite

`tests/specs/59_drs_wam_inactive_user_not_offered.spec.js` now fails as
designed - it's the documented regression test for this exact rule, and it is
being kept failing (not skipped or adjusted) until this is fixed, the same
pattern already used for the S05b and Admin/Super-Admin-dropdown gaps. The
spec resets the user to unmapped at the start of every run (regardless of
whether a prior run's cleanup succeeded), so each run tests the rule fresh.
