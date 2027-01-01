import { expect, test } from 'playwright/test';
import ar from '../../../packages/ui/src/i18n/locales/ar.json' with { type: 'json' };
import en from '../../../packages/ui/src/i18n/locales/en.json' with { type: 'json' };
import fr from '../../../packages/ui/src/i18n/locales/fr.json' with { type: 'json' };
import { bibleVersion, catalogRow } from './audio-fixtures.js';
import { silentAudio } from './silent-audio.js';

async function openReader(
  page,
  {
    johnChapterTwoReady,
    recordingReady,
    missingAudioPassageId,
    unplayableRecordingId,
    booksReady,
    longVerse,
    copyright,
    scripture,
    mode,
  } = {},
) {
  const silentAudioUrl = silentAudio(12);
  const books = ['JHN', 'ACT'].map((id) => ({
    id,
    title: id,
    full_title: id,
    canon: 'new_testament',
    intro:
      id === 'ACT' ? { id: 'INTRO', title: 'Introduction', passage_id: 'ACT.INTRO' } : undefined,
    chapters: ['1', '2'].map((number) => ({
      id: number,
      title: id === 'ACT' && number === '1' ? 'One' : number,
      passage_id: id + '.' + number,
    })),
  }));
  await page.route('**/v1/**', async (route) => {
    const { pathname: path, search } = new URL(route.request().url());
    const reply = (json) => route.fulfill({ json });
    if (path === '/v1/bibles/3034/books') {
      await booksReady;
      return reply({ data: books, total_size: 2 });
    }
    if (path === '/v1/bibles/3034') return reply(bibleVersion(3034, { books: ['JHN', 'ACT'] }));
    if (path.includes('/passages/')) {
      const id = path.split('/').at(-1);
      if (id === 'ACT.INTRO')
        return reply({
          id,
          reference: id,
          content: '<div><p>Acts<br>introduction</p><p>Notice</p></div>',
        });
      const verses = [longVerse ?? 'First', 'Second', 'Third', 'Fourth']
        .map(
          (text, i) =>
            `<span class="yv-v" v="${i + 1}"></span><span class="yv-vlbl">${i + 1}</span>${text} ${id} `,
        )
        .join('');
      return reply({
        id,
        reference: id,
        content: scripture ?? `<div><div class="p">${verses}</div></div>`,
      });
    }
    if (path === '/v1/audio-bibles')
      return reply({
        data: ['Listener', 'Alternate', 'Untimed'].map((id) =>
          catalogRow(id, {
            has_timings: id !== 'Untimed',
            copyright: copyright ?? 'Complete attribution for ' + id,
            bible_ids: [3034],
          }),
        ),
        total_size: 3,
      });
    const match = path.match(/audio-bibles\/(.+)\/books\/(.+)\/chapters\/(.+)/);
    if (!match) return route.fulfill({ status: 404, json: {} });
    const [, recordingId, book, chapterId] = match;
    await recordingReady?.[recordingId];
    const passageId = book + '.' + chapterId;
    if (passageId === missingAudioPassageId) return route.fulfill({ status: 404, json: {} });
    if (passageId === 'JHN.2') await johnChapterTwoReady;
    const createVerseCue = (verse, start_ms, end_ms) => ({
      passage_id: passageId + '.' + verse,
      start_ms,
      end_ms,
    });
    return reply({
      id: chapterId,
      passage_id: passageId,
      // Like live BSB John 1, the catalog, final cue and media differ by a few frames.
      // JHN.2 deliberately overstates the 12-second recording by half a second.
      duration_ms: passageId === 'JHN.2' ? 12500 : 12047,
      playback_sources: [
        {
          format: 'mp3',
          url:
            recordingId === unplayableRecordingId
              ? 'data:audio/mpeg;base64,AAAA'
              : silentAudioUrl + '#' + recordingId + passageId + search,
        },
      ],
      timings:
        recordingId === 'Untimed' || chapterId === 'INTRO'
          ? null
          : passageId === 'ACT.1'
            ? [createVerseCue('1-2', 4000, 8000), createVerseCue('3-4', 8000, 12000)]
            : [
                createVerseCue('1', 640, 1500),
                ...(recordingId === 'Listener'
                  ? [createVerseCue('2-3', 2002, 6000)]
                  : [createVerseCue('2', 4000, 5000), createVerseCue('3', 4000, 6000)]),
                createVerseCue('4', 8000, 12090),
              ],
    });
  });
  await page.goto(mode ? '/?audioMode=' + mode + '#/bible' : '/#/bible');
  const button = (name) => page.getByRole('button', { name, exact: true });
  return button;
}

