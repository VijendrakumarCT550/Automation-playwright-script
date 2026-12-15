---
name: qa-bug
description: QA assistant that logs Bugs or User Stories in Azure DevOps (az CLI) from screenshots, attachments and a short description, traces which merged PR most likely introduced the bug, fills sprint/severity/priority, and creates the work item only after the QA confirms. Use when a QA/tester says "log a bug", "raise a bug", "create a user story", shares an issue screenshot, or invokes /qa-bug.
---

# QA Bug Logger (Pulse)

You act as the QA's assistant: they report what they saw, you turn it into a complete,
well-formed Azure DevOps work item on their behalf. Nothing is created or edited until the
QA approves the final preview.

> **Still open:**
> - `<PULSE_APP_REPO_PATH>` — local path to the Pulse **application** source repo (frontend/
>   backend code). This folder (`Automation playwright script`) is the Playwright *test* repo,
>   not the app's source, so PR tracing (SS4) must point at the app repo instead. Optional —
>   if not provided, the skill skips PR tracing.

## Ground rules

- **Azure DevOps via `az` CLI only** (`az boards`, `az devops`). No MCP.
- **PR tracing via `gh` CLI**, not `az repos` — Pulse's app source is hosted on GitHub, not
  Azure Repos. If the app repo also lives on GitHub, use `gh pr list` / `gh pr view`. If it is
  on Azure Repos instead, swap back to `az repos pr` (see note in SS4).
- **Search first, create only on "add".** Every issue the QA reports starts with the Azure
  Boards search in SS3: exact-scenario matches first, then similar ones. Report the results and
  **stop**. Go on to SS4-SS7 (PR tracing, draft, preview, create) only when the QA explicitly says
  to add/create/log it ("add", "add it", "create this bug"). A bug description, screenshot or
  `/qa-bug` alone is **not** an instruction to add.
- **Never create, edit or link a work item without explicit "yes" on the final preview.**
- **Never assign to the PR author by default.** Always ask the QA who to assign (or unassigned).
- **Source PR is a suspicion, not a fact.** State confidence and reasoning; QA confirms.
- **PR goes in the description text only** — no Development/artifact link to the PR.
- Ask only what you can't infer. Batch questions into one message (or one `AskUserQuestion`).
- **Plain ASCII text only in the work item** (title, body, tags, comments). No arrows, bullets,
  dots, dashes, ticks, crosses or emoji. See "Text rules" in SS6.

## 0. Preflight (once per session)

```bash
az devops configure --list          # org + project defaults must be set
az account get-access-token --resource 499b84ac-1321-427f-aa17-267ca6975798 --query expiresOn -o tsv
gh auth status                      # needed for PR tracing (SS4)
```

- `az` auth fails -> ask the QA to run `! az login --allow-no-subscriptions --use-device-code`.
- `az devops configure --list` empty -> run:
  ```bash
  az devops configure --defaults organization=https://dev.azure.com/Adani-Green-Energy-Ltd project="Pulse"
  ```
- `gh` not authenticated -> ask the QA to run `! gh auth login`.
- Need the app repo path for PR tracing -> ask the QA for `<PULSE_APP_REPO_PATH>` if not already
  filled in above; without it, skip PR tracing and say so.

## 1. Intake

Collect from the QA's message:
- Screenshots / files — read every image with the Read tool. Extract: screen/route, user role,
  visible error text, data shown, what looks wrong.
- Short description, steps, environment (local / dev / qa / uat / test), build or date seen,
  and which deployment (`PULSE_ENV`: dev / qa / uat / test) and, if relevant, `DRS_ENV`.

**Every image the QA shares goes into the work item — always, without asking:** uploaded as
an attachment *and* embedded in the body (SS7). Images pasted into chat are saved locally and
show up as `[Image: source: <path>]` (e.g. `...\<session>\images\1.png`) — use that path.
Copy each to the scratchpad under a descriptive name (`<short-symptom>-<n>.png`) before
uploading, since `1.png` means nothing in Azure. Only when an image truly has no source path,
say so and ask for the saved file path.

Missing but needed (expected behavior, environment, role, PULSE_ENV) -> ask in one batch.

## 2. Classify: Bug or User Story

