import assert from 'node:assert/strict';
import { test } from 'playwright/test';

test.use({ viewport: { width: 1440, height: 900 } });

test('browse, paginate, search, and open verse images without losing navigation or focus', async ({
  context,
  page,
}) => {
  test.setTimeout(60_000);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const first = {
    id: 'art/first image',
    image_url: 'https://sample-art.test/first.svg',
    passage_id: 'JHN.3.16',
    attribution: 'Sample artwork',
    language_tag: 'en',
    width: 400,
    height: 400,
    aspect_ratio: 1,
  };
  const second = { ...first, id: 'second', passage_id: 'GEN.1.1' };
  const slow = { ...first, id: 'slow', passage_id: 'PSA.23.1' };
  const slowStarted = Promise.withResolvers();
  const releaseSlow = Promise.withResolvers();
  let failSearch = true;

  await context.route('https://sample-art.test/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><rect width="400" height="400" fill="teal"/></svg>',
    }),
  );
  await context.route('**/v1/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/v1/images') {
      const token = url.searchParams.get('page_token');
      const data = token === 'empty-page' ? [] : token === 'last-page' ? [first, second] : [first];
      return route.fulfill({
        json: {
          data,
          next_page_token:
            token === 'last-page' ? null : token === 'empty-page' ? 'last-page' : 'empty-page',
        },
      });
    }
    if (url.pathname === '/v1/search-images') {
      const query = url.searchParams.get('query');
      if (query === 'slow') {
        slowStarted.resolve();
        await releaseSlow.promise;
      }
      if (query === 'error' && failSearch) {
        failSearch = false;
        return route.fulfill({ status: 400, json: { message: 'Search unavailable' } });
      }
      const image = query === 'slow' ? slow : second;
      return route.fulfill({
        json: {
          images: query === 'empty' ? [] : [{ id: image.id, passage_id: image.passage_id }],
          next_page_token: null,
        },
      });
    }
    if (url.pathname.startsWith('/v1/images/')) {
      const id = decodeURIComponent(url.pathname.slice('/v1/images/'.length));
      const image = [first, second, slow].find((item) => item.id === id);
      return image
        ? route.fulfill({ json: image })
        : route.fulfill({ status: 404, json: { message: 'Image not found' } });
    }
    if (url.pathname.includes('/passages/')) {
      return route.fulfill({
        json: {
          id: 'JHN.3.16',
          reference: 'John 3:16',
          content:
            '<div class="verse" data-usfm="JHN.3.16"><span class="content">For God so loved the world.</span></div>',
        },
      });
    }
    return route.fulfill({ status: 404, json: {} });
  });

  await page.goto('/#/content/images');
  const gallery = page.getByRole('list', { name: 'Verse images' });
  const tile = page.getByRole('link', { name: 'View image for John 3:16', exact: true });
  await tile.waitFor();
  await page.getByRole('button', { name: 'Load more images' }).click();
  await page.getByRole('button', { name: 'Load more images' }).waitFor();
  assert.equal(
    await gallery.getByRole('link').count(),
    1,
    'an empty page must retain earlier images',
  );
  await page.getByRole('button', { name: 'Load more images' }).click();
  await page.getByRole('link', { name: 'View image for Genesis 1:1', exact: true }).waitFor();
  assert.equal(await gallery.getByRole('link').count(), 2, 'pagination appends and deduplicates');
  assert.equal(await page.getByRole('button', { name: 'Load more images' }).count(), 0);

  await tile.click();
  await page.getByRole('dialog', { name: 'Verse image' }).waitFor();
  assert.match(page.url(), /#\/content\/image\/art%2Ffirst%20image$/);
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await page.getByRole('status').filter({ hasText: 'Image link copied' }).waitFor();
  assert.equal(
    await page.evaluate(() => navigator.clipboard.readText()),
    'https://sample-art.test/first.svg?size=full',
  );
  await page.keyboard.press('Tab');
  assert.equal(
    await page.getByRole('dialog').evaluate((dialog) => dialog.contains(document.activeElement)),
    true,
  );
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal(await tile.evaluate((element) => document.activeElement === element), true);
  await page.goBack();
  await page.getByRole('dialog').waitFor();
  await page.goForward();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });

  const input = page.getByRole('textbox', { name: 'Search by verse reference' });
  const loadingStatus = await page.getByRole('status').elementHandle();
  await input.fill('slow');
  await input.press('Enter');
  await slowStarted.promise;
  assert.equal(await loadingStatus.textContent(), 'Loading images');
  await input.fill('new');
  await input.press('Enter');
  await page.getByRole('link', { name: 'View image for Genesis 1:1', exact: true }).waitFor();
  assert.equal(await loadingStatus.textContent(), '');
  const oldResponse = page.waitForResponse(
    (response) => new URL(response.url()).searchParams.get('query') === 'slow',
  );
  releaseSlow.resolve();
  await (await oldResponse).finished();
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  assert.equal(
    await gallery.innerText(),
    'Genesis 1:1',
    'a late search must not replace newer results',
  );

  await page
    .getByRole('navigation', { name: 'Primary' })
    .getByRole('link', { name: 'Examples', exact: true })
    .click();
  await page.getByRole('heading', { name: 'Examples', exact: true }).waitFor();
  await page
    .getByRole('navigation', { name: 'Primary' })
    .getByRole('link', { name: 'Content', exact: true })
    .click();
  await page
    .getByRole('navigation', { name: 'Content type' })
    .getByRole('link', { name: 'Images' })
    .click();
  assert.equal(await input.inputValue(), 'new', 'search survives a destination round trip');
  await input.fill('empty');
  await input.press('Enter');
  await page.getByRole('status').filter({ hasText: 'No images for' }).waitFor();
  assert.equal(await gallery.getByRole('link').count(), 0);
  await input.fill('error');
  await input.press('Enter');
  await page.getByRole('alert').waitFor();
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByRole('link', { name: 'View image for Genesis 1:1', exact: true }).waitFor();
  assert.equal(await page.getByRole('alert').count(), 0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('link', { name: 'View image for Genesis 1:1', exact: true }).click();
  await page.getByRole('button', { name: 'Read in Bible' }).waitFor();
  assert.equal(
    await page.getByRole('dialog').evaluate((dialog) => dialog.scrollWidth <= dialog.clientWidth),
    true,
    'narrow viewer has no horizontal overflow',
  );
  await page.getByRole('button', { name: 'Read in Bible' }).click();
  await page.waitForURL('**/#/bible');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert.equal(
    await page.getByRole('navigation', { name: 'Primary' }).count(),
    1,
    'reader remains available after leaving the viewer',
  );
  await page.goto('/#/content/image/missing');
  await page.reload();
  await page.getByRole('dialog').getByText('Image not found').waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await page.waitForFunction(
    () => document.activeElement?.getAttribute('aria-label') === 'Search by verse reference',
  );
  assert.equal(
    await input.evaluate((element) => document.activeElement === element),
    true,
    'a failed deep link returns focus to search',
  );
});