async function openPlayback(page, options = {}) {
  const { mode, playLabel = en['audio.play'] } = options;
  const button = await openReader(page, options);
  const trigger = button(playLabel);
  await expect(trigger).toBeEnabled();
  await trigger.click();
  const dialog = page.getByRole(
    mode === 'drawer' ? 'group' : 'dialog',
    mode === 'drawer' ? { name: 'JHN 1' } : {},
  );
  const media = page.locator('audio');
  await expect.poll(() => media.evaluate((el) => !el.paused && el.currentTime > 0)).toBe(true);
  return {
    dialog,
    media,
    button,
    play: dialog.getByRole('button', { name: playLabel, exact: true }),
  };
}

// A cold seek can produce a played range starting at zero before the audio is unmuted.
async function playbackPosition(media, sourceSuffix) {
  await expect
    .poll(() =>
      media.evaluate(
        (el, suffix) => !el.paused && el.src.endsWith(suffix) && el.played.length > 0,
        sourceSuffix,
      ),
    )
    .toBe(true);
  return media.evaluate((el) => el.currentTime);
}

test('reuses the displayed passage and version when opening and reopening Lyrics', async ({
  page,
}) => {
  let versionReads = 0;
  let passageReads = 0;
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path === '/v1/bibles/3034') versionReads++;
    if (path === '/v1/bibles/3034/passages/JHN.1') passageReads++;
  });
  const { button, dialog } = await openPlayback(page);
  await expect(dialog).toContainText('First JHN.1');
  await button('Back').click();
  await expect(button('Play')).toHaveAttribute('aria-haspopup', 'dialog');
  await expect(page.locator('main main')).not.toHaveAttribute('tabindex', '0');
  await button('Play').click();
  await expect(dialog).toContainText('First JHN.1');
  await expect(button('Pause')).toBeVisible();
  expect(versionReads).toBe(1);
  expect(passageReads).toBe(1);
});

test('advances the displayed verses during uninterrupted playback', async ({ page }) => {
  const { dialog } = await openPlayback(page);
  const lyrics = dialog.getByRole('region');
  await expect(lyrics).toContainText('First JHN.1');
  await expect(lyrics).toContainText('Second JHN.1');
  await expect(lyrics).toContainText('Third JHN.1');
  await expect(lyrics).not.toContainText('First JHN.1');
});

test('tracks grouped cues, preserves the paused verse across drawer and narrator changes, and exits on Back', async ({
  page,
}) => {
  const { dialog, media, button, play } = await openPlayback(page);
  await button('Pause').click();
  const position = () => media.evaluate((el) => el.currentTime);
  // YPE-6873: the Listener’s Bible NIV John 1 cue starts after the asset.
  // A brief start at zero followed by an immediate seek also skips the announcement.
  expect(await media.evaluate((el) => el.played.start(0))).toBeCloseTo(0);
  expect(await media.evaluate((el) => el.played.length)).toBe(1);
  await dialog.getByRole('slider').fill('0');
  await expect(dialog).toContainText('First JHN.1');
  await button('Next verse').click();
  await expect(dialog).toContainText('Second JHN.1');
  await expect(dialog).toContainText('Third JHN.1');
  await expect(dialog.getByRole('region')).not.toContainText('First JHN.1');
  expect(await position()).toBeCloseTo(2.002, 3);
  await button('Previous verse').click();
  expect(await position()).toBeCloseTo(0.64);
  await dialog.getByRole('slider').press('End');
  expect(await position()).toBeGreaterThan(11.9);
  await dialog.getByRole('slider').fill('7');
  await button('Collapse audio controls').click();
  await expect(dialog).toContainText('Third JHN.1');
  await expect(play).toBeVisible();
  await button('Expand audio controls').click();
  expect(await position()).toBeCloseTo(7);
  const picker = dialog.getByRole('combobox', { name: 'Switch Narrator' });
  await expect(picker.locator('option:checked')).toHaveText('Listener');
  await picker.selectOption({ label: 'Alternate' });
  await expect(dialog.getByRole('slider')).toHaveValue('4');
  // Separate rows with the same start are one step in either direction.
  await expect(dialog.getByRole('region')).toContainText('Second JHN.1');
  await expect(dialog.getByRole('region')).toContainText('Third JHN.1');
  await button('Previous verse').click();
  await expect(dialog.getByRole('slider')).toHaveValue('0.64');
  await button('Next verse').click();
  await expect(dialog.getByRole('slider')).toHaveAttribute('aria-valuetext', '0:04 / 0:12');
  expect(await media.evaluate((el) => el.paused)).toBe(true);
  await play.click();
  await expect.poll(() => media.evaluate((el) => el.currentTime)).toBeGreaterThanOrEqual(4);
  await picker.selectOption({ label: 'Listener' });
  expect(await playbackPosition(media, '#ListenerJHN.1')).toBeGreaterThanOrEqual(2);
  await button('Pause').click();
  await picker.selectOption({ label: 'Untimed' });
  await expect(dialog.getByRole('slider')).toHaveValue('0');
  await expect(dialog).toContainText('Fourth JHN.1');
  await expect(button('Next verse')).toHaveCount(0);
  await dialog.getByRole('button', { name: /Complete attribution/ }).click();
  await expect(
    page
      .getByRole('dialog', { name: 'Untimed' })
      .getByText('Complete attribution for Untimed', { exact: true }),
  ).toBeVisible();
  const close = page
    .getByRole('dialog', { name: 'Untimed' })
    .getByRole('button', { name: 'Close' });
  await expect(close).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog.getByRole('button', { name: /Complete attribution/ })).toBeFocused();
  await play.click();
  await expect.poll(() => media.evaluate((el) => !el.paused)).toBe(true);
  const activeMedia = await media.elementHandle();
  await button('Back').click();
  expect(await activeMedia.evaluate((el) => el.paused && !el.hasAttribute('src'))).toBe(true);
  await expect(dialog).toHaveCount(0);
  await expect(button('Play')).toBeFocused();
});

