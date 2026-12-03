import assert from 'node:assert/strict';
import { test } from 'playwright/test';

test.use({ viewport: { width: 1440, height: 900 } });

const org = '11111111-2222-4333-8444-555555555555';
const thumb = 'https://sample-art.test/thumb.svg';
const video = (id, title, runtime, passage) => ({
  id,
  title,
  description: `${title} description`,
  passage_id: passage,
  language_tag: 'en',
  runtime,
  orientation: 'landscape',
  thumbnail: { url: thumb, width: 640, height: 360 },
  playback_sources: [],
  playback_preview_sources: [],
  share_url: `https://share.test/${id}`,
});
const videos = [
  video('v/one', 'The Birth of Jesus', 384, 'LUK.2.1'),
  video('two', 'The Prodigal Son', 125, 'LUK.15.11'),
  video('three', 'The Lord Is My Shepherd', 268, 'PSA.23.1'),
];
const playlists = [
  {
    id: 10,
    title: 'Gospel of Luke',
    description: 'Luke in episodes.',
    type: 'series',
    total: 2,
    videos: ['v/one', 'two'],
  },
  {
    id: 20,
    title: 'Psalms Explained',
    description: null,
    type: 'series',
    total: 1,
    videos: ['three'],
  },
];

test('browse video collections, open a collection and a video, and read its passage', async ({
  context,
  page,
}) => {
  const requested = [];
  await context.route('https://sample-art.test/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="teal"/></svg>',
    }),
  );
  await context.route('**/v1/**', (route) => {
    const url = new URL(route.request().url());
    requested.push(url.pathname);
    if (url.pathname === `/v1/organizations/${org}/playlists`) {
      return route.fulfill({
        json: { data: playlists.map(({ id }) => ({ id })), next_page_token: null },
      });
    }
    const playlist = url.pathname.match(/\/playlists\/(\d+)$/);
    if (playlist) {
      const found = playlists.find((item) => item.id === Number(playlist[1]));
      return found ? route.fulfill({ json: found }) : route.fulfill({ status: 404, json: {} });
    }
    if (url.pathname.startsWith('/v1/videos/')) {
      const id = decodeURIComponent(url.pathname.slice('/v1/videos/'.length));
      const found = videos.find((item) => item.id === id);
      return found ? route.fulfill({ json: found }) : route.fulfill({ status: 404, json: {} });
    }
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto('/#/content');
  await page.getByRole('heading', { name: 'Gospel of Luke' }).waitFor();
  assert.equal(await page.getByRole('note').count(), 0, 'live catalog hides the sample notice');
  await page.getByRole('link', { name: /Psalms Explained/ }).waitFor();

  await page.getByRole('link', { name: 'View collection' }).click();
  await page.waitForURL('**/#/content/collection/10');
  await page.getByRole('heading', { level: 1, name: 'Gospel of Luke' }).waitFor();
  // 384 + 125 seconds of runtime across the two episodes.
  await page.getByText('8:29', { exact: true }).waitFor();
  await page.getByRole('link', { name: /Luke 2:1/ }).waitFor();
  await page.getByRole('link', { name: /Luke 15:11/ }).waitFor();

  await page.getByRole('link', { name: /The Prodigal Son/ }).click();
  await page.waitForURL('**/#/content/collection/10/video/two');
  await page.getByRole('heading', { level: 1, name: 'The Prodigal Son' }).waitFor();
  await page.getByText('Gospel of Luke · Luke 15:11 · 2:05').waitFor();
  await page
    .getByRole('complementary')
    .getByRole('link', { name: /The Birth of Jesus/ })
    .waitFor();
  await page.getByText('This video has no source your browser can play.').waitFor();

  await page.goBack();
  await page.getByRole('heading', { level: 1, name: 'Gospel of Luke' }).waitFor();
  await page.goForward();
  await page.getByRole('heading', { level: 1, name: 'The Prodigal Son' }).waitFor();

  await page.getByRole('button', { name: 'Read in Bible' }).click();
  await page.waitForURL('**/#/bible');

  await page.goto('/#/content/video/missing');
  await page.getByRole('status').filter({ hasText: 'Video not found' }).waitFor();
  assert.equal(
    await page.getByRole('link', { name: 'Back to Videos' }).getAttribute('href'),
    '#/content',
  );
  assert.ok(requested.includes('/v1/videos/missing'));
  assert.ok(
    requested.includes(`/v1/videos/${encodeURIComponent('v/one')}`),
    'opaque ids are encoded',
  );
});
