import { expect, test } from 'playwright/test';

function silentAudio(seconds) {
  const sampleRate = 8000;
  const bytes = sampleRate * seconds * 2;
  const wav = Buffer.alloc(44 + bytes);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + bytes, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(bytes, 40);
  return `data:audio/wav;base64,${wav.toString('base64')}`;
}

test('plays the card range from its cue and stops on clip end or navigation', async ({
  page,
  context,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const url = silentAudio(9);
  await context.route('**/v1/audio-bibles**', (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: 'narrator',
            title: 'NIV',
            dramatized: false,
            has_timings: true,
            copyright: null,
            organization_id: null,
            bible_ids: [111],
            language_tag: 'en',
          },
        ],
        total_size: 1,
      },
    }),
  );
  await context.route('**/v1/audio-bibles/narrator/books/*/chapters/1', (route) => {
    const isGenesis = route.request().url().includes('/GEN/');
    return route.fulfill({
      json: {
        id: '1',
        passage_id: isGenesis ? 'GEN.1' : 'JHN.1',
        duration_ms: 9000,
        playback_sources: [{ format: 'mp3', url }],
        timings: isGenesis
          ? [{ passage_id: 'GEN.1.8-9', start_ms: 2500, end_ms: 5500 }]
          : [{ passage_id: 'JHN.1.1', start_ms: 1500, end_ms: 5500 }],
      },
    });
  });
  await context.route('**/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith('/v1/audio-bibles')) return route.fallback();
    const passageId = path.match(/\/passages\/([^/]+)$/)?.[1];
    if (passageId) {
      return route.fulfill({
        json: { id: passageId, reference: passageId, content: 'Scripture text' },
      });
    }
    if (path === '/v1/bibles/111') {
      return route.fulfill({
        json: {
          id: 111,
          title: 'New International Version',
          abbreviation: 'NIV',
          localized_title: 'New International Version',
          localized_abbreviation: 'NIV',
          books: ['GEN', 'JHN'],
          language_tag: 'en',
          youversion_deep_link: 'https://bible.com/versions/111',
        },
      });
    }
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto('/#/examples/bible-card');
  const play = page.getByRole('button', { name: 'Play', exact: true });
  const pause = page.getByRole('button', { name: 'Pause', exact: true });
  const media = page.locator('audio');
  const clock = () =>
    media.evaluate((element) => ({ current: element.currentTime, paused: element.paused }));

  await expect(play).toBeVisible();
  const picker = page.getByRole('button', { name: 'Change Bible version' });
  const pickerStyle = await picker.evaluate((element) => {
    const style = getComputedStyle(element);
    return { background: style.backgroundColor, color: style.color, height: style.height };
  });
  await expect(play).toHaveCSS('height', pickerStyle.height);
  await expect(play).toHaveCSS('background-color', pickerStyle.background);
  await expect(play).toHaveCSS('color', pickerStyle.color);
  const playIcon = play.locator('svg[aria-hidden="true"] > path');
  await expect(playIcon).toBeVisible();
  await expect(playIcon).toHaveCSS('fill', pickerStyle.color);
  const playBox = await play.boundingBox();
  const pickerBox = await picker.boundingBox();
  expect(Math.abs(pickerBox.x - playBox.x - playBox.width - 8)).toBeLessThan(1);
  await page.screenshot({ path: testInfo.outputPath('bible-card-audio-default.png') });
  await play.click();
  const track = pause.locator('circle').first();
  const ring = pause.locator('circle').last();
  await expect(track).toHaveCSS('stroke', 'rgb(224, 222, 222)');
  await expect(ring).toHaveCSS('stroke', 'rgb(242, 59, 34)');
  await expect(ring).toHaveAttribute('stroke-width', '2');
  await expect(pause).toHaveCSS('transition-property', 'none');
  await expect.poll(async () => (await clock()).current).toBeGreaterThan(0);
  expect((await clock()).current).toBeLessThan(1.5);
  await pause.click();
  const pausedAt = (await clock()).current;
  expect((await clock()).paused).toBe(true);
  await play.click();
  await expect.poll(async () => (await clock()).current).toBeGreaterThan(pausedAt);

  await page.getByRole('combobox', { name: 'Passage' }).selectOption('GEN.1.8-9');
  await expect(play).toBeVisible();
  await expect(media).not.toHaveAttribute('src');
  await page.getByRole('radio', { name: 'Hidden' }).click();
  await page.getByRole('radio', { name: 'Dark', exact: true }).click();
  await play.click();
  await expect(track).toHaveCSS('stroke', 'rgb(79, 77, 77)');
  await expect(ring).toHaveCSS('stroke', 'rgb(242, 59, 34)');
  await pause.click();

  await page.getByRole('radio', { name: 'Custom colors' }).click();
  await page.getByRole('radio', { name: 'Light', exact: true }).click();
  await expect(play).toHaveCSS('background-color', 'rgb(58, 49, 100)');
  // Reset the paused clip before observing the next fresh seek.
  await page.getByRole('combobox', { name: 'Passage' }).selectOption('JHN.1.1');
  await page.getByRole('combobox', { name: 'Passage' }).selectOption('GEN.1.8-9');
  await expect(play).toBeVisible();
  await page.getByRole('radio', { name: 'Dark', exact: true }).click();

  await media.evaluate((element) => {
    const pauseMedia = element.pause.bind(element);
    element.pause = () => {
      element.dataset.pausedAt = String(element.currentTime);
      pauseMedia();
    };
    element.addEventListener(
      'playing',
      () => {
        element.dataset.startedAt = String(element.currentTime);
      },
      { once: true },
    );
  });
  await play.click();
  await expect
    .poll(async () => Number(await media.getAttribute('data-started-at')))
    .toBeGreaterThanOrEqual(2.5);
  expect(Number(await media.getAttribute('data-started-at'))).toBeLessThan(2.75);
  await expect(page.getByRole('progressbar', { name: 'Playback progress' })).toBeAttached();
  await expect(pause).toHaveCSS('background-color', 'rgb(58, 49, 100)');
  await expect(pause).toHaveCSS('color', 'rgb(255, 246, 196)');
  await expect(track).toHaveCSS('stroke', 'rgb(113, 99, 138)');
  await expect(ring).toHaveCSS('stroke', 'rgb(255, 197, 81)');
  await page.screenshot({ path: testInfo.outputPath('bible-card-audio-custom.png') });
  await expect(play).toBeVisible({ timeout: 5000 });
  expect(Number(await media.getAttribute('data-paused-at'))).toBeGreaterThanOrEqual(5.5);
  expect(Number(await media.getAttribute('data-paused-at'))).toBeLessThan(5.8);
  await expect(media).not.toHaveAttribute('src');

  await play.click();
  await expect.poll(async () => (await clock()).current).toBeGreaterThan(2.5);
  const activeMedia = await media.elementHandle();
  await page.getByRole('link', { name: 'Examples', exact: true }).first().click();
  await expect(media).toHaveCount(0);
  expect(
    await activeMedia.evaluate((element) => element.paused && !element.hasAttribute('src')),
  ).toBe(true);
});