test('keeps chapter controls during rapid navigation and continues across books only to the Bible boundary', async ({
  page,
}) => {
  const delayedChapterResponse = Promise.withResolvers();
  const { button, media, dialog, play } = await openPlayback(page, {
    johnChapterTwoReady: delayedChapterResponse.promise,
  });
  await button('Pause').click();
  const next = dialog.getByRole('button', { name: 'Next chapter' });
  const requested = page.waitForRequest('**/Listener/books/JHN/chapters/2');
  await next.click();
  await requested;
  await expect(dialog.getByRole('heading')).toHaveText('JHN 2');
  await next.click();
  await expect(dialog).toContainText('Acts introduction Notice');
  const settled = page.waitForResponse((response) =>
    response.url().endsWith('/Listener/books/JHN/chapters/2'),
  );
  delayedChapterResponse.resolve();
  await (await settled).finished();
  await expect(dialog.getByRole('heading')).toHaveText('ACT Introduction');
  await expect(dialog).toHaveAccessibleName('ACT Introduction');
  await expect(dialog.getByRole('region', { name: 'ACT Introduction' })).toBeVisible();
  await expect(dialog.getByRole('slider')).toHaveValue('0');
  await expect(play).toBeVisible();
  await play.click();
  await expect
    .poll(() => media.evaluate((el) => !el.paused && el.src.endsWith('#ListenerACT.INTRO')))
    .toBe(true);
  await dialog.getByRole('button', { name: 'Previous chapter' }).click();
  async function finish(passage) {
    await expect
      .poll(() => media.evaluate((el) => !el.paused && el.src.split('#')[1]))
      .toBe('Listener' + passage);
    await media.evaluate((el) => {
      el.currentTime = 11.9;
    });
  }
  await finish('JHN.2');
  await finish('ACT.INTRO');
  await expect(dialog.getByRole('heading')).toHaveText('ACT One');
  await expect(dialog.getByRole('slider')).toBeEnabled();
  await button('Pause').click();
  await dialog.getByRole('slider').fill('0');
  await expect(dialog).toContainText('First ACT.1');
  await button('Next verse').click();
  await expect(dialog).toContainText('Second ACT.1');
  await play.click();
  await finish('ACT.1');
  await expect(next).toBeDisabled();
  await finish('ACT.2');
  await expect(dialog).toHaveCount(0);
});

test('keeps the paused position when a cached chapter receives a new media URL', async ({
  page,
}) => {
  const { button, dialog, media, play } = await openPlayback(page);
  await button('Pause').click();
  await dialog.getByRole('button', { name: 'Next chapter' }).click();
  await expect(dialog.getByRole('slider')).toBeEnabled();
  const refresh = Promise.withResolvers();
  const chapter = '**/Listener/books/JHN/chapters/1';
  await page.route(chapter, async (route) => {
    await refresh.promise;
    await route.fallback({ url: route.request().url() + '?fresh' });
  });
  const request = page.waitForRequest(chapter);
  await dialog.getByRole('button', { name: 'Previous chapter' }).click();
  await request;
  await dialog.getByRole('slider').fill('7');
  await expect(dialog).toContainText('Third JHN.1');
  const refreshed = page.waitForResponse((response) =>
    response.url().includes('/Listener/books/JHN/chapters/1'),
  );
  refresh.resolve();
  await (await refreshed).finished();
  await play.click();
  expect(await playbackPosition(media, '?fresh')).toBeGreaterThanOrEqual(7);
});

test('seeking to the end before metadata arrives keeps the narrator through completion', async ({
  page,
}) => {
  const { button, dialog, play } = await openPlayback(page);
  await button('Pause').click();
  const picker = dialog.getByRole('combobox', { name: 'Switch Narrator' });
  await picker.selectOption({ label: 'Alternate' });
  await dialog.getByRole('button', { name: 'Next chapter' }).click();
  await expect(dialog.getByRole('heading')).toHaveText('JHN 2');
  await expect(picker.locator('option:checked')).toHaveText('Alternate');
  await expect(dialog.getByRole('slider')).toBeEnabled();
  await dialog.getByRole('slider').press('End');
  await play.click();
  await expect(dialog.getByRole('heading')).toHaveText('ACT Introduction');
  await expect(picker.locator('option:checked')).toHaveText('Alternate');
});

