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

async function mockBibleCard(context, recordings = ['narrator']) {
  const url = silentAudio(9);
  await context.route('**/v1/audio-bibles**', (route) =>
    route.fulfill({
      json: {
        data: recordings.map((id) => ({
          id,
          title: 'NIV',
          dramatized: false,
          has_timings: true,
          copyright: null,
          organization_id: null,
          bible_ids: [111],
          language_tag: 'en',
        })),
        total_size: recordings.length,
      },
    }),
  );
  await context.route('**/v1/audio-bibles/*/books/*/chapters/1', (route) => {
    const [, id, book] = route
      .request()
      .url()
      .match(/audio-bibles\/([^/]+)\/books\/([^/]+)/);
    const isGenesis = book === 'GEN';
    return route.fulfill({
      json: {
        id: '1',
        passage_id: isGenesis ? 'GEN.1' : 'JHN.1',
        duration_ms: 9000,
        playback_sources: [{ format: 'mp3', url: `${url}#${id}` }],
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
    if (path === '/v1/bibles/111' || path === '/v1/bibles/3034') {
      const niv = path.endsWith('/111');
      const title = niv ? 'New International Version' : 'Berean Standard Bible';
      const abbreviation = niv ? 'NIV' : 'BSB';
      return route.fulfill({
        json: {
          id: niv ? 111 : 3034,
          title,
          abbreviation,
          localized_title: title,
          localized_abbreviation: abbreviation,
          books: ['GEN', 'JHN'],
          language_tag: 'en',
          youversion_deep_link: 'https://bible.com/versions/' + (niv ? 111 : 3034),
        },
      });
    }
    return route.fulfill({ status: 404, json: {} });
  });
}

async function openVerse(page) {
  await page.goto('/#/examples/bible-card');
  const passage = page.getByRole('combobox', { name: 'Passage' });
  await passage.selectOption('JHN.1.1');
  const play = page.getByRole('button', { name: 'Play', exact: true });
  await expect(play).toBeVisible();
  const media = page.locator('audio');
  async function playRecording(id) {
    await play.click();
    await expect
      .poll(() => media.evaluate((element) => new URL(element.src, document.baseURI).hash))
      .toBe('#' + id);
    await expect.poll(() => media.evaluate((element) => element.currentTime)).toBeGreaterThan(0);
  }
  return { passage, play, media, playRecording };
}

async function rejectPlayback(media) {
  await media.evaluate((element) => {
    element.play = () => Promise.reject(new DOMException('Unsupported', 'NotSupportedError'));
  });
}

async function expectReleased(media) {
  expect(await media.evaluate((element) => element.paused && !element.hasAttribute('src'))).toBe(
    true,
  );
}

test('keeps valid playback when the host delays the play promise', async ({ page, context }) => {
  await mockBibleCard(context);
  const { play, media } = await openVerse(page);
  await media.evaluate((element) => {
    const play = element.play.bind(element);
    element.play = async () => {
      await play();
      while (element.currentTime < 0.5) {
        await new Promise((resolve) =>
          element.addEventListener('timeupdate', resolve, { once: true }),
        );
      }
    };
  });
  await play.click();
  await expect.poll(() => media.evaluate((element) => element.currentTime)).toBeGreaterThan(1);
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
});

test('retries a network failure once, plays the alternate and restores exhausted recordings online', async ({
  page,
  context,
}) => {
  await mockBibleCard(context, ['narrator', 'alternate']);
  const { play, media, playRecording } = await openVerse(page);
  for (let attempt = 0; attempt < 2; attempt++) {
    await playRecording('narrator');
    await media.evaluate((element) => {
      Object.defineProperty(element, 'error', {
        configurable: true,
        value: { code: 2, MEDIA_ERR_NETWORK: 2 },
      });
      element.dispatchEvent(new Event('error'));
    });
  }
  await playRecording('alternate');
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await rejectPlayback(media);
  await play.click();
  await expect(media).toHaveCount(0);
  await expect(play).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await playRecording('narrator');
});

test('stops cached playback when the fallback is withdrawn during a failed refresh', async ({
  page,
  context,
}) => {
  await mockBibleCard(context, ['first', 'fallback']);
  await context.route('**/audio-bibles/first/books/JHN/chapters/1', (route) =>
    route.fulfill({ status: 503, json: {} }),
  );
  const { passage, play } = await openVerse(page);
  await passage.selectOption('GEN.1.8-9');
  await expect(page.getByRole('heading', { name: /GEN\.1\.8-9/ })).toBeVisible();

  const withdrawn = Promise.withResolvers();
  await context.route('**/audio-bibles/fallback/books/JHN/chapters/1', async (route) => {
    await withdrawn.promise;
    await route.fulfill({ status: 404, json: {} });
  });
  await passage.selectOption('JHN.1.1');
  await expect(page.getByRole('heading', { name: /JHN\.1\.1/ })).toBeVisible();
  await play.click();
  const media = await page.locator('audio').elementHandle();
  await expect.poll(() => media.evaluate((element) => element.currentTime)).toBeGreaterThan(0);
  withdrawn.resolve();
  await expect(page.locator('audio')).toHaveCount(0);
  await expect(play).toHaveCount(0);
  await expectReleased(media);
});

for (const moveFocus of [false, true]) {
  test(
    moveFocus
      ? 'respects focus moved during audio fallback'
      : 'keeps keyboard focus on the fallback recording',
    async ({ page, context }) => {
      await mockBibleCard(context, ['narrator', 'alternate']);
      const fallback = Promise.withResolvers();
      const release = Promise.withResolvers();
      await context.route('**/audio-bibles/alternate/books/JHN/chapters/1', async (route) => {
        fallback.resolve();
        await release.promise;
        await route.fallback();
      });
      const { passage, play, media, playRecording } = await openVerse(page);
      await rejectPlayback(media);
      await play.focus();
      await page.keyboard.press('Enter');
      await fallback.promise;
      if (moveFocus) await passage.focus();
      release.resolve();
      await expect(play).toBeVisible();
      await expect(moveFocus ? passage : play).toBeFocused();
      await playRecording('alternate');
    },
  );
}

test('matches picker styling, plays verse and range cues, and releases audio on replacement, completion and navigation', async ({
  page,
  context,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mockBibleCard(context);
  await page.goto('/#/examples/bible-card');
  const play = page.getByRole('button', { name: 'Play', exact: true });
  const pause = page.getByRole('button', { name: 'Pause', exact: true });
  const media = page.locator('audio');
  const clock = () =>
    media.evaluate((element) => ({ current: element.currentTime, paused: element.paused }));

  const passage = page.getByRole('combobox', { name: 'Passage' });
  await expect(passage).toHaveValue('JHN.3.16');
  await expect(page.getByRole('button', { name: 'Change Bible version' })).toContainText('BSB');
  await passage.selectOption('JHN.1.1');
  await expect(play).toBeVisible();
  const picker = page.getByRole('button', { name: 'Change Bible version' });
  const readPickerStyle = () =>
    picker.evaluate(async (element) => {
      await Promise.all(element.getAnimations().map((animation) => animation.finished));
      const style = getComputedStyle(element);
      return { background: style.backgroundColor, color: style.color, height: style.height };
    });
  const pickerStyle = await readPickerStyle();
  await expect(play).toHaveCSS('height', pickerStyle.height);
  await expect(play).toHaveCSS('background-color', pickerStyle.background);
  await expect(play).toHaveCSS('color', pickerStyle.color);
  const playIcon = play.locator('svg[aria-hidden="true"] > path');
  await expect(playIcon).toBeVisible();
  await expect(playIcon).toHaveCSS('fill', pickerStyle.color);
  const playBox = await play.boundingBox();
  const pickerBox = await picker.boundingBox();
  expect(Math.abs(pickerBox.x - playBox.x - playBox.width - 8)).toBeLessThan(1);
  await media.evaluate((element) => {
    const playMedia = element.play.bind(element);
    element.play = () => {
      element.dataset.userActive = String(navigator.userActivation.isActive);
      return playMedia();
    };
  });
  await play.click();
  await expect(media).toHaveAttribute('data-user-active', 'true');
  const track = pause.locator('circle').first();
  const ring = pause.locator('circle').last();
  // Compare sRGB pixels regardless of how the browser serializes the theme color.
  const ringColor = () =>
    ring.evaluate((element) => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = getComputedStyle(element).stroke;
      ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data];
    });
  await expect(track).toHaveCSS('stroke', 'rgb(224, 222, 222)');
  expect(await ringColor()).toEqual([242, 59, 34, 255]);
  await expect(ring).toHaveCSS('stroke-width', '2px');
  await expect(ring).toHaveCSS('vector-effect', 'non-scaling-stroke');
  await expect(pause).toHaveCSS('transition-property', 'none');
  const arc = await ring.evaluate((element) => {
    const point = element.getPointAtLength(element.getTotalLength() / 4);
    const position = new DOMPoint(point.x, point.y).matrixTransform(element.getScreenCTM());
    const bounds = element.getBoundingClientRect();
    return {
      x: (position.x - bounds.left) / bounds.width,
      y: (position.y - bounds.top) / bounds.height,
    };
  });
  expect(arc.x).toBeCloseTo(1);
  expect(arc.y).toBeCloseTo(0.5);
  await expect.poll(async () => (await clock()).current).toBeGreaterThan(0);
  expect((await clock()).current).toBeLessThan(1.5);
  await pause.click();
  const pausedAt = (await clock()).current;
  expect((await clock()).paused).toBe(true);
  await play.click();
  await expect.poll(async () => (await clock()).current).toBeGreaterThan(pausedAt);

  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 820, height: 420 });
  await page
    .getByRole('radio', { name: 'Hidden' })
    .evaluate((element) => element.scrollIntoView({ block: 'end' }));
  await expect(pause).not.toBeInViewport();
  const offscreenAt = (await clock()).current;
  await expect.poll(async () => (await clock()).current).toBeGreaterThan(offscreenAt);
  await page.setViewportSize(viewport);
  const previousMedia = await media.elementHandle();
  expect(
    await previousMedia.evaluate((element) => !element.paused && element.hasAttribute('src')),
  ).toBe(true);
  await passage.selectOption('GEN.1.8-9');
  await expect(play).toBeVisible();
  await expectReleased(previousMedia);
  await expect(media).not.toHaveAttribute('src');
  await page.getByRole('radio', { name: 'Dark', exact: true }).click();
  const darkPicker = await readPickerStyle();
  await page.getByRole('radio', { name: 'Hidden' }).click();
  await expect(picker).toHaveCount(0);
  await expect(play).toHaveCSS('background-color', darkPicker.background);
  await expect(playIcon).toHaveCSS('fill', darkPicker.color);
  await play.click();
  await expect(track).toHaveCSS('stroke', 'rgb(79, 77, 77)');
  expect(await ringColor()).toEqual([242, 59, 34, 255]);
  await pause.click();

  await page.getByRole('radio', { name: 'Custom colors' }).click();
  await page.getByRole('radio', { name: 'Light', exact: true }).click();
  const playWithCustomColors = async () => {
    await expect(play).toHaveCSS('background-color', 'rgb(58, 49, 100)');
    await expect(playIcon).toHaveCSS('fill', 'rgb(255, 246, 196)');
    await play.click();
    await expect(pause).toHaveCSS('color', 'rgb(255, 246, 196)');
    await expect(track).toHaveCSS('stroke', 'rgb(113, 99, 138)');
    await expect(ring).toHaveCSS('stroke', 'rgb(255, 197, 81)');
  };
  await playWithCustomColors();
  await pause.click();
  // Reset the paused clip before observing the next fresh seek.
  await passage.selectOption('JHN.1.1');
  await passage.selectOption('GEN.1.8-9');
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
  await playWithCustomColors();
  await expect
    .poll(async () => Number(await media.getAttribute('data-started-at')))
    .toBeGreaterThanOrEqual(2.5);
  expect(Number(await media.getAttribute('data-started-at'))).toBeLessThan(2.75);
  await expect(page.getByRole('progressbar', { name: 'Playback progress' })).toBeAttached();
  await expect(play).toBeVisible({ timeout: 5000 });
  expect(Number(await media.getAttribute('data-paused-at'))).toBeGreaterThanOrEqual(5.5);
  expect(Number(await media.getAttribute('data-paused-at'))).toBeLessThan(5.8);
  await expect(media).not.toHaveAttribute('src');

  await play.click();
  await expect.poll(async () => (await clock()).current).toBeGreaterThan(2.5);
  // Simulate an external seek before the selected range during playback and pause.
  const seekBeforeClip = () =>
    media.evaluate((element) => {
      element.currentTime = 0;
    });
  await seekBeforeClip();
  await expect
    .poll(async () => (await clock()).current, { timeout: 1500 })
    .toBeGreaterThanOrEqual(2.5);
  await pause.click();
  await seekBeforeClip();
  await expect.poll(async () => (await clock()).current).toBe(2.5);
  expect((await clock()).paused).toBe(true);
  await play.click();
  await expect.poll(async () => (await clock()).current).toBeGreaterThan(2.5);
  const activeMedia = await media.elementHandle();
  await page.getByRole('link', { name: 'Examples', exact: true }).first().click();
  await expect(media).toHaveCount(0);
  await expectReleased(activeMedia);
});
