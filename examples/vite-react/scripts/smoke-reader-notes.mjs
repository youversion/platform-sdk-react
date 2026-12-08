import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

import bibles from '../../../packages/ui/src/test/mock-data/bibles.json' with { type: 'json' };
import languages from '../../../packages/ui/src/test/mock-data/languages.json' with { type: 'json' };
import passages from '../../../packages/ui/src/test/mock-data/passages.json' with { type: 'json' };

// Browser tooling is declared by the UI workspace used by this demo.
const { chromium } = createRequire(new URL('../../../packages/ui/package.json', import.meta.url))(
  'playwright',
);

const mockBooks = {
  data: [
    {
      id: 'JHN',
      title: 'John',
      full_title: 'John',
      abbreviation: 'John',
      canon: 'new_testament',
      chapters: [
        {
          id: '1',
          title: '1',
          passage_id: 'JHN.1',
          verses: Array.from({ length: 51 }, (_, index) => ({
            id: String(index + 1),
            title: String(index + 1),
            passage_id: `JHN.1.${index + 1}`,
          })),
        },
      ],
    },
  ],
};

const app = process.argv[2] ?? 'http://127.0.0.1:5176';
const callbackPath = process.argv[3] ?? '/callback';
const api = 'https://notes-smoke.example.test';
const browser = await chromium.launch();
const context = await browser.newContext({
  locale: 'en-US',
  viewport: { width: 1280, height: 900 },
});
context.setDefaultTimeout(8_000);

const requestHeaders = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,POST,PATCH,DELETE,OPTIONS',
};
const alice = { id: 'alice', name: 'Alice', granted: 'profile read_notes' };
const bob = { id: 'bob', name: 'Bob', granted: 'profile' };
const writer = { ...bob, granted: 'profile read_notes write_notes', intermediate: true };
const responses = new Map();
const exchanges = new Map();
const intermediateReturns = new Map();
const notes = [];
const noteMutations = [];
let savedNote;
let rejectNextNoteUpdate = true;
let noteReads = 0;
const highlightWrites = [];
const page = await context.newPage();
await page.addInitScript(() => {
  let queuedStorageEvents;
  window.addEventListener('storage', (event) => {
    if (!queuedStorageEvents || !event.isTrusted) return;
    event.stopImmediatePropagation();
    const { key, oldValue, newValue, url, storageArea } = event;
    queuedStorageEvents.push({ key, oldValue, newValue, url, storageArea });
  });
  window.delayStorageEvents = () => {
    queuedStorageEvents = [];
  };
  window.deliverStorageEvents = () => {
    const queued = queuedStorageEvents;
    queuedStorageEvents = undefined;
    for (const event of queued) window.dispatchEvent(new StorageEvent('storage', event));
    return queued.some(
      ({ key, oldValue, newValue, storageArea }) =>
        storageArea === localStorage &&
        key === 'userInfo' &&
        newValue === null &&
        JSON.parse(oldValue)?.id === 'bob',
    );
  };
});

