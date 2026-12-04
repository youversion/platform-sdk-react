import assert from 'node:assert/strict';
import { test } from 'playwright/test';

test.use({ viewport: { width: 1440, height: 900 } });

const art = 'https://sample-art.test';
const image = (id, passage) => ({
  id,
  image_url: `${art}/${id}.svg`,
  passage_id: passage,
  attribution: 'Sample artwork',
  language_tag: 'en',
  width: 400,
  height: 400,
  aspect_ratio: 1,
});
const video = (id, title, passage) => ({
  id,
  title,
  description: null,
  passage_id: passage,
  language_tag: 'en',
  runtime: 125,
  orientation: 'landscape',
  thumbnail: { url: `${art}/thumb.svg`, width: 640, height: 360 },
  playback_sources: [],
  playback_preview_sources: [],
  share_url: null,
});

function dayOfYear(date) {
  const start = Date.UTC(date.getFullYear(), 0, 0);
  return Math.round(
    (Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - start) / 86_400_000,
  );
}

async function mockApi(context, requests) {
  await context.route(`${art}/**`, (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="teal"/></svg>',
    }),
  );
  await context.route('**/v1/**', (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    const votd = url.pathname.match(/^\/v1\/verse-of-the-days\/(\d+)$/);
    if (votd) {
      const day = Number(votd[1]);
      // Today has a curated image; later days only have a passage.
      return route.fulfill({
        json: {
          day,
          passage_id: `PSA.23.${day % 6}`,
          image_id: day === dayOfYear(new Date()) ? 'curated' : null,
        },
      });
    }
    if (url.pathname === '/v1/images/curated') {
      return route.fulfill({ json: image('curated', 'PSA.23.1') });
    }
    if (url.pathname === '/v1/images') {
      const passage = url.searchParams.get('passage_id');
      // The curated image also appears in the passage results; the stack lists it once.
      return route.fulfill({
        json: {
          data: [
            image('curated', passage),
            image('by-passage', passage),
            image('by-passage-2', passage),
          ],
          next_page_token: null,
        },
      });
    }
    const passage = url.pathname.match(/\/passages\/([^/]+)$/);
    if (passage) {
      const id = decodeURIComponent(passage[1]);
      const version = url.pathname.match(/\/bibles\/(\d+)\//)?.[1];
      const prefix = version === '128' ? 'Ref es ' : 'Ref ';
      return route.fulfill({ json: { id, reference: `${prefix}${id}`, content: 'Text' } });
    }
    if (url.pathname === '/v1/search-videos') {
      const query = url.searchParams.get('query');
      const videos =
        // A verse search asks for its book; only Luke 15 videos may survive the verse filter.
        query === 'Luke'
          ? [
              video('prodigal', 'The Prodigal Son', 'LUK.15.11'),
              video('birth', 'The Birth of Jesus', 'LUK.2.1-20'),
              video('sheep', 'The Lost Sheep', 'LUK.15.3'),
            ]
          : query === 'creation'
            ? [video('genesis', 'Creation', 'GEN.1.1')]
            : query === 'Genesis'
              ? [video('abraham', 'Abraham', 'GEN.12.1')]
              : [];
      return route.fulfill({
        json: { videos, did_you_mean: [], search_instead_for: null, next_page_token: null },
      });
    }
    return route.fulfill({ status: 404, json: {} });
  });
}

