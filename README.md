# Radio

A small, static personal web radio player for the music folders shown in your screenshot. It has an Apple Music-style responsive interface, weighted random station playback, station idents/ads, Media Session lock-screen controls, persistence, search, and deterministic artwork fallbacks.

## Add your music

Put files in the same top-level folders you copied from the game:

```text
music/
  Songs/            # station folder
  Lofi/             # station folder
  Combat/           # station folder
  None/             # optional station folder
  ADS/
    Funny/          # ad-set folder
    AI Reference/   # ad-set folder
    Useless Facts/  # ad-set folder
```

You can keep adding new station folders directly under `music` and new ad-set folders under `music/ADS`; rerunning the script will discover them automatically. The script also supports the alternate `music/stations/<name>` and `music/ads/<name>` layout. `.meta` and Unity `.asset` files are ignored. The filename becomes the track title. The browser can play `.mp3`, `.wav`, `.ogg`, `.m4a`, `.aac`, and `.flac`; MP3 is the safest choice for iPhone.

## Regenerate the library manifest

From the project folder, run:

```powershell
node tools/build-manifest.mjs
```

The script preserves existing `weight`, `artist`, `art`, station settings, ad settings, and clip titles when the source path is unchanged. It only adds files that exist in the folders and removes manifest entries for files that no longer exist.

## Run and deploy

There is no build step and no npm install. On Windows, double-click [Open Radio.cmd](Open%20Radio.cmd) in this folder to open the player directly on your PC. The manifest builder also embeds the current library snapshot into the page so this folder-opening mode sees your latest generated library.

For local testing with a normal web origin, serve this folder with any static file server:

```powershell
py -m http.server 8000
```

Then open [http://localhost:8000](http://localhost:8000). For GitHub Pages, create a repository, copy this folder into the repository, commit it, then enable Pages from the repository's Settings → Pages menu. The site works on any static host, including [GitHub Pages](https://pages.github.com/), [Netlify](https://www.netlify.com/), or [Cloudflare Pages](https://pages.cloudflare.com/).

Use HTTPS in production. iPhone lock-screen controls and the most reliable background playback behavior require HTTPS, and the best experience comes from using Safari's Share → Add to Home Screen, then launching the standalone Radio app from the Home Screen.

## Themes

Open **Settings** (the gear in the header, or the sidebar entry) to switch skins. The choice is saved in `localStorage` and applied before first paint, so it survives reloads without flashing.

| Theme | Look |
| --- | --- |
| Apple Music | The original red accent, frosted bar, soft 12px radii. Follows your system light/dark setting. |
| Spotify | Signal green, charcoal panels, tighter radii, green play buttons that lift on hover. |
| AMOLED | True black everywhere, monochrome accent, hairline borders, grayscale artwork that colors in on hover, and slower minimal motion. |

Every skin is driven by CSS custom properties in the `:root[data-theme="…"]` blocks at the top of `styles.css`, so adding a fourth is a matter of copying a token block and appending an entry to `THEMES` in `app.js`.

Settings also carries a **Station idents** switch that mutes ad breaks without editing the manifest.

## Playback notes

The player keeps one long-lived audio element for playback, uses the Media Session API, never pauses because the page is hidden, and preloads the next track in a separate audio element without playing it. The optional service worker is not registered by default; if you enable it, keep its audio/range-request bypass intact.

Volume control is available on desktop. On iPhone, the web platform does not reliably honor programmatic volume changes, so the slider is replaced with “Use your device volume.”

To turn on shell caching, uncomment a service-worker registration at the end of `app.js`:

```js
// navigator.serviceWorker?.register('sw.js');
```

Do not put the MP3s on a different domain. Keeping audio relative to the site avoids CORS and keeps the deployment self-contained.
