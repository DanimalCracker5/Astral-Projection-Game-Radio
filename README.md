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

## Settings

**Settings** is a normal view, sitting last in the sidebar on desktop and last in the tab bar on phones. The choices persist in `localStorage`; the theme is applied by an inline script in `<head>` before first paint, so reloads never flash the wrong palette.

### Themes

Named for their palette rather than for any product they resemble.

| Theme | Look |
| --- | --- |
| Red | The default. Crimson accent, soft 12px radii. The only skin that follows your system light/dark setting. |
| Green | Signal green, charcoal panels, tight radii, pill buttons that lift on hover. |
| Ruby | Near-black surfaces, hot red accent, pill-shaped navigation. |
| Orange | The one light theme — daylight chrome, orange accent, square corners. |
| Cyan | Black with neon hairlines, 2px radii, uppercase letterspaced headings. |
| Violet | Deep purple panels, 14px radii, cards that bounce on hover. |
| AMOLED | True black, monochrome accent, hairline borders, grayscale artwork that colors in on hover, slower motion. |
| Retro | LCD green on grey, zero radii, monospace, bevelled buttons. |

Every skin is only CSS custom properties in the `:root[data-theme="…"]` blocks at the top of `styles.css` — markup and layout are identical across all eight. Adding a ninth means copying a token block and appending an entry to `THEMES` in `app.js`.

Each theme also reaches the expanded player: `--sheet-wash` sets how strongly the blurred artwork tints the sheet, and the station line plus the rule under the artwork take the accent.

### Playback switches

- **Volume slider** — shows the volume row (quiet speaker, track, loud speaker) in both the now-playing bar and the full player. Turn it off to hide both. On devices that ignore web volume control the row is hidden rather than replaced with a notice.
- **Enable volume control** — only appears on devices that ignore web volume control (iPhone/iPad). See the volume note below.
- **Station idents** — mutes ad breaks and jingles without editing the manifest.

## Hiding a station

Add its folder name to `settings.ignoreStations` in `music/manifest.json`:

```json
"settings": { "ignoreStations": ["None"] }
```

Both the player and `tools/build-manifest.mjs` respect the list, so the files can stay on disk and a regenerated manifest will not bring the station back.

## Playback notes

The player keeps one long-lived audio element for playback, uses the Media Session API, never pauses because the page is hidden, and preloads the next track in a separate audio element without playing it. The optional service worker is not registered by default; if you enable it, keep its audio/range-request bypass intact.

Volume control works on desktop. On iPhone, `HTMLMediaElement.volume` is read-only by design — Apple reserves output level for the hardware buttons — so the slider is replaced with “Use your device volume.”

The **Enable volume control** switch in Settings is the escape hatch. It routes playback through a Web Audio `GainNode`, which the slider *can* control on iOS. It is off by default and deliberately so: an `AudioContext` gets suspended when iOS backgrounds the tab, which is exactly the background playback this player is built to protect. The graph is only built after you enable the switch and press play, so leaving it off keeps the audio path untouched. Turning it back off needs a reload.

## Cache busting after a deploy

`styles.css` and `app.js` are linked with a `?v=` query in `index.html`. Safari in particular will happily serve a months-old stylesheet from a static host, which shows up as new themes appearing on one device but not another. **Bump both `?v=` numbers whenever you deploy a change to those two files** — that is what forces every device onto the new copy.

To turn on shell caching, uncomment a service-worker registration at the end of `app.js`:

```js
// navigator.serviceWorker?.register('sw.js');
```

Do not put the MP3s on a different domain. Keeping audio relative to the site avoids CORS and keeps the deployment self-contained.
