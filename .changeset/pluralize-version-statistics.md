---
'@youversion/platform-react-ui': patch
---

Pluralize the version and language counts in the `BibleVersionPicker` header using CLDR plural forms (`versionsCount`, `languagesCount`, and `versionsInLanguages`), falling back to `versionsStatistics` for locales awaiting plural translations.