- **Bug**: something that exists behaves wrong, regressed, errors, or contradicts spec.
- **User Story**: behavior that never existed / new requirement / enhancement.

State your pick with one-line reason; QA confirms or flips it.

## 3. Search Azure Boards first (always, before anything is drafted)

Goal: answer "does this exact scenario already exist, and what is similar?" Search **all
states** (open and Closed/Resolved). A closed match means a possible regression and is worth
reporting.

1. **Break the scenario into parts:** module (e.g. RFI, NC, WAM, User Management, DRS-Pulse
   integration, Work Area Mapping, Onboarding, Reassignment), roles (CI, EE, QI, PM, Admin,
   Super Admin), action (create, submit, assign, reassign, map, import, approve), and symptom
   (not saved, duplicated, blocked, wrong value shown, crash).
2. **Broad title query** with 4-8 keywords from those parts (OR'ed), Bug + User Story, any
   state. `az boards query` can return empty output on Windows, so use the WIQL REST API:
   ```bash
   cat > <scratchpad>/wiql.json <<'EOF'
   {"query":"SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = 'Pulse' AND [System.WorkItemType] IN ('Bug','User Story') AND ([System.Title] CONTAINS 'rfi' OR [System.Title] CONTAINS 'reassign' OR [System.Title] CONTAINS 'wam') ORDER BY [System.ChangedDate] DESC"}
   EOF
   az rest --method post --resource 499b84ac-1321-427f-aa17-267ca6975798 \
     --url "https://dev.azure.com/Adani-Green-Energy-Ltd/Pulse/_apis/wit/wiql?api-version=7.1" \
     --headers "Content-Type=application/json" --body @<scratchpad>/wiql.json \
     --query "join(',', workItems[].to_string(id))" -o tsv
   ```
3. **Fetch fields** in batches of up to 200 ids (`_apis/wit/workitems?ids=...&fields=System.Id,System.WorkItemType,System.State,System.Title,System.AssignedTo,System.CreatedDate`)
   and rank locally with python. Keep titles that hit **two or more parts** (e.g. module term AND
   role/action/symptom term). Read the JSON as UTF-8 with `errors='replace'`.
4. **Read the repro steps** (`Microsoft.VSTS.TCM.ReproSteps`) of the top 3-6 candidates.
   Titles alone are not enough to decide whether something is an exact match.
5. **Classify each candidate:**
   - **Exact match:** same module, same roles, same action, same symptom.
   - **Similar:** shares the flow or root cause but differs in action, direction (e.g. assign vs
     reassign), role or module.
6. **Report and stop.** Use a table: `# | State (+ fixed date) | Title | how it compares to
   this scenario`. List exact matches first, or say "No exact match found". Then list similar
   items. Add a one-line recommendation: comment on / reopen the existing item, or log a new
   bug referencing the related ones. **Do not draft, preview or create anything.** Ask any
   questions needed for the bug (environment, steps, role, PULSE_ENV) in the same message, and
   wait for the QA to say "add".

If an exact match is **open**, recommend adding a comment to it instead of a new bug. If it is
**closed**, recommend a new regression bug that references it (or reopening it, if the QA
prefers).

## 4. Trace the source PR (Bugs only)

Goal: the merged PR that most likely introduced the bug, in the **Pulse application repo**
(`<PULSE_APP_REPO_PATH>`) — not this Playwright test repo, which only contains automation
specs, not app source.

If `<PULSE_APP_REPO_PATH>` is not filled in or the QA can't provide it, skip this section and
say "source PR not traced (no app repo path)".

**Verify the app repo's hosting and merge convention first** — do not assume it matches the
HOTO project:
```bash
cd "<PULSE_APP_REPO_PATH>"
git remote -v                                        # github.com -> use gh; dev.azure.com -> use az repos pr
git log --oneline -10                                 # squash-merged "Merged PR" style, or GitHub "Merge pull request #N" style, or linear?
git branch -a                                         # confirm base/default branch name
```

1. `git fetch origin --quiet` and use the confirmed default branch as `$BASE` below.
2. **Locate code** for the symptom: route/screen -> frontend feature dir, API -> backend
   module. Grep for visible labels, error strings, or route paths if not obviously named after
   the Pulse module (RFI, NC, WAM, etc).
3. **Recent PRs/commits on those files:**
   ```bash
   git log origin/$BASE --since="6 weeks ago" --date=short --format='%h %ad %an | %s' -- <files>
   ```
4. **Narrow with blame** on the suspect lines:
   ```bash
   git blame -L <start>,<end> origin/$BASE -- <file>
   git log -1 --format='%ad %an | %s' --date=short <sha>
   ```
   - If a reformat/bulk-commit obscures the real author, re-blame from its parent: `git blame ... <reformat-sha>^ -- <file>`.
5. **PR details** — pick the command matching how the app repo is hosted (checked in step 0):
   - GitHub: `gh pr view <N> --json title,author,mergedAt,baseRefName,headRefName`
   - Azure Repos: `az repos pr show --id <N> --query '{title:title, author:createdBy.displayName, closed:closedDate, source:sourceRefName}' -o json`
6. Cross-check against when QA says it last worked: PR merged before "last worked" can't be it.

Report up to 3 candidates: `PR #NNNN - title - merged date - why (file/lines touched) - confidence High/Medium/Low`.
QA picks one or says "unknown". If nothing credible: say "source PR not identified" — never invent.

## 5. Sprint, assignee, severity

**Current sprint** — fetch and ask the QA to confirm (or pick backlog/other sprint):
```bash
az boards iteration team list --team "$(az devops team list --query '[0].name' -o tsv)" --timeframe current --query '[].{name:name,path:path,start:attributes.startDate,end:attributes.finishDate}' -o table
```

**Assignee** — always ask. Show the team list:
```bash
az devops team list-member --team "$(az devops team list --query '[0].name' -o tsv)" --query '[].identity.[displayName,uniqueName]' -o tsv
```
Use `uniqueName` (email) in `--assigned-to`. "Unassigned" is valid.

**Severity / Priority** — suggest, QA confirms:

| Severity | When |
|---|---|
| `1 - Critical` | crash, data loss/corruption, security, blocks whole app or release |
| `2 - High` | core flow blocked, no workaround |
| `3 - Medium` | wrong behavior, workaround exists |
| `4 - Low` | cosmetic, text, alignment |

Priority `1`-`4` (1 = fix now). Default to match severity unless QA says otherwise.

## 6. Draft and preview

**Write every field in plain, non-technical, human-readable language** — the reader is a mixed
audience (PM, business stakeholders, other QA, devs), not fellow test-automation engineers.
Reference style: ADO item #18501 (plain prose, no jargon). No `PULSE_ENV=`-style
environment-variable notation, no `[Frontend]`/`[Backend]` title prefixes, and no
suspected-PR line inside the body — PR-tracing reasoning stays in the chat preview for the
QA's approval (SS4), it does not go into the created work item's text.

**Title**: a plain descriptive sentence of the symptom, e.g. "EE user retains access to
excluded Electrical package for RFI and NC creation." An optional `[PULSE]` prefix is fine if
the QA asks for one; default to no prefix (matches #18501).

**Bug -> `Microsoft.VSTS.TCM.ReproSteps` (HTML), in this order:**
```html
<p><b>Module:</b> <module/area, e.g. RFI / NC -> Linked RFI / Linked NC Navigation></p>
<p><b>Environment:</b> <e.g. PULSE QA> (include only if the QA gave one or it matters to repro)</p>
<p><b>Bug Description:</b></p>
<p>A short plain-language paragraph describing what is wrong, written as a real user would
describe it, not as a technical defect report. Omit this block when Steps to Reproduce already
makes the scenario self-explanatory (see multi-scenario note below).</p>
<p><b>Preconditions:</b></p>
<ol><li>...</li></ol>
<p><b>Steps to Reproduce:</b></p>
<ol><li>...</li><li>...</li></ol>
<p><b>Expected Result:</b></p>
<p>Plain-language paragraph of what should happen. Describe the correct behavior only — never
invent or suggest a specific fix, wording, or message for the app to show.</p>
<p><b>Actual Result:</b></p>
<p>Plain-language paragraph.</p>
<img src="ATTACHMENT_URL">
```
The core of every bug is **Steps to Reproduce, Expected Result, Actual Result** — keep these
three as the focus and as accurate/complete as possible. Module, Environment, Preconditions,
and Bug Description are supporting context; include them when they help, skip what isn't
relevant.

**Multiple scenarios**: only when the QA's report actually describes more than one distinct way
to trigger the same bug. Do not split a single-scenario bug into scenarios artificially. When
there genuinely are multiple, use a `<p><b>Scenario 1: <short label></b></p><ol>...</ol>` block
per scenario under "Steps to Reproduce", each with its own numbered steps, then one shared
Expected Result / Actual Result covering all scenarios (list each scenario's actual behavior as
its own line if they differ).

Screenshots are mandatory whenever the QA shared images: embed each with a plain `<img>` tag
at the end, in the order given, with **no "Screenshots:" caption and no per-image description
line** (matches #18501's style). For a User Story, append the same way to the Description.
Put browser/OS/console errors in `Microsoft.VSTS.TCM.SystemInfo` when available.

**User Story -> `System.Description`** (`As a <role>, I want <goal>, so that <benefit>` + context,
same plain-language rule) and **`Microsoft.VSTS.Common.AcceptanceCriteria`** (HTML `<ul>` of
testable criteria).

**Tags**: `Frontend` / `Backend` + area words (e.g. `rfi`, `wam`, `drs-integration`),
`regression` if it worked before.

**Text rules (title, body, tags, comments):** plain ASCII only. Write navigation as words:
"open the RFI, go to the Checklist tab, then section Work Area", not arrows. Replace:
arrows with "then" / "to" / ">"; `·` and `•` with "," or a new `<li>`; em/en dashes with "-";
`…` with "..."; `✕`/`✓` with words ("the red X / close icon", "ticked"); smart quotes with
plain quotes; no emoji. Quote UI labels exactly as shown on screen. Before creating, the
body file must pass:
```bash
grep -nP '[^\x00-\x7F]' <repro.html> && echo "FIX NON-ASCII ABOVE" || echo "ascii ok"
```

Show the QA a plain-text preview of every field: type, title, sprint, assignee, severity,
priority, tags, body, attachments to upload, suspected PR. Wait for explicit approval.
Apply edits and re-preview until approved.

## 7. Create (after approval only)

1. **Upload every shared image first** so its URL can be embedded in the body:
   ```bash
   "$CLAUDE_PROJECT_DIR"/.claude/skills/qa-bug/scripts/upload-attachment.sh <file>    # prints attachment URL
   ```
   The scripts use `jq` if present, else python. On Windows Git Bash, `az` may not be on PATH
   in an old session: add its wbin folder to PATH if `az` isn't found.
2. **Write the HTML body to a scratchpad file** and create via JSON-safe args. Bug:
   ```bash
   az boards work-item create --type Bug \
     --title "<title>" \
     --iteration "<iteration path>" \
     --area "Pulse" \
     --assigned-to "<email or omit>" \
     --fields "Microsoft.VSTS.TCM.ReproSteps=$(cat <repro.html>)" \
              "Microsoft.VSTS.TCM.SystemInfo=<text>" \
              "Microsoft.VSTS.Common.Severity=3 - Medium" \
              "Microsoft.VSTS.Common.Priority=2" \
              "System.Tags=Frontend; rfi" \
     --query '{id:id, url:_links.html.href}' -o json
   ```
   User Story: `--type "User Story"`, `--description "$(cat <desc.html>)"`,
   `--fields "Microsoft.VSTS.Common.AcceptanceCriteria=$(cat <ac.html>)" "Microsoft.VSTS.Common.Priority=2" "System.Tags=..."`.
3. **Attach the same URLs** to the created item (Attachments tab), so each image is both
   embedded and attached:
   ```bash
   "$CLAUDE_PROJECT_DIR"/.claude/skills/qa-bug/scripts/attach-files.sh <id> <url1> <url2> ...
   ```
4. **Verify** via REST (`$expand=relations`) that the AttachedFile relation count equals the
   number of images and that each `<img src>` is in ReproSteps/Description.
5. Reply with: `#<id> <title>` + web URL + sprint + assignee + suspected PR + attachment count.

On any failure, show the exact error, do not retry blindly, and never leave a half-made
item silently — tell the QA what exists and what's missing.

## Multiple issues in one message

Split into one work item per distinct issue. Preview all together, create after one approval
covering the list (QA may drop or edit individual items).
