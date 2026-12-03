import assert from 'node:assert/strict';
import { test } from 'playwright/test';

test.use({ viewport: { width: 1440, height: 900 } });

test('signed-in profile shows the account card, expandable settings, and signs out', async ({
  context,
  page,
}) => {
  await context.route('https://sample-art.test/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="teal"/></svg>',
    }),
  );
  await context.route('**/v1/**', (route) => route.fulfill({ status: 404, json: {} }));
  // An unexpired token lets the provider restore the session without a refresh request.
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('accessToken', 'test-access');
    localStorage.setItem('refreshToken', 'test-refresh');
    localStorage.setItem('expiryDate', new Date(Date.now() + 3_600_000).toISOString());
    localStorage.setItem(
      'userInfo',
      JSON.stringify({
        id: 'user-42',
        name: 'Jordan Smith',
        email: 'jordan@example.com',
        avatar_url: 'https://sample-art.test/avatar-{width}x{height}.svg',
      }),
    );
  });

  await page.goto('/#/profile');
  const card = page.getByRole('region', { name: 'Account' });
  await card.getByText('Jordan Smith').waitFor();
  await card.getByText('jordan@example.com').waitFor();
  assert.equal(await card.locator('img').count(), 1, 'avatar image renders');

  const accountRow = page.getByRole('button', { name: 'Account' });
  const settingsRow = page.getByRole('button', { name: 'Settings' });
  assert.equal(await accountRow.getAttribute('aria-expanded'), 'false');
  await accountRow.click();
  assert.equal(await accountRow.getAttribute('aria-expanded'), 'true');
  await page.getByText('user-42', { exact: true }).waitFor();
  await accountRow.click();
  await page.getByText('user-42', { exact: true }).waitFor({ state: 'hidden' });

  await settingsRow.click();
  await page.getByText('Dark', { exact: true }).click();
  await page.waitForFunction(() => document.documentElement.classList.contains('dark'));
  assert.equal(await page.getByRole('radio', { name: 'Dark' }).isChecked(), true);
  await page.getByText('Light', { exact: true }).click();
  await page.waitForFunction(() => !document.documentElement.classList.contains('dark'));

  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('heading', { name: 'Your profile' }).waitFor();
  assert.equal(await page.getByText('Jordan Smith').count(), 0);
});