test('retries a failed adjacent chapter without leaving Lyrics', async ({ page }) => {
  const { media, dialog } = await openPlayback(page);
  const chapter = '**/books/JHN/chapters/2';
  await page.route(chapter, (route) =>
    route.fulfill({ status: route.request().url().includes('/Listener/') ? 403 : 503, json: {} }),
  );
  await media.evaluate((el) => {
    el.currentTime = 11.9;
  });
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Play', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Collapse audio controls' }).click();
  await expect(dialog.getByRole('button', { name: 'Play', exact: true })).toBeDisabled();
  await page.unroute(chapter);
  await dialog.getByRole('button', { name: 'Retry' }).click();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(dialog.getByRole('heading')).toHaveText('JHN 2');
  await expect.poll(() => media.evaluate((el) => !el.paused && el.currentTime > 0)).toBe(true);
});

test('ends Lyrics at the first adjacent coverage gap', async ({ page }) => {
  const books = Promise.withResolvers();
  const { media, dialog, play } = await openPlayback(page, {
    missingAudioPassageId: 'JHN.2',
    booksReady: books.promise,
  });
  await media.evaluate(
    (el) =>
      new Promise((resolve) => {
        el.addEventListener('ended', () => resolve(), { once: true });
        el.currentTime = 11.9;
      }),
  );
  // A pending book index is not the end of the Bible.
  await expect(play).toBeVisible();
  books.resolve();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Change Bible book and chapter' })).toContainText(
    '2',
  );
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Change Bible book and chapter' })).toBeFocused();
});

test('cancels the sleep timer on Off and when leaving Lyrics', async ({ page }) => {
  await page.clock.install();
  const { button, dialog, media } = await openPlayback(page);
  const timer = dialog.getByRole('combobox', { name: 'Sleep Timer' });
  await timer.selectOption('5');
  await timer.selectOption('0');
  await page.clock.fastForward(301000);
  await expect(timer).toHaveValue('0');
  expect(await media.evaluate((el) => el.paused)).toBe(false);

  await timer.selectOption('5');
  await button('Back').click();
  await expect(dialog).toHaveCount(0);
  await button('Play').click();
  await expect(timer).toHaveValue('0');
  await expect.poll(() => media.evaluate((el) => !el.paused)).toBe(true);
  await page.clock.fastForward(301000);
  expect(await media.evaluate((el) => el.paused)).toBe(false);
});

test('replaces a wall-clock timer and pauses a pending chapter even while collapsed', async ({
  page,
}) => {
  const delayedChapterResponse = Promise.withResolvers();
  await page.clock.install();
  const { button, media, dialog, play } = await openPlayback(page, {
    johnChapterTwoReady: delayedChapterResponse.promise,
  });
  const timer = dialog.getByRole('combobox', { name: 'Sleep Timer' });
  await timer.selectOption('60');
  await expect(dialog.getByText('1h', { exact: true })).toBeVisible();
  await timer.selectOption('120');
  await expect(dialog.getByText('2h', { exact: true })).toBeVisible();
  await timer.selectOption('5');
  await button('Pause').click();
  await timer.selectOption('10');
  await play.click();
  await page.clock.fastForward(301000);
  await expect.poll(() => media.evaluate((el) => !el.paused)).toBe(true);
  await button('Pause').click();
  await expect(timer).toHaveValue('10');
  await page.clock.fastForward(295000);
  await play.click();
  const requested = page.waitForRequest('**/Listener/books/JHN/chapters/2');
  await dialog.getByRole('button', { name: 'Next chapter' }).click();
  await requested;
  await button('Collapse audio controls').click();
  // Cross the deadline within the client's request timeout.
  await page.clock.fastForward(5000);
  delayedChapterResponse.resolve();
  await button('Expand audio controls').click();
  await expect(timer).toHaveValue('0');
  await expect(dialog.getByRole('slider')).toBeEnabled();
  await expect(play).toBeVisible();
  // Pausing an already started chapter would leave its source attached.
  expect(await media.evaluate((el) => el.paused && !el.hasAttribute('src'))).toBe(true);
});

test('continues with the next narrator when the preferred media cannot play', async ({ page }) => {
  const { dialog, media } = await openPlayback(page, { unplayableRecordingId: 'Listener' });
  await expect(
    dialog.getByRole('combobox', { name: 'Switch Narrator' }).locator('option:checked'),
  ).toHaveText('Alternate');
  expect(await media.evaluate((el) => el.src.endsWith('#AlternateJHN.1'))).toBe(true);
});

