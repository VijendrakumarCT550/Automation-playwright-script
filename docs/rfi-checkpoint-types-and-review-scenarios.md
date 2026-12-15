# RFI checkpoint types, "Inspection check not required", and the review

Source: the app owner, 2026-11-03, with screenshots of DRS Packages Configurator
and of RFI-A-06c-BL10-CIV-108 on pulse-qa. These are business rules, not test
results. The scenarios in §4 will become test cases when we build our own
catalog in DRS. They are not automated yet.

## 1. What DRS sets per checkpoint

In DRS Packages Configurator, each inspection point has:

| Setting | Values | What it changes in Pulse |
|---|---|---|
| **Type** | `question` / `report` | `report` adds a mandatory **Upload Documents \*** field for the CI. |
| **Checklist** bound to the checkpoint | none, or one or more | The bound checklist supplies the questions the CI answers. |
| **Optional** | on / off | On: the CI gets an **"Inspection check not required"** checkbox. |
| **Must be completed first** | other checkpoints | The dependency rule: a checkpoint cannot be raised until these are completed. |

Examples on the "All sites" catalog:
- **Pre Pour Inspection - Pile** (F.3.1.1): type `question`, Optional off. Only the questions.
- **Canopy Erection with Sheeting after grouting** (A2.1.5, IDT Civil - HT / LT
  Platform): type `report`, Optional on, checklist "Dimensional Assembly & Fitup
  Check Report and Inspection of Structural Alignment Work". Upload plus questions
  plus the checkbox.
- **Routine Testing** (Piling): type `report` with **no** checklist. Upload only,
  no questions.

## 2. What the CI gets (create and resubmit)

| Type | Checklist bound | Optional | CI's checklist page |
|---|---|---|---|
| `question` | yes | off | Questions (observation + photo per question). |
| `question` | yes | on | Questions **+ checkbox**. Ticked: the questions are disabled, and the CI submits with nothing filled. |
| `report` | no | off/on | **Upload Documents \*** only (at least one; mostly a PDF). No questions. |
| `report` | yes | off | Upload Documents \* **+** questions. |
| `report` | yes | on | Upload Documents \* + questions **+ checkbox**. Ticked: the questions (observations and their attachments) are disabled, and the CI submits with the document(s) only. |

Without the mandatory document, **Submit silently does nothing**. The only sign
is the red "At least one document is required" under the field.

## 3. What the EE and QI get (review)

The QI's review works the same as the EE's.

**A. The CI ticked "Inspection check not required"**
- The reviewer sees the ticked checkbox and **Select Inspection Status: OK
  (Approve) / Not OK (Reject)**. It is **not pre-filled** and is **mandatory**;
  the review cannot be submitted without it. OK approves. Not OK rejects (for
  example, the reviewer wants the questions answered).
- For each attached document: **Select Status: Ok / Not Ok**, **pre-filled to
  Ok**. The reviewer may change it to Not Ok.
- Type `question` with the box ticked has no documents, so the reviewer gets
  only the checkbox and the Inspection Status.
- Every **Not Ok** needs a **Remark \***.

**B. The CI did not tick it (questions answered)**
- This is a normal review. There is no Inspection Status control. The reviewer
  sees Ok / Not Ok for each question the CI answered and, for type `report`,
  each document's Select Status, pre-filled to Ok. Approve or reject as usual.

**After a reject (Not OK):** the RFI goes back to the CI, as a new version. The
CI may:
- untick the box and fill the questions (then the EE gets review B), or
- resubmit as is, adding or removing documents, or neither (the EE gets review A again).

The EE always reviews whatever the CI sent last.

**Dependencies:** an RFI approved through "Inspection check not required"
**counts as completed**. It unblocks the next checkpoint the same way a
fully answered one does.

## 4. Scenarios to turn into test cases (own catalog, later)

Build checkpoints in our own DRS catalog for each combination in §2, then:

| # | Scenario | Expected |
|---|---|---|
| S1 | `question` + checklist, Optional off | CI answers the questions, and the EE/QI do a normal review (B). No checkbox, no upload. |
| S2 | `question` + checklist, Optional on, box **not** ticked | Same as S1, but the checkbox is visible. |
| S3 | `question` + checklist, Optional on, box **ticked** | The questions are disabled, and the CI submits with nothing filled. The EE/QI see only the checkbox + Inspection Status (mandatory, not pre-filled). OK approves. |
| S4 | S3, EE selects **Not OK** | A Remark is required, and the RFI returns to the CI. The CI unticks and answers. The EE then gets review B. |
| S5 | `report`, no checklist | Only Upload Documents \*. Submit without a document does nothing (error shown). With a PDF it submits. The EE/QI see each document's Select Status, pre-filled to Ok. |
| S6 | `report` + checklist, Optional off | Upload \* + questions. Normal review (B) with the document status pre-filled to Ok. |
| S7 | `report` + checklist, Optional on, box ticked | The questions are disabled, and the CI submits with the document only. The EE/QI get Inspection Status (mandatory) + the document's Select Status (pre-filled Ok). |
| S8 | S7, EE sets the **document** to Not Ok | A Remark is required. Rejected to the CI. The CI removes the document, adds another, and resubmits. The EE sees the new document set. |
| S9 | S7, EE selects Inspection Status **Not OK** | A Remark is required. Rejected to the CI. The CI unticks, answers the questions, and keeps the document. The EE gets review B. |
| S10 | S7 or S3 approved by the EE and QI, then the next checkpoint that depends on it | The next checkpoint is **not** blocked: approved-without-check counts as completed. |
| S11 | Each of the above, by the QI as well as the EE | The same controls and rules at the QI's turn. |

## 5. Where automation stands

- `RFIChecklistPage.attachRequiredDocument()` attaches
  `tests/fixtures/sample-document.pdf` whenever "Upload Documents" is on the
  page. Spec 30's dependency chain calls it before Submit.
- Spec 30 (IDT Civil - HT / LT Platform) covers **S6-like** behaviour on Canopy
  Erection: it answers the questions, attaches the PDF, does not tick the box,
  and runs a normal review.
- S1–S11 as a set: not built. They wait for our own catalog.
