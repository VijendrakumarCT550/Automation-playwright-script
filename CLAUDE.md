# Project instructions

Read `docs/app-owner-decisions-and-conventions.md` at the start of a session: it
holds the app owner's business rules and working conventions for this suite.

## Golden rule: how a new feature or major change enters the suite (app owner, 2026-11-02)

Every new feature or major change goes through three tiers, in this order:

1. **`tests/specs/` (feature specs).** Explore first, so the setup and the page
   elements are proven, then write one spec per feature step. Each spec runs on its
   own and does one job. Example: `44_drs_user_creation` creates users in the
   defined name format, and `45_drs_user_assignments` maps the users spec 56
   created. When these specs work, the feature is ready to chain.
2. **`tests/smoke/` (smoke chain).** Add the proven feature to the smoke series, so
   the change is checked against the existing chain. Positive flow only.
3. **E2E specs (end to end).** Then add the feature to the end-to-end specs, for
   in-depth coverage.

This lets people run what they need in the time they have:
- **one feature only:** run its spec from `tests/specs/`;
- **the positive flow:** run smoke;
- **in depth:** run e2e.

**Negative test cases** go in `tests/specs/`, and only when the user asks for them.
By default a spec covers the positive path. DRS-side setup steps, such as user
creation and their WAM, stay positive-only, because test time belongs to Pulse.