test('keeps attribution through pending narrator changes and the closing animation', async ({
  page,
}) => {
  const alternate = Promise.withResolvers();
  const untimed = Promise.withResolvers();
  const { dialog, media } = await openPlayback(page, {
    recordingReady: { Alternate: alternate.promise, Untimed: untimed.promise },
  });
  const audio = await media.elementHandle();
  await dialog.getByRole('button', { name: 'Complete attribution for Listener' }).click();
  const attribution = page
    .getByRole('dialog')
    .filter({ has: page.getByRole('button', { name: 'Close' }) });
  const expectRecording = async (title) => {
    await expect(attribution).toHaveAccessibleName(title);
    await expect(attribution).toHaveAccessibleDescription('Complete attribution for ' + title);
  };
  const failRecording = async () => {
    await audio.dispatchEvent('error');
    // The failed clip is gone, but the next narrator's chapter is still pending.
    await expect.poll(() => audio.evaluate((el) => el.hasAttribute('src'))).toBe(false);
  };
  await expectRecording('Listener');
  await failRecording();
  await expectRecording('Listener');
  alternate.resolve();
  await expectRecording('Alternate');
  await expect
    .poll(() => audio.evaluate((el) => !el.paused && el.src.endsWith('#AlternateJHN.1')))
    .toBe(true);
  await failRecording();
  // Keep the exit animation in progress while inspecting its content.
  await attribution.evaluate((el) => {
    el.style.animationPlayState = 'paused';
  });
  await attribution.getByRole('button', { name: 'Close' }).click();
  await expect(attribution).toHaveAttribute('data-state', 'closed');
  await expectRecording('Alternate');
  await attribution.evaluate((el) => el.getAnimations().forEach((animation) => animation.finish()));
  await expect(attribution).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Collapse audio controls' })).toBeFocused();
  untimed.resolve();
  await expect(
    dialog.getByRole('button', { name: 'Complete attribution for Untimed' }),
  ).toBeVisible();
});

