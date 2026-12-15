export function bibleVersion(
  id,
  { title = 'Berean Standard Bible', abbreviation = 'BSB', ...overrides } = {},
) {
  return {
    id,
    title,
    abbreviation,
    localized_title: title,
    localized_abbreviation: abbreviation,
    language_tag: 'en',
    youversion_deep_link: 'https://bible.com/versions/' + id,
    ...overrides,
  };
}

export function catalogRow(id, overrides = {}) {
  return {
    id,
    stable_id: `stable-${id}`,
    title: id,
    has_timings: true,
    copyright: null,
    organization_id: null,
    dramatized: false,
    language_tag: 'en',
    ...overrides,
  };
}
