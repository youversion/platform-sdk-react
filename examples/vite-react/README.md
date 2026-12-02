# YouVersion SDK Demo

A demo app showcasing `@youversion/platform-react-ui` components.

**Hosted demo:** https://youversion.github.io/platform-sdk-react/

## Setup

Run these commands from the repository root:

```bash
cp .env.example .env
# Add your YouVersion App Key to .env
# Optional: VITE_YVP_LOCALE and VITE_YVP_DEFAULT_LANGUAGE_ID (e.g. es)
pnpm install
pnpm dev:web
```

## Demo map

The four destinations (Bible, Content, Examples, and Profile) sit in the 80px navigation rail from the Figma Side Nav on desktop and in a bottom tab bar on mobile. Screens use a hash (`#/bible`) so a subpath deploy and an OAuth query stay on the URL. Back and Forward restore the screen. A screen mounts the first time you open it, then stays mounted so the reader, image list, and search fields survive a round trip.

- **Bible** — full reader. Chapter, version, and font remain when you leave.
- **Content** — Videos and Images tabs. Videos (`#/content`) shows a featured collection and all collections, a collection detail (`#/content/collection/<id>`), and a video player with related videos and Read in Bible (`#/content/collection/<id>/video/<id>`). Videos load through `VideosClient` and need an app key with video access. Collections come from BibleProject by default; set `YVP_VIDEO_ORGANIZATION_ID` to show another publisher's. Images (`#/content/images`) is a responsive verse-image gallery with reference search and pagination; select an image to open its accessible viewer at `#/content/image/<id>`, read its passage in Bible, or share the full-resolution link. Search accepts USFM references (for example `JHN.3.16`) or natural-language queries.
- **Examples** — Cards lists Verse of the Day, Bible Cards, and Video Cards. Verse of the Day steps through five dates from today with Card and Image tabs; the Image tab shows the day's curated image, or verse art for the day's passage when the API has none. Video Cards searches videos by verse reference (USFM such as `LUK.15`) and previews the selected one as a card that opens its video page. Navigate opens passage presets.
- **Profile** — sign in (profile and email), account, and theme.

Navigation presets and an image's Read in Bible action open that passage in Bible. The image action uses sample version 3034 and asks for the full chapter.

Wide-screen Examples uses a three-card grid; narrow screens retain compact rows. Profile follows the designed signed-out card and the signed-in layout: an account card (avatar, name, email, Sign out) beside a Settings list whose Account and Settings rows expand in place to show account details and the appearance choice. The design has no subpages for those rows. Appearance is the bottom item of the desktop rail and a toggle in Profile on mobile. The Audio tab is not implemented yet. Verse of the Day has a language menu (English, Spanish, Portuguese, French, German, Korean) that switches the verse, artwork and Bible version.

## Reader Notes smoke test

Select verses and choose **Save** to open the Notes composer. Sign in from the
Reader when prompted, then save the passage with optional note text, visibility,
and color. Choose **Show custom actions** to access **Mark verses** for local
verse markers; choose **Use default actions** to return to Notes.

Run the repeatable browser smoke with a mocked YouVersion API. The script
checks the Profile and Reader OAuth scopes, declined authorization, exact
selection resumption, cross-account invalidation, and the Notes create payload.
After installing Playwright Chromium, run `pnpm build` followed by
`pnpm --filter vite-react test:notes` from the repository root. This starts a
dedicated mock-configured Vite server and stops it when the smoke finishes.
The same command runs in CI. It verifies the client flow; mocked empty-content
success does not establish live passage-only API support.

To use an already-running demo instead:

```bash
pnpm build
VITE_YVP_APP_KEY=notes-smoke VITE_YVP_API_HOST=notes-smoke.example.test \
  VITE_YVP_AUTH_REDIRECT_URL=http://127.0.0.1:5176/callback/ VITE_YVP_LOCALE=en \
  pnpm --filter vite-react dev --port 5176 --strictPort
```

With the server running, execute `node examples/vite-react/scripts/smoke-reader-notes.mjs`.

## Verse marker smoke test

1. Open the browser developer tools' **Network** panel, enable **Preserve log**,
   clear the log, and filter for `/notes`.
2. Reload the demo with Network recording enabled and open **Bible** at
   John 1. Check that no markers are preloaded, then choose **Show custom actions**.
3. Tap the text of verses 1 and 4, then choose **Mark verses** in the verse
   action popover. Check that the popover closes and markers appear on verses
   1 and 4 while verse 2 stays unmarked.
4. Click the purple marker beside verse 1. Check that the status reads
   “Opened marker for JHN.1.1.” and the verse action popover stays closed.
5. Tab to a marker and press Enter. Check that the status shows its passage ID
   and the verse action popover stays closed.
6. Verify that the Network panel recorded zero requests to Notes API routes.

## Browser regression check

From the repository root:

```bash
pnpm exec turbo build --filter=@youversion/platform-react-ui
pnpm --filter vite-react exec playwright install chromium
pnpm --filter vite-react test:e2e
```

Playwright starts the demo in the dedicated `e2e` Vite mode, which ignores local env files and uses fixed test credentials and host. The workflows in `e2e/` mock API and image responses to cover pagination, search races, empty and error recovery, sharing, accessible viewer navigation, the Videos screens, Verse of the Day dates, Video Cards, and the signed-in Profile (seeded with an unexpired test session).