test('keeps Settings on screen and lets users scroll long verses in landscape', async ({
  page,
}) => {
  await page.setViewportSize({ width: 568, height: 320 });
  const { dialog, button } = await openPlayback(page, { longVerse: 'Long verse '.repeat(80) });
  await button('Pause').click();
  await expect(dialog.getByRole('button', { name: /Complete attribution/ })).toBeInViewport({
    ratio: 1,
  });
  const region = dialog.getByRole('region');
  await region.hover();
  await page.mouse.wheel(0, 200);
  await expect.poll(() => region.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await region.press('Home');
  await expect.poll(() => region.evaluate((el) => el.scrollTop)).toBe(0);
  await region.press('PageDown');
  await expect.poll(() => region.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await button('Next verse').click();
  await expect(region).toContainText('Second JHN.1');
  await expect.poll(() => region.evaluate((el) => el.scrollTop)).toBe(0);
  await button('Back').click();
  await page.setViewportSize({ width: 320, height: 568 });
  await button(en.moreMenuAriaLabel).click();
  await expect(button('Search the Bible')).toBeInViewport({ ratio: 1 });
  await expect(button('Settings')).toBeInViewport({ ratio: 1 });
});

test('retries a failed text request independently of audio', async ({ page }) => {
  const { dialog, media } = await openPlayback(page);
  const passage = '**/passages/JHN.2*';
  await page.route(passage, (route) => route.fulfill({ status: 503, json: {} }));
  await dialog.getByRole('button', { name: 'Next chapter' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect.poll(() => media.evaluate((el) => !el.paused)).toBe(true);
  await page.unroute(passage);
  await dialog.getByRole('button', { name: 'Retry' }).click();
  await expect(dialog).toContainText('JHN.2');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
});

test.describe('French interface', () => {
  test.use({ locale: 'fr' });

  test('localizes playback speed while retaining the numeric rate', async ({ page }) => {
    const labels = { ...en, ...fr };
    const { dialog, media } = await openPlayback(page, { playLabel: labels['audio.play'] });
    const speed = dialog.getByRole('combobox', {
      name: labels['audio.playbackSpeed'] ?? 'Playback speed',
    });
    await speed.selectOption({ label: '1,25×' });
    await expect(
      dialog.getByText('1,25×', { exact: true }).filter({ visible: true }),
    ).toBeVisible();
    await expect(media).toHaveJSProperty('playbackRate', 1.25);
  });
});

test.describe('Arabic interface', () => {
  test.use({ locale: 'ar' });
  const labels = { ...en, ...ar };

  test('mirrors Lyrics controls and progress while preserving navigation order', async ({
    page,
  }) => {
    const { dialog, button } = await openPlayback(page, { playLabel: labels['audio.play'] });
    await button(labels['audio.pause']).click();
    const slider = dialog.getByRole('slider');
    await slider.fill('9');
    const previous = dialog.getByRole('button', { name: labels.previousChapterAriaLabel });
    const next = dialog.getByRole('button', { name: labels.nextChapterAriaLabel });
    const previousVerse = button(labels['audio.previousVerse'] ?? 'Previous verse');
    const nextVerse = button(labels['audio.nextVerse'] ?? 'Next verse');
    const center = async (locator) => {
      const box = await locator.boundingBox();
      return box.x + box.width / 2;
    };
    await expect(dialog).toHaveCSS('direction', 'rtl');
    expect(await center(previous)).toBeGreaterThan(await center(next));
    expect(await center(previousVerse)).toBeGreaterThan(await center(nextVerse));
    for (const control of [previous, previousVerse, nextVerse, next]) {
      expect(await control.locator('svg').evaluate((svg) => svg.getScreenCTM().a)).toBeLessThan(0);
    }
    const speed = dialog.getByRole('combobox', {
      name: labels['audio.playbackSpeed'] ?? 'Playback speed',
    });
    const timer = dialog.getByRole('combobox', { name: labels['audio.sleepTimer'] });
    expect(await center(speed)).toBeGreaterThan(await center(slider));
    expect(await center(timer)).toBeLessThan(await center(slider));
    await expect(slider).toHaveCSS('direction', 'rtl');
    await expect(slider).toHaveCSS('--yv-track', /to left/);
    const track = await slider.boundingBox();
    const verse = dialog.getByText(labels.verseLabel.replace('{{verseNum}}', '4'), { exact: true });
    await expect(verse).toBeVisible();
    // Nine seconds into the twelve-second recording is near the left quarter in RTL.
    expect(Math.abs((await center(verse)) - (track.x + track.width / 4))).toBeLessThan(8);
    await previousVerse.click();
    await expect(dialog.getByRole('region')).toContainText('Second JHN.1');
    await nextVerse.click();
    await expect(dialog.getByRole('region')).toContainText('Fourth JHN.1');
    await next.click();
    await expect(dialog).toHaveAccessibleName('JHN 2');
    await previous.click();
    await expect(dialog).toHaveAccessibleName('JHN 1');
  });
});

test('reads along without capturing chapter scroll or restarting on expand', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { dialog, button, media } = await openPlayback(page, {
    mode: 'drawer',
    longVerse: 'First '.repeat(240),
  });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await button(en['audio.pause']).click();
  await button(en['audio.nextVerse']).click();
  const main = page.locator('main main');
  await expect(main).toHaveAttribute('tabindex', '0');
  await expect.poll(() => main.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await button(en['audio.previousVerse']).click();
  await expect.poll(() => media.evaluate((el) => el.currentTime)).toBeCloseTo(0.64, 1);
  await expect
    .poll(() =>
      main
        .locator('.yv-v[v="1"]')
        .first()
        .evaluate((el) => el.getBoundingClientRect().top),
    )
    .toBeGreaterThan(0);
  const visible = await main.boundingBox();
  const verse = await main.locator('.yv-v[v="1"]').first().boundingBox();
  expect(verse.y).toBeLessThan(visible.y + visible.height);
  const beforeWheel = await main.evaluate((el) => el.scrollTop);
  await main.hover({ position: { x: 50, y: 90 } });
  await page.mouse.wheel(0, 350);
  await expect.poll(() => main.evaluate((el) => el.scrollTop)).toBeGreaterThan(beforeWheel);
  await main.press('Home');
  await expect.poll(() => main.evaluate((el) => el.scrollTop)).toBe(0);
  await main.press('PageDown');
  await expect.poll(() => main.evaluate((el) => el.scrollTop)).toBeGreaterThan(300);
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: en['audio.collapseControls'] }).press('Enter');
  await expect(dialog).toBeHidden();
  await button(en['audio.expandControls']).click();
  await expect(dialog).toBeVisible();
  await expect.poll(() => main.evaluate((el) => el.scrollTop)).toBeGreaterThan(300);
  expect(await media.evaluate((el) => el.currentTime)).toBeCloseTo(0.64, 1);
});

test('holds the toolbar steady while resolving audio and reclaims missing audio space', async ({
  page,
}) => {
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const button = await openReader(page, {
    mode: 'lyrics',
    recordingReady: { Listener: first.promise, Alternate: first.promise, Untimed: first.promise },
    johnChapterTwoReady: second.promise,
    missingAudioPassageId: 'ACT.INTRO',
  });
  const play = button(en['audio.play']);
  const picker = button(en.changeBibleBookAndChapterAriaLabel);
  const next = button(en.nextChapterAriaLabel);
  await expect(page.locator('main main')).toContainText('First JHN.1');
  await expect(play).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  const initial = await picker.boundingBox();
  first.resolve();
  await expect(play).toBeEnabled();
  await expect
    .poll(async () => (await picker.boundingBox()).width)
    .toBeLessThan(initial.width - 32);
  await play.evaluate(async (el) => {
    await Promise.all(el.parentElement.getAnimations().map((a) => a.finished));
  });
  const search = button('Search the Bible');
  const searchSlot = await search.boundingBox();
  const slot = await play.boundingBox();
  await next.click();
  await expect(play).toBeDisabled();
  await page.mouse.click(slot.x + 10, slot.y + 10);
  await expect(page.locator('audio')).toHaveCount(0);
  expect(await play.boundingBox()).toEqual(slot);
  expect(await search.boundingBox()).toEqual(searchSlot);
  second.resolve();
  await expect(play).toBeEnabled();
  expect(await play.boundingBox()).toEqual(slot);
  expect(await search.boundingBox()).toEqual(searchSlot);
  await play.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await button(en.back).click();
  await next.click();
  await expect(play).toHaveCount(0);
  await expect
    .poll(async () => (await picker.boundingBox()).width)
    .toBeGreaterThan(initial.width - 6);
});

async function swipe(page, x, y, distance) {
  const session = await page.context().newCDPSession(page);

  const touch = (type, offset) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y: y + offset }],
    });
  await touch('touchStart', 0);
  for (let i = 1; i <= 8; i++) await touch('touchMove', (distance * i) / 8);
  await touch('touchEnd', distance);
  await session.detach();
}

