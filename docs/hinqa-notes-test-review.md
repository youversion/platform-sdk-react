# Notes test coverage review

Reviewed 2026-11-30 against [YPE-6783](https://lifechurch.atlassian.net/browse/YPE-6783), updated 2026-11-27, and [PR #508](https://github.com/youversion/platform-sdk-react/pull/508), still at `c479eed68abc361e1f60042d1310216c81745054`.

## Judgment

The three proposed Hinqa cases are useful live smoke coverage, but are insufficient as ticket acceptance coverage. Composer closure is supporting evidence, not proof of successful persistence. Exact independent readback is essential. Reload persistence is useful, but cannot prove the ticket's automatic background refresh requirement.

The earlier request for the user to assess test design is superseded by this evidence-backed review. The user delegated the adequacy assessment to the agent. Any later artifact-promotion or external-publication approval remains distinct from asking the user to do QE design work.

## Required live journey

1. Begin with a known account, Notes authorization and separate Highlights access, known existing highlight paint, and previously unhighlighted fixture verses.
2. Select separated verses, open Save, verify the exact composer passage, enter unique private synthetic text and choose orange. Verify selection gaps and the unchanged intervening verse.
3. Save. Assert composer closure and cleared selection as supporting outcomes.
4. Before any reload or navigation, assert that the displayed chapter acquires the new orange highlights and retains its existing highlights. This immediate-refresh checkpoint is missing from the proposed drafts.
5. Independently list/get the unique saved note and verify exact text, private status, color, Bible version and gapped passage. Merely receiving HTTP200 or a note ID is insufficient. The installed generic API action has no established exact response-field equality assertion, so keep this manual/API until a supported route is established.
6. Reload and verify persistence. Retain this as an additional checkpoint, rather than using it as the only highlight check.
7. Delete only the independently verified synthetic fixture, preserving the original pilot note and other account data. Do not declare unattended readiness until cleanup is reliable.

## Requirement mapping

| Ticket requirement | Existing evidence and remaining action |
| --- | --- |
| Exact selection, composer, empty/Private defaults | `SavePassage` checks dismissed actions, reference, empty text, Private/Public defaults and exact gapped POST. Retain this passing mocked coverage; live readback checks the service boundary. |
| Palette order, visibility, editing, dirty dismissal | `EditAndRetry` checks all six swatch labels/order, public/private controls, selected state, text/visibility/color discard protection and keyboard focus. No redundant live public-note publication is needed. |
| Stable request ID and retry without duplicates | `EditAndRetry` checks original payload replay, corrected submission after rejection, one UUID and PATCH reconciliation. The live happy path does not replace it. |
| Auth cancellation, ownership, account changes, host-controlled/disabled auth | The 20 Notes stories include cancellation, permission changes, sign-out, remount/session replacement, initiating Reader and host-auth paths. The existing mocked full-app smoke additionally asserts requested scopes, declined authorization, callback behavior and navbar scope preservation; its source was inspected, but it was not rerun during this review. |
| Background refresh, pending/failure/unchanged paint, displayed chapter | `RefreshHighlights` explicitly holds GETs and checks old paint through failed and identical results before changed paint. Navigation variants cover displayed/retained chapter. Add immediate live refresh to the Hinqa journey; do not induce live service failures. |
| Passage-only save | Explicit acceptance requirement, currently a known live HTTP400 empty-content rejection. The mocked success test cannot clear this blocker. Requires backend support or an explicit feature-contract decision. |
| Synced localization and existing SampleApp | PR contains the localization provenance gate and existing app wiring. Existing source/CI evidence is separate from new Hinqa execution. |

## Current execution evidence

`/private/tmp/pr508-hinqa-final-tests.json` reports 21 passed, 0 failed: 20 Notes Storybook journeys and the existing SignInDialog unit test. This run includes local explicit accessible labels on verse actions and sign-in confirmation buttons, so it is PR508 plus that documented local delta. The initial unconfigured Storybook failure was a missing app-key prerequisite, resolved before these passing runs.

The fresh canonical runner subsequently succeeded: `notes-save-20261130-05` passed all three checkpoints, including immediate refresh before reload. Independent manual API readback and fixture cleanup passed. BrowserStack TC-100–TC-102 are published and TR-17 is closed with 3 passed and 0 failed. See [the final pilot status](./hinqa-notes-regression-status.md) for execution provenance, later interactive checks, and the separate API-owned empty-content blocker. This review records the initial gaps that drove those completed checks.

## Scope boundary

Saved-note lists, indicators, editing and deletion as product UI are outside YPE-6783. API deletion of an owned synthetic fixture is test cleanup, not coverage of YPE-6784/6785. No test-design approval can resolve the documented passage-only backend blocker.
