import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const musicDir = path.join(root, 'music');
const manifestPath = path.join(musicDir, 'manifest.json');
const audioExtensions = new Set(['.mp3', '.wav', '.ogg', '.m4a', '.aac', '.flac']);

const titleFromFile = file => path.basename(file, path.extname(file)).replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
const rel = file => path.relative(root, file).split(path.sep).join('/');
/* Cover art per station folder. Anything unlisted falls back to the ghost. */
const stationArtDefaults = { combat: 'art/combat.jpg', lofi: 'art/astral.png' };
const defaultArt = name => stationArtDefaults[String(name).toLowerCase()] || 'art/astral-icon.png';
const childDirectories = async directory => { try { return (await fs.readdir(directory, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name); } catch { return []; } };
const findDirectory = async (directory, names) => { const wanted = new Set(names.map(name => name.toLowerCase())); return (await childDirectories(directory)).find(name => wanted.has(name.toLowerCase())) || null; };
const existingArt = async value => { if (!value || String(value).startsWith('data:') || String(value).startsWith('http')) return value || null; return fs.stat(path.resolve(root, value)).then(() => value).catch(() => null); };
const entries = async directory => {
  try { return (await fs.readdir(directory, { withFileTypes: true })).filter(entry => entry.isFile() && audioExtensions.has(path.extname(entry.name).toLowerCase())).map(entry => entry.name).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })); }
  catch { return []; }
};

let previous = {};
try { previous = JSON.parse((await fs.readFile(manifestPath, 'utf8')).replace(/^\uFEFF/, '')); } catch { /* First run: start from defaults. */ }
const previousStations = new Map((previous.stations || []).map(station => [station.name, station]));
const previousAdSets = new Map((previous.adSets || []).map(set => [set.name, set]));

/* settings.ignoreStations keeps a folder on disk without publishing it as a station, so a
 * regenerated manifest never resurrects one you deliberately dropped. */
const ignored = new Set((previous.settings?.ignoreStations || []).map(name => String(name).toLowerCase()));
const nestedStationRoot = await findDirectory(musicDir, ['stations']);
const stationRoot = nestedStationRoot ? path.join(musicDir, nestedStationRoot) : musicDir;
let stationDirs = await childDirectories(stationRoot);
if (stationRoot === musicDir) stationDirs = stationDirs.filter(name => !['ads', 'stations'].includes(name.toLowerCase()));
stationDirs = stationDirs.filter(name => !ignored.has(name.toLowerCase()));
stationDirs.sort((a, b) => a.localeCompare(b));
const stations = [];
const stationNames = (stationDirs.length ? stationDirs : [...previousStations.keys()]).filter(name => !ignored.has(String(name).toLowerCase()));
for (const name of stationNames) {
  const old = previousStations.get(name) || {};
  const art = await existingArt(old.art) || defaultArt(name);
  const folder = path.join(stationRoot, name);
  const folderExists = await fs.stat(folder).then(() => true).catch(() => false);
  const files = folderExists ? await entries(folder) : [];
  const oldTracks = new Map((old.tracks || []).map(track => [track.src, track]));
  stations.push({
    name,
    art,
    adFrequency: Number.isFinite(old.adFrequency) ? old.adFrequency : 0,
    adSets: Array.isArray(old.adSets) ? old.adSets : [],
    tracks: folderExists ? files.map(file => {
      const src = rel(path.join(folder, file));
      const prior = oldTracks.get(src);
      return { title: prior?.title || titleFromFile(file), artist: prior?.artist || 'Me', src, weight: prior?.weight ?? 1, ...(prior?.art ? { art: prior.art } : {}) };
    }) : (old.tracks || [])
  });
}

const nestedAdsRoot = await findDirectory(musicDir, ['ads']);
const adsRoot = nestedAdsRoot ? path.join(musicDir, nestedAdsRoot) : path.join(musicDir, '__no_ads_folder__');
let adDirs = await childDirectories(adsRoot);
adDirs.sort((a, b) => a.localeCompare(b));
const adSets = [];
const adNames = adDirs.length ? adDirs : [...previousAdSets.keys()];
for (const name of adNames) {
  const old = previousAdSets.get(name) || {};
  const art = await existingArt(old.art) || 'art/astral-icon.png';
  const folder = path.join(adsRoot, name);
  const folderExists = await fs.stat(folder).then(() => true).catch(() => false);
  const files = folderExists ? await entries(folder) : [];
  const oldClips = new Map((old.clips || []).map(clip => [clip.src, clip]));
  adSets.push({ name, art, ...(old.weight !== undefined ? { weight: old.weight } : {}), clips: folderExists ? files.map(file => { const src = rel(path.join(folder, file)); const prior = oldClips.get(src); return { title: prior?.title || titleFromFile(file), src, ...(prior?.weight !== undefined ? { weight: prior.weight } : {}) }; }) : (old.clips || []) });
}

const output = { settings: previous.settings || { forceAdAfterSongs: 4, tuneInAdChance: 0.15, defaultVolume: 0.7 }, sharedAdSets: previous.sharedAdSets || [], adSets, stations };
await fs.writeFile(manifestPath, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
const indexPath = path.join(root, 'index.html');
try {
  const index = await fs.readFile(indexPath, 'utf8');
  const embedded = JSON.stringify(output, null, 2).replace(/</g, '\\u003c');
  const updated = index.replace(/(<script type="application\/json" id="embedded-manifest">)[\s\S]*?(<\/script>)/, `$1${embedded}$2`);
  if (updated !== index) await fs.writeFile(indexPath, updated, 'utf8');
} catch { /* The manifest can still be generated when the shell is absent. */ }
console.log(`Wrote ${stations.length} stations and ${adSets.length} ad sets to ${path.relative(process.cwd(), manifestPath)}`);