for (const input of ['mouse', 'touch']) {
  test(`keeps attribution open during a downward ${input} drag inside the dialog`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { dialog } = await openPlayback(page, { mode: 'drawer' });
    await dialog.getByRole('button', { name: 'Complete attribution for Listener' }).click();
    const attribution = page.getByRole('dialog', { name: 'Listener' });
    const text = attribution.getByText('Complete attribution for Listener', { exact: true });
    await expect(text).toBeVisible();
    await text.hover();
    const box = await text.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    if (input === 'touch') {
      await swipe(page, x, y, 70);
    } else {
      await page.mouse.down();
      await page.mouse.move(x, y + 70, { steps: 8 });
      await page.mouse.up();
    }
    await expect(attribution).toBeVisible();
    await attribution.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toBeVisible();
  });
}

test('swipes only the drawer away and preserves playback, progress and the sleep timer', async ({
  page,
}) => {
  await page.clock.install();
  await page.setViewportSize({ width: 390, height: 844 });
  const { dialog, button, media } = await openPlayback(page, {
    mode: 'drawer',
    longVerse: 'First '.repeat(240),
  });
  const main = page.locator('main main');
  const top = await main.evaluate((el) => el.scrollTop);
  await swipe(page, 180, 340, -160);
  await expect.poll(() => main.evaluate((el) => el.scrollTop)).toBeGreaterThan(top);
  await swipe(page, 180, 150, 130);
  await expect(dialog).toBeVisible();
  await expect(media).toHaveJSProperty('paused', false);
  await dialog.getByRole('combobox', { name: en['audio.sleepTimer'] }).selectOption('5');
  await dialog.getByRole('slider').fill('5');
  const drawer = await dialog.boundingBox();
  await swipe(page, 180, drawer.y + 30, 100);
  await expect(dialog).toBeHidden();
  const expand = button(en['audio.expandControls']);
  await expect(expand.locator('circle[pathLength]')).toHaveAttribute(
    'stroke-dasharray',
    /^[4-9]\d/,
  );
  await expand.click();
  await expect(dialog).toBeVisible();
  await expect(media).toHaveJSProperty('paused', false);
  expect(await media.evaluate((el) => el.currentTime)).toBeGreaterThanOrEqual(5);
  await page.setViewportSize({ width: 568, height: 320 });
  const bounds = await main.boundingBox();
  const drawerViewport = await dialog.evaluate(
    (el) => el.parentElement.getBoundingClientRect().bottom,
  );
  const rootBottom = await main.evaluate((el) => el.parentElement.getBoundingClientRect().bottom);
  expect(drawerViewport).toBeLessThanOrEqual(rootBottom + 1);
  expect(bounds.height).toBeGreaterThan(45);
  const transport = await dialog.getByRole('button', { name: en['audio.pause'] }).boundingBox();
  await swipe(page, 180, transport.y + 12, 65);
  await expect(dialog).toBeHidden();
  await expand.click();
  await page.clock.fastForward(301000);
  await expect(media).toHaveJSProperty('paused', true);
  await dialog.getByRole('slider').fill('11.6');
  await dialog.getByRole('button', { name: en['audio.play'], exact: true }).click();
  await expect(page.getByRole('group', { name: 'JHN 2' })).toBeVisible();
  await expect(page.locator('main main')).toContainText('First JHN.2');
});

test('keeps the marker in the right margin across indented RTL verses with reduced motion', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  const scripture =
    '<div dir="rtl"><div class="p"><span class="yv-v" v="1"></span><span class="yv-vlbl">1</span>في البدء كان الكلمة</div><div class="pi"><span class="yv-v" v="2"></span><span class="yv-vlbl">2</span>والكلمة كان عند الله</div></div>';
  const { button } = await openPlayback(page, { mode: 'drawer', scripture });
  const bars = page.locator('[data-yv-audio] button span span');
  await expect(bars).toHaveCount(3);
  await expect(bars.first()).toHaveCSS('animation-name', 'none');
  await button(en['audio.pause']).click();
  const bar = page.locator('main main span[aria-hidden="true"][style*="translateY"]');
  await expect(bar).toBeVisible();
  const first = await bar.boundingBox();
  const text = await page.locator('.yv-v[v="1"]').first().boundingBox();
  expect(first.x).toBeGreaterThan(text.x + text.width);
  await button(en['audio.nextVerse']).click();
  await expect.poll(async () => (await bar.boundingBox()).y).toBeGreaterThan(first.y);
  expect((await bar.boundingBox()).x).toBe(first.x);
  await expect(bar).toHaveCSS('transition-duration', '0s');
});

