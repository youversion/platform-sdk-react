# Notes regression pilot status

Updated 2026-11-30. Scope: YPE-6783 / PR508 at c479eed68abc361e1f60042d1310216c81745054 plus explicit translated accessible labels. YPE-6784 is excluded.

## Final local acceptance

- Canonical Hinqa run `notes-save-20261130-05`: one fresh authenticated local Chromium flow, three checkpoints passed, zero failures/skips/execution gaps. It creates one synthetic private note for BSB3034 John1:4+6, verifies composer closure, verifies immediate orange paint before reload with gap5 clear and original verses1/3 retained, then reloads and verifies persistence.
- Exact expected fixture values were retained before execution. Independent SDK Notes list/get found exactly one matching note and confirmed full text, private status, ffdca7 color and exact passage. This is separate manually driven API evidence, not a canonical runner assertion.
- The fixture was re-read and verified before deletion. Get-by-ID subsequently returned404. After removing temporary diagnostics and reloading, verses4/5/6 were clear while original pilot highlights1/3 remained orange.
- Earlier attempts remain retained: setup locator-binding failure, a multi-segment verse fixture mismatch, an unconfirmed-locator gate, and a partial run whose immediate attribute read was unavailable. No earlier partial result was converted to passed. The final version uses live-probed single-segment fixture data and exact computed-color polling.
- Existing regression: 20 Notes Storybook journeys plus SignInDialog unit test passed (21 total). The documented mocked full-app smoke also passed, including scopes, callbacks, decline, stale accounts, navbar scope preservation and narrow layout. Build, root lint, diff checks and the Hinqa corpus quality gate passed. The corpus gate retains three advisory complexity/bundling warnings for one gapped-paint outcome with supporting checks.

## Durable artifacts

Separate automation root: `/Users/austinharms/.hinqa/projects/platform-sdk-react`.

- Canonical cases: DRAFT-0002 composer closure, DRAFT-0003 immediate refresh, DRAFT-0004 reload persistence. All three have owner `reader.save_note` and recorded passing checkpoint evidence.
- DRAFT-0005 is a capability-blocked/manual API readback procedure with separately retained successful manual verification. Generic placeholder steps generated during promotion were removed; it is not presented as an automated Save-button presence test.
- PageStore, sign_in and verify_note_fixture SharedSteps, flow, private-reference QA persona and BrowserStack PR-2 binding are saved. Fifteen PageStore objects are confirmed; exact probes and final owner-flow acceptance are retained.
- Final evidence directory: `.ai_memory/platform-sdk-react/web/runs/notes-save-20261130-05/`. It contains flow_log.json, junit.xml, run_context.json, manual-readback-and-cleanup.json, sdk-regression-tests.json and sdk-full-app-smoke.log.
- Unique fixture and original pilot ID: `notes-acceptance-fixture.json`; no credential values appear in these records.

## BrowserStack

