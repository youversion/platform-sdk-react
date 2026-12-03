/** Languages the demo offers, each with a full Bible version available to the demo app key. */
export const languages = [
  { tag: 'en', versionId: 3034 },
  { tag: 'es', versionId: 128 },
  { tag: 'pt', versionId: 129 },
  { tag: 'fr', versionId: 93 },
  { tag: 'de', versionId: 51 },
  { tag: 'ko', versionId: 86 },
] as const;

export type Language = (typeof languages)[number];

/** The language's own name for itself ("Español"). */
export function languageName(tag: string): string {
  return new Intl.DisplayNames([tag], { type: 'language' }).of(tag) ?? tag;
}

/** The demo's Bible version in a BCP 47 language, such as an image's `language_tag`. */
export function versionForLanguage(tag: string): number | undefined {
  const base = tag.toLowerCase().split('-')[0];
  return languages.find((language) => language.tag === base)?.versionId;
}