for (const label of [en.settingsAriaLabel, 'Search the Bible']) {
  test(`keeps ${label} anchored while audio loads and returns focus to More`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const ready = Promise.withResolvers();
    const button = await openReader(page, {
      mode: 'lyrics',
      recordingReady: { Listener: ready.promise, Alternate: ready.promise, Untimed: ready.promise },
    });
    await button(label).click();
    ready.resolve();
    await expect(button(en['audio.play'])).toBeEnabled();
    await expect(button(label)).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    await expect(button(en.moreMenuAriaLabel)).toBeFocused();
  });
}

test('keeps the bottom toolbar between drawer and footer and scrolls inside a sized block', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const button = await openReader(page, { mode: 'drawer', longVerse: 'First '.repeat(400) });
  await expect(button(en['audio.play'])).toBeEnabled();
  const main = page.locator('main main');
  // Exercise host CSS compositions with the same loaded Reader and catalog.
  await main.evaluate((content) => {
    const toolbar = content.previousElementSibling;
    content.after(toolbar);
    const footer = document.createElement('footer');
    footer.textContent = 'Footer';
    toolbar.after(footer);
    const wrapper = document.createElement('div');
    wrapper.style.height = '160px';
    content.before(wrapper);
    wrapper.append(content);
  });
  expect((await main.boundingBox()).height).toBe(160);
  expect(await main.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await main.evaluate((el) => el.parentElement.replaceWith(el));
  const toolbar = page.locator('[data-yv-audio-toolbar]');
  const footer = page.locator('main footer');
  await expect(button(en.moreMenuAriaLabel)).toBeVisible();
  expect((await toolbar.boundingBox()).y).toBeLessThan((await footer.boundingBox()).y);
  await button(en['audio.play']).click();
  const drawer = page.getByRole('group', { name: 'JHN 1' });
  await expect(drawer).toBeVisible();
  expect((await drawer.boundingBox()).y).toBeLessThan((await toolbar.boundingBox()).y);
  expect((await toolbar.boundingBox()).y).toBeLessThan((await footer.boundingBox()).y);
});

test('scrolls long drawer attribution and follows a searched verse in a new chapter', async ({
  page,
}) => {
  const { dialog, button, media } = await openPlayback(page, {
    mode: 'drawer',
    copyright: 'Attribution '.repeat(800),
    longVerse: 'First '.repeat(400),
  });
  await button(en['audio.pause']).click();
  await dialog.getByRole('button', { name: /Attribution/ }).click();
  const attribution = page.getByRole('dialog', { name: 'Listener' });
  await attribution.hover();
  await page.mouse.wheel(0, 350);
  await expect.poll(() => attribution.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await page.route('**/v1/search-verses**', (route) =>
    route.fulfill({
      json: {
        verses: [{ reference: 'JHN.2.4' }],
        did_you_mean: [],
        search_instead_for: null,
        next_page_token: null,
      },
    }),
  );
  await button('Search the Bible').click();
  const query = page.getByRole('textbox', { name: 'Search the Bible' });
  await query.fill('love');
  await query.press('Enter');
  await page.getByRole('button', { name: /JHN[. ]2[.:]4/i }).click();
  await expect(page.getByRole('slider')).toHaveValue('8');
  await expect(media).toHaveJSProperty('paused', true);
  await button(en['audio.play']).click();
  expect(await playbackPosition(media, '#ListenerJHN.2')).toBeGreaterThanOrEqual(8);
  await expect(page.locator('main main .yv-v[v="4"]').first()).toBeInViewport();
});

test('restores focus only when the ending drawer owns it', async ({ page }) => {
  const { button, media } = await openPlayback(page, {
    mode: 'drawer',
    missingAudioPassageId: 'JHN.2',
  });
  const picker = button(en.changeBibleBookAndChapterAriaLabel);
  const settings = button(en.settingsAriaLabel);
  for (const target of [settings, button(en['audio.pause'])]) {
    if (target !== settings) {
      await button(en.previousChapterAriaLabel).click();
      await button(en['audio.play']).click();
      await expect(media).toHaveJSProperty('paused', false);
    }
    await target.focus();
    await media.evaluate((el) => {
      el.currentTime = 11.9;
    });
    await expect(media).toHaveCount(0);
    await expect(target === settings ? settings : picker).toBeFocused();
  }
});