Published the three automated Notes cases as TC-100 (composer closes), TC-101 (immediate highlight refresh), and TC-102 (reload persistence) under PR-2 / Regression / Web / Bible Reader, linked to YPE-6783. [TR-17](https://test-management.browserstack.com/projects/4381709/test-runs/TR-17) is closed with 3 passed, 0 failed, 0 untested, and 0 skipped, verified by remote readback. Results come from canonical run `notes-save-20261130-05`; the run description records separate manual API readback/cleanup and supporting regression evidence. Exported procedures were corrected to contain one save action each, preserving the executed checkpoint assertions. Existing tutorial TC-99/TR-16 is unchanged.

## Source changes and limits

Local branch `codex/ype-6783-hinqa-notes-pilot` adds explicit existing translated accessible labels to verse actions and sign-in confirmation buttons, with a UI patch changeset. Temporary diagnostic UI was removed. The pilot follow-up is kept on the isolated `codex/ype-6783-hinqa-notes-pilot` branch; publication of test results does not publish these source changes to PR508.

Passage-only empty-content saving remains a documented live HTTP400 blocker. Exact API field equality and cleanup remain a manual gate before another live run; unattended CI readiness is not claimed. BrowserStack Test Management publication does not establish BrowserStack cloud-browser execution. No 6784 saved-note management UI was added or tested.

## Passage-only save diagnosis

Compared 2026-11-30. This follow-up compares source serialization with the recorded live failure and the current published API schema; it does not claim a fresh live replay or execution of either native app.

**Finding:** the SDK feature contract permits saving an attached passage with empty text, but the published API create schema requires `content` to have at least one character. The recorded HTTP400 empty-content rejection is consistent with that schema. Delivering passage-only saving therefore requires an API contract/implementation change, or an explicit change to the feature requirements across SDKs. No React-specific serialization fix was identified.

| SDK/revision | Reader and wire behavior | Endpoint |
| --- | --- | --- |
| React PR508 `c479eed68abc361e1f60042d1310216c81745054`, plus the documented label-only delta | Reader submits its unchanged text, including `""`; core preserves content and maps `passage.version_id` to `passage.bible_id`. | `POST /v1/notes` |
| Swift Notes PR310 `511cf272e6e6a32477124bab17135f23ff1cbfdd` | Draft passes content unchanged; `YouVersionNoteCreateRequest.encode` always encodes content and the nested passage. PR313 beta at `5ccf070096e69c1c9e2d8a4e1d8043f44c459af3` also retains the beta URL. | `POST /v1-beta/notes` |
| Kotlin merged reader-save PR255 `5f18393a6ca130eca9fc36afb916574e13dc927c`, cross-checked against current feature branch `4c3e0aa4d0c4783dff27a7d3bdc0b8ad345d8691` | Reader passes `draft.content`; `NotesEndpoints.createNote` explicitly puts content, including `""`, into JSON alongside its passage. | `POST /v1/notes` |

All three send the same relevant shape, with a newly generated UUID in place of the placeholder:

```json
{
  "request_id": "<UUID>",
  "content": "",
  "status": "private",
  "passage": { "bible_id": 3034, "passage_id": "JHN.3.16" }
}
```

Optional color does not replace content. Neither native SDK omits empty content, sends null, inserts placeholder text, or switches to a special passage-only endpoint. Swift's beta routing is a real difference; whether the live beta endpoint accepts empty text was not tested here, so it is not evidence to change React's endpoint.

The native passing tests explain why implementation completion does not settle live support. Swift's `creationAllowsSavingAPassageWithoutText` uses `HTTPMocking` and supplies its own 201 response. Kotlin's `test createNote sends empty content to save a passage without text` likewise supplies a mock 201. React's existing core test does the same. Kotlin PR255 explicitly states: “Not run on a device or against the live API.” Its earlier core PR252 reports a live round trip, but that PR required nonempty content; its live success does not establish passage-only success.

Recommended API acceptance: creating with empty content and a valid attached passage succeeds and reads back with exact empty content and passage; creating with neither text nor passage remains invalid. Update the OpenAPI create constraint and validate the service/storage path together. PATCH clearing existing content is a separate contract and is not implied by this proposed create behavior. Do not insert whitespace, copy Scripture into content, omit a required field, or route React to beta as a workaround.

Sources:

- [Published Notes API reference](https://developers.youversion.com/api/notes), Create a note → content: required string, `minLength: 1`.
- [Swift encoder](https://github.com/youversion/platform-sdk-swift/blob/511cf272e6e6a32477124bab17135f23ff1cbfdd/Sources/YouVersionPlatformCore/APIs/Notes/YouVersionNoteCreateRequest.swift#L42), [draft save](https://github.com/youversion/platform-sdk-swift/blob/511cf272e6e6a32477124bab17135f23ff1cbfdd/Sources/YouVersionPlatformReader/ViewModels/BibleReaderNoteDraft.swift#L184), [endpoint](https://github.com/youversion/platform-sdk-swift/blob/511cf272e6e6a32477124bab17135f23ff1cbfdd/Sources/YouVersionPlatformCore/APIs/URLBuilder.swift#L48), [mocked empty-content test](https://github.com/youversion/platform-sdk-swift/blob/511cf272e6e6a32477124bab17135f23ff1cbfdd/Tests/YouVersionPlatformCoreTests/NotesAPITests.swift#L393).
- [Kotlin current feature serializer](https://github.com/youversion/platform-sdk-kotlin/blob/4c3e0aa4d0c4783dff27a7d3bdc0b8ad345d8691/platform-core/src/main/java/com/youversion/platform/core/notes/api/NotesEndpoints.kt#L94), [reader save](https://github.com/youversion/platform-sdk-kotlin/blob/4c3e0aa4d0c4783dff27a7d3bdc0b8ad345d8691/platform-reader/src/main/java/com/youversion/platform/reader/BibleReaderViewModel.kt#L795), [mocked empty-content test](https://github.com/youversion/platform-sdk-kotlin/blob/5f18393a6ca130eca9fc36afb916574e13dc927c/platform-core/src/test/java/com/youversion/platform/core/notes/api/NotesApiTests.kt#L269), [PR255 verification limits](https://github.com/youversion/platform-sdk-kotlin/pull/255), [earlier core PR252](https://github.com/youversion/platform-sdk-kotlin/pull/252).
- React: `packages/ui/src/components/use-bible-reader-note.ts:500`, `packages/core/src/notes.ts:58`, `packages/core/src/notes.ts:128`, `packages/core/src/__tests__/notes.test.ts:146`.

## Follow-up: missing immediate highlight reported by the user

The user reported that saving text and a color on a previously unhighlighted verse did not paint until page refresh. Fresh-session checks below did not reproduce it. The user subsequently confirmed that it now works and explicitly chose to retain the ticket-specified save → fetch → paint behavior; no refresh code change was made.

- Canonical attempt `notes-refresh-repro-20261130-01` stopped before creating a note because its existing-highlight fixture no longer matched the QA account. That is a fixture precondition failure, not an immediate-refresh verdict. Existing account data was preserved.
- Fresh authenticated Hinqa Chromium159 checked BSB3034 John1:10, initially clear in a chapter containing existing highlights. Notes POST returned201; the automatic Highlights GET returned200 and included John1:10 in orange. Computed background changed without navigation or reload about1507ms after Save was clicked.
- A second check used John2:10. The chapter initially returned204 from Highlights, so this covered the first highlight in an otherwise empty chapter. Notes POST returned201; the automatic Highlights GET returned200 with John2:10 orange. Paint appeared about1508ms after Save was clicked, without reload.
- Highlight responses carried `Cache-Control: private, no-cache`. These observations do not prove that every deployed API replica or preexisting browser session behaves identically.
- Both synthetic notes were independently re-read through the SDK, verified for exact content/private status/orange color/passage, deleted by their exact IDs, and confirmed missing with404. Other account data was preserved. The diagnostic browser was closed; no source instrumentation or product behavior change was made and no BrowserStack result was published for this follow-up.
- Sanitized evidence: `/private/tmp/hinqa-note-refresh-followup-20261130.json`. No further immediate-refresh investigation is pending unless the symptom returns.

## Handoff decision

The user confirmed the empty-content issue belongs to the API and that an API fix is planned. The fix has not been deployed or verified in this pilot. Keep passage-only saving marked blocked as an acceptance scenario; keep Save available without text, preserving the ticket requirement. Retest the real empty-text POST and saved passage/color after the API deployment. The three existing passing BrowserStack cases cover saves with text and are not evidence for this blocked scenario. Do not mark the whole ticket accepted or merged on their basis.
