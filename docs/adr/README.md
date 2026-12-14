# Architecture decision records

Numbered records stay `NNNN-kebab-case.md` and ticket-keyed records stay `YPE-<id>-kebab-case.md`; do not renumber either set.

Follow the decision currently in force, including any partial replacements. If a PR changes a decision or adds an exception, explain why in the same PR. Amend the record or link it to a replacement that identifies which parts it supersedes.

- [`0001-revert-brand-fonts-pending-licensing.md`](./0001-revert-brand-fonts-pending-licensing.md) — Revert brand fonts to Inter / Source Serif 4
- [`0002-sdk-version-dev-suffix-on-build.md`](./0002-sdk-version-dev-suffix-on-build.md) — Suffix the X-YVP-Sdk version with `-dev` for non-published builds
- [`0003-locale-ownership-gate-keys-on-pr-author.md`](./0003-locale-ownership-gate-keys-on-pr-author.md) — The Locale Ownership gate keys on PR author, not branch name
- [`0004-adopt-untitled-serif-via-fonts-api.md`](./0004-adopt-untitled-serif-via-fonts-api.md) — Adopt Untitled Serif via the Fonts API stylesheet endpoint
- [`0005-oxlint-only-typescript-7.md`](./0005-oxlint-only-typescript-7.md) — Oxlint is the only linter; TypeScript 7 is the compiler
- [`0006-tanstack-query-read-layer.md`](./0006-tanstack-query-read-layer.md) — TanStack Query backs the read layer
- [`0007-github-suggestion-commits-bypass-commitlint.md`](./0007-github-suggestion-commits-bypass-commitlint.md) — GitHub suggestion commits are exempt from per-commit commitlint
- [`0008-return-declarative-passage-display-models.md`](./0008-return-declarative-passage-display-models.md) — Return declarative passage display models from core
- [`0009-follow-swift-phase-2-bible-rendering.md`](./0009-follow-swift-phase-2-bible-rendering.md) — Follow Swift phase 2 Bible rendering across web consumers
- [`0010-automatic-shadow-dom-style-isolation.md`](./0010-automatic-shadow-dom-style-isolation.md) — Automatic Shadow DOM style isolation
- [`0011-follow-swift-phase-3-bible-rendering.md`](./0011-follow-swift-phase-3-bible-rendering.md) — Follow Swift phase 3 Bible rendering across web consumers
- [`YPE-642-verse-action-popover.md`](./YPE-642-verse-action-popover.md) — Verse Action Popover (highlights, copy, share)
- [`YPE-1034-highlights-server-only.md`](./YPE-1034-highlights-server-only.md) — Wire the highlights API into BibleReader
- [`YPE-3705-controlled-mode.md`](./YPE-3705-controlled-mode.md) — Controlled (headless) BibleReader highlights
- [`YPE-4657-usable-bible-version.md`](./YPE-4657-usable-bible-version.md) — Usable Bible version (version filter)
- [`YPE-4818-interface-and-scripture-direction.md`](./YPE-4818-interface-and-scripture-direction.md) — Interface and Scripture direction
