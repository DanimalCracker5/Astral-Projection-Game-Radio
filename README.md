# Radio

A small, static personal web radio player for the music folders copied out of the game. Four themes that each rebuild the interface into a different application, weighted random station playback, configurable ad breaks, Media Session lock-screen controls, persistence, search, and deterministic artwork fallbacks.

## Synced with the game

The game's `Astral/Assets/Radio` folder is the master copy. An always-on Ubuntu PC runs `tools/sync/sync.sh` every 15 minutes. It copies every station and ad-set folder from the game into `music/`, removes anything the game no longer has, rebuilds the manifest and pushes. Don't add or delete songs in `music/` by hand, because the next sync puts it back to match the game.

### Adding a song or an ad

You can do it either way:

- **In Unity:** drop the file into the station's folder (for example `Assets/Radio/Lofi`) or an ad set's folder (`Assets/Radio/ADS/Funny`). Unity adds it to the playlist or ad set by itself. Commit and push as usual, and the site has it within 15 minutes.
- **From any browser, even a phone:** open an upload link below, drag the files in and press **Commit changes**. The sync moves them into the game (and pushes that), then onto the site. Unity adds them to the station or ad set the next time you open the project. Commit the `.meta` and `.asset` changes it makes then.

| Stations | Ad sets |
| --- | --- |
| [Lofi](https://github.com/DanimalCracker5/Astral-Projection-Game-Radio/upload/master/inbox/Lofi) | [Funny](https://github.com/DanimalCracker5/Astral-Projection-Game-Radio/upload/master/inbox/ADS/Funny) |
| [Songs](https://github.com/DanimalCracker5/Astral-Projection-Game-Radio/upload/master/inbox/Songs) | [AI Reference](https://github.com/DanimalCracker5/Astral-Projection-Game-Radio/upload/master/inbox/ADS/AI%20Reference) |
| [Combat](https://github.com/DanimalCracker5/Astral-Projection-Game-Radio/upload/master/inbox/Combat) | [Useless Facts](https://github.com/DanimalCracker5/Astral-Projection-Game-Radio/upload/master/inbox/ADS/Useless%20Facts) |
| [Noodling](https://github.com/DanimalCracker5/Astral-Projection-Game-Radio/upload/master/inbox/Noodling) | |

Use `.mp3` (best for iPhone), `.wav` or `.ogg`. A brand-new station or ad set has to be created in Unity first, because it needs its `.asset`. Once it's pushed, the sync adds an upload folder for it. A file uploaded to a folder the game doesn't have stays in `inbox/`, and the sync log says why.

### Removing a song or an ad

Delete it in Unity and push. The website drops it on the next sync.

### Hiding a station from the website

Add its folder name to `settings.ignoreStations` in `music/manifest.json` (`None` is already there). It stays in the game.

### Setting up the sync PC

On the Ubuntu PC, open a terminal and paste this one line:

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/DanimalCracker5/Astral-Projection-Game-Radio/master/tools/sync/install.sh)
```

If this repository is private, that link won't load. Run these two lines instead:

```bash
sudo apt-get install -y git && git clone https://github.com/DanimalCracker5/Astral-Projection-Game-Radio.git ~/astral-radio-sync/Astral-Projection-Game-Radio
bash ~/astral-radio-sync/Astral-Projection-Game-Radio/tools/sync/install.sh
```

The installer asks for your password once, then shows a code for signing in to GitHub. Press Enter, approve the code in the browser, and it does the rest: it installs git, Git LFS, Node and the GitHub CLI, clones the website and only the game's Radio folder into `~/astral-radio-sync`, schedules the sync and runs the first one. Afterwards:

| Command | What it does |
| --- | --- |
| `astral-radio-sync log` | Shows what the recent syncs did |
| `astral-radio-sync` | Syncs right now instead of waiting |

Settings such as the branches live in `~/.config/astral-radio-sync.conf`. To change how often it runs, run the installer again with, for example, `SYNC_EVERY_MINUTES=5` in front of it.

## Folder layout

The sync keeps `music/` laid out the same way as the game's Radio folder:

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

Four skins, and each one is a different application built out of the same markup — its own shell layout, its own front-page copy, its own motion. The palette is the last thing that differs, not the first.

| Theme | The app it builds |
| --- | --- |
| Red | The default. Frosted glass sidebar, a horizontally scrolling rail of large cover art, soft spring motion, and the only skin that follows your system light/dark setting. |
| Green | A panelled desk: rounded black slabs with a gutter between them, a green-washed content panel, two-up shortcut tiles instead of a rail, numbered track lists, and a bar that spans the full width underneath. |
| AMOLED | A printed index. Pure black, hairline rules, stations laid out as numbered rows like a contents page with the cover shrunk to a grayscale thumbnail on the right. The expanded player keeps the album art in colour. The slowest motion of the four. |
| Rainbow | A living aurora. Drifting colour blobs behind frosted glass panes, every station tinted its own hue by its slot number, gradient headline type, and overshoot on every transition. |

Palettes and layout knobs live in the `:root[data-theme="…"]` blocks at the top of `styles.css`; the structural work — what each theme turns a station card or a track row into — lives in the big per-theme blocks lower down. Adding a fifth means a token block, a personality block, and an entry in `THEMES` in `app.js` (which also carries that theme's hero copy).

Each theme also owns its expanded player. The sheet pins near the top of the screen on every skin — a sliver of the app behind it, not a short card floating over Settings. `--sheet-in` / `--sheet-out` name the keyframes the sheet animates with, `--art-in` the artwork's entrance, and `--sheet-wash` how strongly the blurred cover tints the panel behind it. From there the four players diverge: Red is a high glass sheet with a springy squared cover; Green a sharp desk with a big green control and left-aligned type; AMOLED a full-bleed black page that keeps the cover in colour; Rainbow a floating aurora card with a round, glowing sleeve. The shell behind the sheet reacts too, differently per theme.

### Playback switches

- **Volume slider** — shows the volume row (quiet speaker, track, loud speaker) in both the now-playing bar and the full player. Turn it off to hide both. On devices that ignore web volume control the row is hidden rather than replaced with a notice.
- **Enable volume control** — only appears on devices that ignore web volume control (iPhone/iPad). See the volume note below.

### Ad breaks

A whole settings group of its own, all of it stored in `localStorage` alongside the other preferences.

- **Play ad breaks** — the master switch. Off mutes the whole system and dims the dials below it.
- **Break volume** — 0–130% of the music volume. Breaks are ducked (or lifted) only while a break is playing; the main volume stays where you parked it.
- **How often** — 0–300%, a multiplier on each station's own `adFrequency`. A station shipped at `0` stays music-only whatever this says, which is the promise printed on its card; give it a non-zero `adFrequency` in `music/manifest.json` if you want breaks there.
- **Always break after** — force a break once this many songs have run, or `0` to never force one. Overrides `settings.forceAdAfterSongs` in the manifest.
- **Break when tuning in** — whether picking a station can open mid-break, the way real radio does.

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