test('verse of the day stacks artwork, cycles it, and steps through five dates', async ({
  context,
  page,
}) => {
  const requests = [];
  await mockApi(context, requests);
  const today = dayOfYear(new Date());
  // Count days on the calendar, as the app does, so the year's last days wrap to 1, 2, ...
  const dayAfter = (offset) => {
    const now = new Date();
    return dayOfYear(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset));
  };
  const artwork = page.locator('img[alt^="Verse of the day artwork"]');

  await page.goto('/#/examples/votd');
  assert.equal(
    await page.getByRole('tab', { name: 'Card', exact: true }).getAttribute('aria-selected'),
    'true',
  );
  await page.getByRole('tab', { name: 'Image', exact: true }).click();
  await page.getByRole('heading', { name: `Ref PSA.23.${today % 6}` }).waitFor();
  assert.equal(await artwork.getAttribute('src'), `${art}/curated.svg?size=full`);
  await page.getByText('Image 1 of 3').waitFor();
  await page.getByRole('button', { name: 'Next image' }).click();
  await page.getByText('Image 2 of 3').waitFor();
  assert.equal(await artwork.getAttribute('src'), `${art}/by-passage.svg?size=full`);
  // Sending the last card back brings the curated image to the top again.
  await page.getByRole('button', { name: 'Next image' }).click();
  await page.getByText('Image 3 of 3').waitFor();
  await page.getByRole('button', { name: 'Next image' }).click();
  await page.getByText('Image 1 of 3').waitFor();
  assert.equal(await artwork.getAttribute('src'), `${art}/curated.svg?size=full`);
  // Dragging the top card sideways and letting go tucks it behind the stack.
  const box = await artwork.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 180, box.y + box.height / 2, { steps: 12 });
  await page.mouse.up();
  await page.getByText('Image 2 of 3').waitFor();
  assert.equal(await artwork.getAttribute('src'), `${art}/by-passage.svg?size=full`);
  assert.equal(await page.getByRole('button', { name: 'Previous day' }).isDisabled(), true);
  await page.getByText('1 of 5').waitFor();

  await page.getByRole('button', { name: 'Next day' }).click();
  await page.getByRole('heading', { name: `Ref PSA.23.${dayAfter(1) % 6}` }).waitFor();
  await page.getByText('2 of 5').waitFor();
  await page.waitForFunction(
    (src) =>
      document.querySelector('img[alt^="Verse of the day artwork"]')?.getAttribute('src') === src,
    `${art}/curated.svg?size=full`,
  );
  const lookup = requests.findLast((url) => url.pathname === '/v1/images');
  assert.equal(lookup?.searchParams.get('passage_id'), `PSA.23.${dayAfter(1) % 6}`);

  for (let step = 0; step < 3; step += 1) {
    await page.getByRole('button', { name: 'Next day' }).click();
  }
  await page.getByText('5 of 5').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Next day' }).isDisabled(), true);

  await page.getByRole('button', { name: 'Language: English' }).click();
  await page.getByRole('menuitemradio', { name: 'español' }).click();
  await page.getByRole('heading', { name: `Ref es PSA.23.${dayAfter(4) % 6}` }).waitFor();
  const votdLookup = requests.findLast((url) => url.pathname.startsWith('/v1/verse-of-the-days/'));
  assert.deepEqual(votdLookup?.searchParams.getAll('language_ranges[]'), ['es']);

  await page.getByRole('tab', { name: 'Card', exact: true }).click();
  const screen = page.locator('[data-active-screen]');
  await screen.locator('[data-size="lg"]').waitFor();
  await page.getByRole('radio', { name: 'Small' }).click();
  await screen.locator('[data-size="default"]').waitFor();
});

test('verse of the day shows a retryable error card when artwork fails to load', async ({
  context,
  page,
}) => {
  const requests = [];
  await mockApi(context, requests);
  let failImages = true;
  await context.route('**/v1/images?**', (route) =>
    failImages ? route.abort('failed') : route.fallback(),
  );

  await page.goto('/#/examples/votd');
  await page.getByRole('tab', { name: 'Image', exact: true }).click();
  const alert = page.getByRole('alert');
  await alert.getByText("Couldn't load the artwork").waitFor();
  failImages = false;
  await alert.getByRole('button', { name: 'Try again' }).click();
  await page.locator('img[alt^="Verse of the day artwork"]').waitFor();
  assert.equal(await page.getByRole('alert').count(), 0);
});

test('video cards search a verse reference, switch options, and open the video', async ({
  context,
  page,
}) => {
  const requests = [];
  await mockApi(context, requests);

  await page.goto('/#/examples/video-cards');
  await page.getByText('Find videos for a verse or topic').waitFor();
  const input = page.getByRole('textbox', { name: 'Search by verse or topic' });
  assert.equal(await input.inputValue(), '');
  assert.equal(
    requests.some((url) => url.pathname === '/v1/search-videos'),
    false,
  );
  await input.fill('LUK.15');
  await input.press('Enter');
  await page.getByRole('heading', { name: 'The Prodigal Son' }).waitFor();
  await page.getByText('Related to Ref LUK.15.11').waitFor();
  const search = requests.find((url) => url.pathname === '/v1/search-videos');
  assert.equal(search?.searchParams.get('query'), 'Luke');
  assert.equal(await page.getByRole('button', { name: /The Birth of Jesus/ }).count(), 0);
  assert.deepEqual(search?.searchParams.getAll('organization_ids[]'), [
    '11111111-2222-4333-8444-555555555555',
  ]);

  await page.getByRole('button', { name: /The Lost Sheep/ }).click();
  await page.getByRole('heading', { name: 'The Lost Sheep' }).waitFor();
  assert.equal(
    await page.getByRole('button', { name: /The Lost Sheep/ }).getAttribute('aria-pressed'),
    'true',
  );
  assert.equal(
    await page.getByRole('link', { name: 'Watch The Lost Sheep' }).getAttribute('href'),
    '#/content/video/sheep',
  );

  await input.fill('GEN.1');
  await input.press('Enter');
  await page.getByText('No videos for “GEN.1”').waitFor();

  await input.fill('creation');
  await input.press('Enter');
  await page.getByRole('heading', { name: 'Creation' }).waitFor();
  assert.equal(
    requests.findLast((url) => url.pathname === '/v1/search-videos')?.searchParams.get('query'),
    'creation',
  );
});