await context.route('https://fonts.googleapis.com/**', (route) => route.fulfill({ body: '' }));
await context.route(`${api}/**`, async (route) => {
  const request = route.request();
  const url = new URL(request.url());
  const json = (body, status = 200) =>
    route.fulfill({ json: body, headers: requestHeaders, status });
  const navigate = (destination) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<script>location.replace(${JSON.stringify(destination.href)})</script>`,
    });
  if (request.method() === 'OPTIONS')
    return route.fulfill({ headers: requestHeaders, status: 204 });

  switch (url.pathname) {
    case '/auth/authorize': {
      const source = request.frame().page();
      const response = responses.get(source);
      assert.ok(response, 'Expected a hosted auth response');
      responses.delete(source);
      await response.pause;

      const destination = new URL(url.searchParams.get('redirect_uri'));
      assert.equal(destination.origin, new URL(app).origin, 'Expected the local app callback');
      assert.equal(destination.pathname, callbackPath, 'Expected the configured callback path');
      const state = url.searchParams.get('state');
      destination.searchParams.set('state', state);
      if (response.account) {
        const code = randomUUID();
        exchanges.set(code, response.account);
        destination.searchParams.set('code', code);
        if (response.account.intermediate) {
          intermediateReturns.set(state, new URL(destination));
          destination.searchParams.delete('code');
        }
      } else {
        destination.searchParams.set('error', 'access_denied');
      }
      return navigate(destination);
    }
    case '/auth/callback': {
      const state = url.searchParams.get('state');
      const destination = intermediateReturns.get(state);
      assert.ok(destination, 'Expected the state-only OAuth hop');
      // Strict Mode can initiate this navigation again before the browser leaves.
      return navigate(destination);
    }
    case '/auth/token': {
      const code = new URLSearchParams(request.postData()).get('code');
      const account = exchanges.get(code);
      assert.ok(account, 'Expected a token for the issued authorization code');
      exchanges.delete(code);
      if (account.tokenStatus) return json({}, account.tokenStatus);
      const claims = Buffer.from(JSON.stringify({ sub: account.id, name: account.name })).toString(
        'base64url',
      );
      return json({
        access_token: account.accessToken ?? `token-${account.id}`,
        refresh_token: account.refreshToken ?? `refresh-${account.id}`,
        expires_in: 3600,
        id_token: `e30.${claims}.fixture`,
        token_type: 'Bearer',
        scope: account.granted,
      });
    }
    case '/v1/bibles/3034':
      return json({ ...bibles.individual['111'], id: 3034 });
    case '/v1/bibles':
      return json({ data: [{ ...bibles.individual['111'], id: 3034 }], next_page_token: null });
    case '/v1/languages':
      return json(languages);
    case '/v1/bibles/3034/books':
      return json(mockBooks);
    case '/v1/bibles/3034/passages/JHN.1':
      return json({ ...passages['JHN.1'], bible_id: 3034 });
    case '/v1/highlights':
      if (request.method() === 'POST') {
        const highlight = request.postDataJSON();
        highlightWrites.push(highlight);
        return json(highlight, 201);
      }
      return json({ data: [] });
    case '/v1/notes': {
      if (request.method() === 'GET') {
        noteReads += 1;
        return json({ data: savedNote ? [savedNote] : [] });
      }
      assert.equal(request.method(), 'POST', 'Expected a supported Notes operation');
      const body = request.postDataJSON();
      notes.push({ body, authorization: request.headers()['authorization'] });
      savedNote = { ...body, id: 'smoke-note' };
      return json(savedNote, 201);
    }
    case '/v1/notes/smoke-note': {
      assert.ok(savedNote, 'Expected an existing note');
      const authorization = request.headers()['authorization'];
      if (request.method() === 'PATCH') {
        const body = request.postDataJSON();
        noteMutations.push({ method: 'PATCH', authorization, body });
        if (rejectNextNoteUpdate) {
          rejectNextNoteUpdate = false;
          return json({}, 403);
        }
        savedNote = { ...savedNote, ...body };
        return json(savedNote);
      }
      assert.equal(request.method(), 'DELETE');
      noteMutations.push({ method: 'DELETE', authorization });
      savedNote = undefined;
      return route.fulfill({ headers: requestHeaders, status: 204 });
    }
    default:
      return route.fulfill({ body: '', headers: requestHeaders });
  }
});

function prepareSignIn(source, account, pause) {
  responses.set(source, { account, pause });
  return source
    .waitForRequest((request) => request.url().startsWith(`${api}/auth/authorize?`))
    .then((request) => new URL(request.url()).searchParams);
}

function checkScopes(params, expected) {
  assert.deepEqual(params.get('scope').split(' ').sort(), [...expected].sort());
}

// The app's account controls live on its Profile screen. Screens switch by hash, which keeps the
// reader mounted with its selection, so these helpers visit Profile and return to Bible.
const appOrigin = new URL(app).origin;

async function onProfile(source, target) {
  const deadline = Date.now() + 8_000;
  for (;;) {
    try {
      // Retry across OAuth redirects, which replace the document mid-check.
      await source.evaluate((origin) => {
        if (window.location.origin === origin && window.location.hash !== '#/profile')
          window.location.hash = '#/profile';
      }, appOrigin);
      await target(source).waitFor({ timeout: 500 });
      return;
    } catch (error) {
      if (Date.now() > deadline) throw error;
    }
  }
}

async function toBible(source) {
  await source.evaluate(() => {
    window.location.hash = '#/bible';
  });
}

const signInButton = (source) =>
  source.getByRole('button', { name: /sign in/i }).and(source.locator('button:enabled'));
const signOutButton = (source) => source.getByRole('button', { name: 'Sign out' });

async function signedOut(source) {
  await onProfile(source, signInButton);
  await toBible(source);
}

async function signedInAs(source, name) {
  await onProfile(source, (page) => page.getByText(name, { exact: true }).first());
  await toBible(source);
}

async function signIn(source) {
  await onProfile(source, signInButton);
  await signInButton(source).click();
}

async function signOut(source) {
  await onProfile(source, signOutButton);
  await signOutButton(source).click();
  await signedOut(source);
}

const menu = (source) => source.getByRole('dialog', { name: 'Verse actions' });
const editor = (source) => source.getByRole('textbox', { name: 'Add Note…' });
const composer = (source, reference) =>
  source.getByRole('dialog', { name: reference, exact: true });

async function selectVerses(source, verses) {
  for (const verse of verses) await source.locator(`.yv-v[v="${verse}"]`).first().click();
}

async function selectedVerses(source) {
  const numbers = await source
    .locator('.yv-v-selected[v]')
    .evaluateAll((verses) => verses.map((verse) => Number(verse.getAttribute('v'))));
  return [...new Set(numbers)].sort((a, b) => a - b);
}

async function beginNote(source) {
  await menu(source).getByRole('button', { name: 'Save', exact: true }).click();
}

const readerScopes = ['openid', 'profile', 'read_notes', 'write_notes'];
const profileScopes = ['openid', 'profile', 'email'];

try {
  await page.goto(app, { waitUntil: 'domcontentloaded' });
  await selectVerses(page, [4, 1]);
  await beginNote(page);
  await page
    .getByText('Save Notes and highlights to your YouVersion account.', { exact: false })
    .waitFor();
  await page.getByRole('button', { name: 'No Thanks' }).click();
  await menu(page).waitFor();
  assert.equal(await editor(page).count(), 0);

  // A real OAuth decline preserves the selection through the return to the app.
  await beginNote(page);
  const declined = prepareSignIn(page, null);
  await page.getByRole('button', { name: 'Yes Please' }).click();
  checkScopes(await declined, readerScopes);
  await page.waitForURL(/error=access_denied/);
  assert.equal(new URL(page.url()).pathname, callbackPath);
  await menu(page).waitFor();
  assert.deepEqual(await selectedVerses(page), [1, 4]);
  assert.equal(await editor(page).count(), 0);

  // A declined highlight attempt must not resume when a new Note is authorized.
  const competing = await context.newPage();
  await competing.goto(app, { waitUntil: 'domcontentloaded' });
  await selectVerses(competing, [1]);
  await menu(competing)
    .getByRole('button', { name: /^(Add \w+|Apply) highlight$/ })
    .first()
    .click();
  const highlightDeclined = prepareSignIn(competing, null);
  await competing.getByRole('button', { name: 'Yes Please' }).click();
  const highlightParams = await highlightDeclined;
  checkScopes(highlightParams, readerScopes);
  assert.equal(highlightParams.get('requested_permissions'), 'highlights');
  await competing.waitForURL(/error=access_denied/);
  await signedOut(competing);
  await competing.goto(app, { waitUntil: 'domcontentloaded' });
  await signedOut(competing);
  await selectVerses(competing, [4, 2]);
  await beginNote(competing);
  const noteAuthorized = prepareSignIn(competing, writer);
  const highlightsRead = competing.waitForResponse(
    (response) => response.url().startsWith(`${api}/v1/highlights?`) && response.ok(),
  );
  await competing.getByRole('button', { name: 'Yes Please' }).click();
  const noteParams = await noteAuthorized;
  checkScopes(noteParams, readerScopes);
  assert.equal(noteParams.get('requested_permissions'), null);
  await highlightsRead;
  await composer(competing, 'John 1:2, John 1:4').waitFor();
  assert.equal(new URL(competing.url()).pathname, callbackPath);
  assert.equal(
    await competing.getByRole('button', { name: 'Continue', includeHidden: true }).count(),
    0,
  );
  assert.deepEqual(highlightWrites, []);
  await composer(competing, 'John 1:2, John 1:4').getByRole('button', { name: 'Cancel' }).click();
  await signOut(competing);
  await competing.close();

  const profile = prepareSignIn(page, alice);
  await signIn(page);
  checkScopes(await profile, profileScopes);
  await signedInAs(page, 'Alice');
  assert.equal(await editor(page).count(), 0);

  // A successful OAuth return that only grants read_notes cannot open a writer.
  await selectVerses(page, [4, 1]);
  const readOnly = prepareSignIn(page, alice);
  await beginNote(page);
  const readOnlyParams = await readOnly;
  checkScopes(readOnlyParams, readerScopes);
  await page.waitForURL(
    (url) =>
      url.pathname === callbackPath &&
      url.searchParams.get('state') === readOnlyParams.get('state'),
  );
  await page.waitForLoadState('domcontentloaded');
  await menu(page).waitFor();
  assert.equal(await editor(page).count(), 0);
  assert.equal(notes.length, 0);

  // A temporary token service failure leaves the prior account and selection intact.
  const unavailable = prepareSignIn(page, { ...alice, tokenStatus: 503 });
  await beginNote(page);
  const unavailableParams = await unavailable;
  checkScopes(unavailableParams, readerScopes);
  await page.waitForURL(
    (url) =>
      url.pathname === callbackPath &&
      url.searchParams.get('state') === unavailableParams.get('state'),
  );
  await page.waitForLoadState('domcontentloaded');
  await signedInAs(page, 'Alice');
  await menu(page).waitFor();
  assert.deepEqual(await selectedVerses(page), [1, 4]);
  assert.equal(notes.length, 0);

  // Alice's old authorization comes back after Bob replaces her session in another tab.
  const other = await context.newPage();
  await other.goto(app, { waitUntil: 'domcontentloaded' });
  await signedInAs(other, 'Alice');
  const releaseOld = Promise.withResolvers();
  const stale = prepareSignIn(page, { ...alice, granted: writer.granted }, releaseOld.promise);
  const continueOld = menu(page)
    .getByRole('button', { name: 'Save', exact: true })
    .click({ noWaitAfter: true });
  checkScopes(await stale, readerScopes);
  await signOut(other);
  const replacement = prepareSignIn(other, bob);
  await signIn(other);
  checkScopes(await replacement, profileScopes);
  await signedInAs(other, 'Bob');
  releaseOld.resolve();
  await continueOld;
  await page.waitForURL(/code=/);
  await signedInAs(page, 'Bob');
  assert.equal(await editor(page).count(), 0);
  assert.equal(notes.length, 0);

  // Bob's successful grant resumes his exact new selection and waits for Save.
  await selectVerses(page, [4, 2]);
  // The app's custom action list opts into Notes while keeping its own action.
  assert.equal(await menu(page).getByRole('button', { name: 'Custom Action' }).count(), 1);
  const accepted = prepareSignIn(page, writer);
  await beginNote(page);
  checkScopes(await accepted, readerScopes);
  await composer(page, 'John 1:2, John 1:4').waitFor();
  assert.equal(notes.length, 0);
  await editor(page).fill('Notes smoke');
  await page.setViewportSize({ width: 390, height: 844 });
  const bounds = await composer(page, 'John 1:2, John 1:4').boundingBox();
  assert.ok(
    bounds && bounds.x >= 12 && bounds.x + bounds.width <= 378,
    `Expected the composer to fit with viewport margins at 390 px, got ${JSON.stringify(bounds)}`,
  );
  const readsBeforeSave = noteReads;
  await composer(page, 'John 1:2, John 1:4')
    .getByRole('button', { name: 'Save', exact: true })
    .click();
  await composer(page, 'John 1:2, John 1:4').waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 1280, height: 900 });
  assert.equal(notes.length, 1);
  assert.equal(notes[0].authorization, 'Bearer token-bob');
  assert.deepEqual(notes[0].body, {
    request_id: notes[0].body.request_id,
    content: 'Notes smoke',
    status: 'private',
    passage: { bible_id: 3034, passage_id: 'JHN.1.2+JHN.1.4' },
  });

  // The post-save chapter read returns the confirmed Note before its marker appears.
  await page.getByRole('button', { name: 'Notes 2', exact: true }).click();
  await composer(page, 'John 1:2').waitFor();
  assert.ok(noteReads > readsBeforeSave, 'Expected a chapter read after Save');
  assert.equal(
    await composer(page, 'John 1:2').getByText('Notes smoke', { exact: true }).count(),
    1,
  );

  // Once the collection catches up, edit from a row tap on the narrow layout.
  savedNote = { ...notes[0].body, id: 'smoke-note' };
  await page.setViewportSize({ width: 390, height: 844 });
  const savedText = composer(page, 'John 1:2').getByText('Notes smoke', { exact: true });
  await savedText.scrollIntoViewIfNeeded();
  const savedRowText = await savedText.boundingBox();
  assert.ok(savedRowText);
  await page.mouse.move(savedRowText.x + 2, savedRowText.y + savedRowText.height / 2);
  await page.mouse.down();
  await page.mouse.move(savedRowText.x + 40, savedRowText.y + savedRowText.height / 2, {
    steps: 6,
  });
  await page.mouse.up();
  assert.ok(await page.evaluate(() => window.getSelection()?.toString()));
  await composer(page, 'John 1:2').waitFor();
  await page.mouse.click(
    savedRowText.x + savedRowText.width / 2,
    savedRowText.y + savedRowText.height / 2,
  );
  const edit = composer(page, 'John 1:2,4');
  await edit.waitFor();
  assert.equal(await editor(page).inputValue(), 'Notes smoke');
  const saveEdit = edit.getByRole('button', { name: 'Save', exact: true });
  assert.equal(await saveEdit.isEnabled(), false);
  await editor(page).fill('Edited Notes smoke');
  await saveEdit.click();
  await edit.getByRole('alert').waitFor();
  const editDeclined = prepareSignIn(page, null);
  await saveEdit.click();
  checkScopes(await editDeclined, readerScopes);
  await page.waitForURL(/error=access_denied/);
  await edit.waitFor();
  assert.equal(await editor(page).inputValue(), 'Edited Notes smoke');
  assert.equal(noteMutations.length, 1);
  await saveEdit.click();
  await edit.waitFor({ state: 'hidden' });
  const expectedPatch = {
    method: 'PATCH',
    authorization: 'Bearer token-bob',
    body: { content: 'Edited Notes smoke' },
  };
  assert.deepEqual(noteMutations, [expectedPatch, expectedPatch]);

  const marker = page.getByRole('button', { name: 'Notes 2', exact: true });
  await marker.click();
  const deleteAction = composer(page, 'John 1:2').getByRole('button', { name: /^Delete\b/ });
  const confirmDelete = composer(page, 'Delete saved note?');
  await deleteAction.click();
  await confirmDelete.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(noteMutations.length, 2);
  await deleteAction.click();
  await confirmDelete.getByRole('button', { name: 'Delete', exact: true }).click();
  await marker.waitFor({ state: 'hidden' });
  assert.deepEqual(noteMutations, [
    expectedPatch,
    expectedPatch,
    { method: 'DELETE', authorization: 'Bearer token-bob' },
  ]);
  await page.setViewportSize({ width: 1280, height: 900 });

  // Restore a real selected verse before checking that delayed sign-out clears it.
  await composer(page, 'John 1:2').getByRole('button', { name: 'Cancel' }).click();
  await composer(page, 'John 1:2').waitFor({ state: 'hidden' });
  await selectVerses(page, [1]);
  assert.deepEqual(await selectedVerses(page), [1]);
  await beginNote(page);
  await composer(page, 'John 1:1').waitFor();

  // A background tab can process Bob's sign-out only after Bob has signed in again.
  await editor(page).fill('Draft from the ended Bob session');
  await page.evaluate(() => window.delayStorageEvents());
  await signOut(other);
  await selectVerses(other, [1]);
  await beginNote(other);
  const signedInAgain = prepareSignIn(other, {
    ...writer,
    accessToken: 'token-new-bob-session',
    refreshToken: 'refresh-new-bob-session',
  });
  await other.getByRole('button', { name: 'Yes Please' }).click();
  checkScopes(await signedInAgain, readerScopes);
  await composer(other, 'John 1:1').waitFor();
  await composer(other, 'John 1:1').getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await editor(page).inputValue(), 'Draft from the ended Bob session');
  assert.ok(await page.evaluate(() => window.deliverStorageEvents()), 'Expected queued sign-out');
  await editor(page).waitFor({ state: 'hidden' });
  await signedInAs(page, 'Bob');
  assert.deepEqual(await selectedVerses(page), []);

  await selectVerses(page, [2]);
  await beginNote(page);
  assert.equal(await editor(page).inputValue(), '');
  await editor(page).fill('Unsaved Bob draft');
  await signOut(other);
  await editor(page).waitFor({ state: 'hidden' });
  await signedOut(page);
  assert.equal(notes.length, 1);

  // A reader with only read_notes can request write permission but cannot delete the note.
  savedNote = { ...notes[0].body, id: 'smoke-note', content: 'A read-only saved note' };
  const readOnlyAgain = prepareSignIn(page, alice);
  await signIn(page);
  checkScopes(await readOnlyAgain, profileScopes);
  await signedInAs(page, 'Alice');
  await marker.click();
  await composer(page, 'John 1:2')
    .getByRole('button', { name: /^Delete\b/ })
    .click();
  const deniedDelete = prepareSignIn(page, null);
  await confirmDelete.getByRole('button', { name: 'Delete', exact: true }).click();
  checkScopes(await deniedDelete, readerScopes);
  await page.waitForURL(/error=access_denied/);
  await edit.waitFor();
  assert.equal(await editor(page).inputValue(), 'A read-only saved note');
  assert.equal(noteMutations.length, 3);

  console.log(
    'Reader Notes smoke passed (configured callback route, decline, competing highlight intent, token-service recovery, exact create and edit, confirmed deletion, stale callback, same-account re-sign-in, sign-out, Profile scopes, and narrow layout).',
  );
} finally {
  await browser.close();
}
