/*
 * iOS BACKGROUND PLAYBACK CONTRACT
 * - Keep one long-lived <audio> element; never replace it or construct new Audio().
 * - Use playsinline/preload, swap src on the same element, and never pause for
 *   visibilitychange, blur, or pagehide. The Media Session API mirrors the controls.
 * - Never set crossorigin on the audio elements. The attribute forces a CORS check that
 *   same-folder files cannot satisfy over file://, so every track fails to load.
 * - Use timeupdate/setInterval instead of requestAnimationFrame for state and progress.
 * - Do not use Web Audio for volume: iOS ignores audio.volume, so detect it and defer
 *   volume control to the device when necessary. HTTPS is required for lock-screen UI.
 */
(() => {
  'use strict';

  const embedded = document.getElementById('embedded-manifest');
  const fallbackManifest = JSON.parse(embedded.textContent);
  const audio = document.getElementById('radio-audio');
  const preloader = document.getElementById('radio-preload');
  const STORE_KEY = 'personal-radio-state-v1';
  const THEME_KEY = 'personal-radio-theme-v1';
  const PREFS_KEY = 'personal-radio-prefs-v1';
  const THEMES = [
    { id: 'red', name: 'Red', hint: 'Frosted panels · soft corners', bg: '#000000', panel: '#1c1c1e', accent: '#fa243c', text: '#f5f5f7', radius: '7px' },
    { id: 'green', name: 'Green', hint: 'Signal green · deep charcoal', bg: '#000000', panel: '#181818', accent: '#1db954', text: '#ffffff', radius: '4px' },
    { id: 'ruby', name: 'Ruby', hint: 'Hot red · pill navigation', bg: '#030303', panel: '#212121', accent: '#ff0033', text: '#ffffff', radius: '8px' },
    { id: 'orange', name: 'Orange', hint: 'Daylight chrome · square corners', bg: '#f2f2f2', panel: '#ffffff', accent: '#ff5500', text: '#333333', radius: '3px' },
    { id: 'cyan', name: 'Cyan', hint: 'Hard edges · neon hairlines', bg: '#000000', panel: '#0a0a0a', accent: '#00ffff', text: '#ffffff', radius: '2px' },
    { id: 'violet', name: 'Violet', hint: 'Rounded · purple bounce', bg: '#0f0d13', panel: '#191622', accent: '#a238ff', text: '#ffffff', radius: '12px' },
    { id: 'amoled', name: 'AMOLED', hint: 'True black · minimal motion', bg: '#000000', panel: '#000000', accent: '#ffffff', text: '#ffffff', radius: '3px' },
    { id: 'retro', name: 'Retro', hint: 'LCD green · zero corners', bg: '#1a1a1a', panel: '#2b2b2b', accent: '#00ff40', text: '#00ff40', radius: '0px' }
  ];
  const state = {
    manifest: null, stations: [], currentStation: null, currentItem: null,
    lastTrackKey: '', lastAdKey: '', songsSinceAd: 0, consecutiveFailures: 0,
    isPlaying: false, wantsPlayback: false, isRestored: false, volume: .7, timer: null, stalledTimer: null,
    view: 'listen', artworkCache: new Map(), volumeSupported: true,
    theme: 'red', prefs: { ads: true, volume: true, forceVolume: false }, toastTimer: null,
    audioCtx: null, gain: null
  };

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const slug = value => String(value).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const trackKey = track => track ? `${track.src}|${track.title}` : '';
  const stationId = station => station.id || slug(station.name);
  const stationArt = station => station.art || placeholderArt(station.name);
  const itemArt = item => item.art || stationArt(item.station || state.currentStation || { name: 'Radio' });
  const absoluteUrl = src => { try { return new URL(src, document.baseURI).href; } catch { return src; } };
  const fileStem = src => String(src || '').split('/').pop().replace(/\.[^.]+$/, '') || 'Untitled';

  function hashName(name) {
    let hash = 2166136261;
    for (let i = 0; i < name.length; i += 1) { hash ^= name.charCodeAt(i); hash = Math.imul(hash, 16777619); }
    return hash >>> 0;
  }

  function placeholderArt(name) {
    const key = String(name || 'Radio');
    if (state.artworkCache.has(key)) return state.artworkCache.get(key);
    const hash = hashName(key);
    const hueA = hash % 360;
    const hueB = (hueA + 75 + ((hash >>> 8) % 100)) % 360;
    const canvas = document.createElement('canvas'); canvas.width = 512; canvas.height = 512;
    const ctx = canvas.getContext('2d');
    const gradient = ctx.createLinearGradient(0, 0, 512, 512);
    gradient.addColorStop(0, `hsl(${hueA} 70% 42%)`); gradient.addColorStop(1, `hsl(${hueB} 82% 56%)`);
    ctx.fillStyle = gradient; ctx.fillRect(0, 0, 512, 512);
    ctx.globalAlpha = .22;
    for (let i = 0; i < 8; i += 1) { ctx.beginPath(); ctx.arc((hash % 700) - 90 + i * 100, ((hash >>> (i % 16)) % 600) - 50, 70 + i * 15, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); }
    ctx.globalAlpha = .7; ctx.fillStyle = '#fff'; ctx.font = '700 38px system-ui'; ctx.fillText(key.slice(0, 16).toUpperCase(), 34, 450);
    const dataUrl = canvas.toDataURL('image/png'); state.artworkCache.set(key, dataUrl); return dataUrl;
  }

  function normalizeManifest(manifest) {
    const clean = manifest && typeof manifest === 'object' ? manifest : fallbackManifest;
    clean.settings = { forceAdAfterSongs: 4, tuneInAdChance: .15, defaultVolume: .7, ignoreStations: [], ...(clean.settings || {}) };
    clean.adSets = Array.isArray(clean.adSets) ? clean.adSets : [];
    const ignored = new Set((clean.settings.ignoreStations || []).map(name => String(name).toLowerCase()));
    clean.stations = (Array.isArray(clean.stations) ? clean.stations : []).filter(raw => !ignored.has(String(raw.name).toLowerCase())).map(raw => {
      const station = { ...raw, id: stationId(raw), tracks: Array.isArray(raw.tracks) ? raw.tracks : [], adSets: Array.isArray(raw.adSets) ? raw.adSets : [], adFrequency: clamp(Number(raw.adFrequency) || 0, 0, 1) };
      station.tracks = station.tracks.map(track => ({ ...track, title: track.title || fileStem(track.src), artist: track.artist || 'Unknown Artist', weight: Math.max(0, Number(track.weight ?? 1)) })).filter(track => track.src && track.title);
      return station;
    });
    const unique = new Map();
    clean.stations.forEach(station => station.tracks.forEach(track => { const key = track.src; if (!unique.has(key)) unique.set(key, { ...track, station }); }));
    const all = { id: 'all', name: 'All', art: '', adFrequency: clean.stations.reduce((max, station) => Math.max(max, station.adFrequency), 0), adSets: [...new Set(clean.stations.flatMap(station => station.adSets))], tracks: [...unique.values()] };
    state.manifest = clean; state.stations = [all, ...clean.stations];
  }

  async function loadManifest() {
    try { const response = await fetch('music/manifest.json', { cache: 'no-cache' }); if (!response.ok) throw new Error('manifest unavailable'); normalizeManifest(await response.json()); }
    catch { normalizeManifest(fallbackManifest); }
  }

  function randomWeighted(items, weightFor = item => Number(item.weight ?? 1)) {
    const available = items.filter(item => weightFor(item) > 0); if (!available.length) return null;
    const total = available.reduce((sum, item) => sum + weightFor(item), 0); let cursor = Math.random() * total;
    for (const item of available) { cursor -= weightFor(item); if (cursor <= 0) return item; } return available.at(-1);
  }

  function chooseTrack(station, allowRepeat = false) {
    let candidates = station.tracks.filter(track => allowRepeat || station.tracks.length === 1 || trackKey(track) !== state.lastTrackKey);
    if (!candidates.length) candidates = station.tracks; return randomWeighted(candidates);
  }

  function getAdOptions(station) {
    const setNames = [...new Set([...(state.manifest.sharedAdSets || []).map(item => typeof item === 'string' ? item : item.name), ...(station.adSets || [])])];
    const byName = new Map(state.manifest.adSets.map(set => [set.name, set])); const bySrc = new Map();
    setNames.forEach(name => { const ref = state.manifest.sharedAdSets?.find(item => (typeof item === 'string' ? item : item.name) === name); const set = byName.get(name); if (!set) return; const multiplier = Math.max(0, Number(ref?.weight ?? set.weight ?? 1)); (set.clips || []).forEach(clip => { if (!clip.src) return; const key = clip.src; const existing = bySrc.get(key); bySrc.set(key, { ...clip, art: clip.art || set.art, setName: name, weight: (existing?.weight || 0) + multiplier * Math.max(0, Number(clip.weight ?? 1)) }); }); });
    return [...bySrc.values()];
  }

  function chooseAd(station) { const options = getAdOptions(station); const filtered = options.filter(ad => options.length === 1 || ad.src !== state.lastAdKey); return randomWeighted(filtered.length ? filtered : options, ad => ad.weight); }
  function shouldPlayAd(station) { if (!state.prefs.ads || !station || station.adFrequency <= 0) return false; const forced = Number(state.manifest.settings.forceAdAfterSongs) > 0 && state.songsSinceAd >= Number(state.manifest.settings.forceAdAfterSongs); return forced || Math.random() < station.adFrequency; }

  function displayItem(item) { return item?.isAd ? { title: item.title, artist: 'Station ident', album: item.setName || 'Ad break', art: item.art || placeholderArt(item.title) } : { title: item?.title || 'Ready to tune in', artist: item?.artist || 'Personal Radio', album: item?.station?.name || 'Radio', art: item ? itemArt(item) : placeholderArt('Radio') }; }

  function setMediaSession(item) {
    if (!('mediaSession' in navigator) || !item) return;
    const display = displayItem(item); const art = absoluteUrl(display.art);
    try { navigator.mediaSession.metadata = new MediaMetadata({ title: display.title, artist: display.artist, album: display.album, artwork: [96, 192, 256, 512].map(size => ({ src: art, sizes: `${size}x${size}`, type: display.art.endsWith('.jpg') || display.art.endsWith('.jpeg') ? 'image/jpeg' : 'image/png' })) }); } catch {}
  }

  function updatePositionState() {
    if (!('mediaSession' in navigator) || !audio.duration || !Number.isFinite(audio.duration) || !Number.isFinite(audio.currentTime)) return;
    try { navigator.mediaSession.setPositionState({ duration: audio.duration, position: clamp(audio.currentTime, 0, audio.duration), playbackRate: audio.playbackRate || 1 }); } catch {}
  }

  function setPlaybackState(isPlaying) { state.isPlaying = isPlaying; if (isPlaying) state.wantsPlayback = true; if ('mediaSession' in navigator) navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused'; updatePlayButtons(); updateStatus(); }
  function updatePlayButtons() { $$('[data-action="toggle-play"]').forEach(button => { button.textContent = state.isPlaying ? '❚❚' : '▶'; button.setAttribute('aria-label', state.isPlaying ? 'Pause' : 'Play'); }); }
  function formatTime(seconds) { if (!Number.isFinite(seconds) || seconds < 0) return '0:00'; const total = Math.floor(seconds); return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`; }

  function saveState() {
    if (!state.currentStation || !state.currentItem || state.currentItem.isAd) return;
    try { localStorage.setItem(STORE_KEY, JSON.stringify({ station: stationId(state.currentStation), src: state.currentItem.src, title: state.currentItem.title, position: audio.currentTime || 0, volume: state.volume })); } catch {}
  }

  function restoreState() {
    let saved = null; try { saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch {}
    const station = state.stations.find(item => stationId(item) === saved?.station) || state.stations[0];
    const track = station?.tracks.find(item => item.src === saved?.src && item.title === saved?.title);
    state.volume = Number.isFinite(saved?.volume) ? clamp(saved.volume, 0, 1) : Number(state.manifest.settings.defaultVolume);
    audio.volume = state.volume;
    if (track) { stageTrack(station, track, { position: Math.max(0, Number(saved.position) || 0), autoplay: false, announce: false }); state.isRestored = true; }
    else { stageTrack(station, chooseTrack(station, true), { position: 0, autoplay: false, announce: false }); }
  }

  function preloadNext() { if (!state.currentStation) return; const next = chooseTrack(state.currentStation); if (next?.src) { preloader.src = next.src; preloader.load(); } }

  function stageTrack(station, item, options = {}) {
    if (!station || !item) return;
    saveState();
    state.currentStation = station; state.currentItem = { ...item, station, isAd: Boolean(item.isAd) }; state.lastTrackKey = state.currentItem.isAd ? state.lastTrackKey : trackKey(state.currentItem);
    if (options.position) { const setPosition = () => { if (Number.isFinite(audio.duration)) audio.currentTime = clamp(options.position, 0, audio.duration); renderProgress(); }; audio.addEventListener('loadedmetadata', setPosition, { once: true }); }
    audio.src = state.currentItem.src; audio.load(); setMediaSession(state.currentItem); renderAll(); preloadNext();
    if (options.announce !== false) announce(`${state.currentItem.isAd ? 'Ad' : 'Now playing'} ${state.currentItem.title} on ${station.name}`);
    if (options.autoplay) play(); else setPlaybackState(false);
  }

  function stageNextSong({ autoplay = state.isPlaying, announce = true, resetPosition = true } = {}) { const next = chooseTrack(state.currentStation); if (!next) return showError('This station has no playable tracks.'); stageTrack(state.currentStation, next, { autoplay, announce, position: resetPosition ? 0 : undefined }); }

  function stageAdOrSongAfterEnd() {
    if (state.currentItem?.isAd) { state.songsSinceAd = 0; stageNextSong({ autoplay: true }); return; }
    state.songsSinceAd += 1;
    if (shouldPlayAd(state.currentStation)) { const ad = chooseAd(state.currentStation); if (ad) { state.lastAdKey = ad.src; stageTrack(state.currentStation, { ...ad, isAd: true }, { autoplay: true }); return; } }
    stageNextSong({ autoplay: true });
  }

  async function play() {
    if (!state.currentItem) return;
    state.wantsPlayback = true;
    // The AudioContext needs a user gesture, so the opt-in gain stage is built on first play.
    if (state.prefs.forceVolume && !state.gain && enableForcedVolume()) updateVolumeVisibility();
    try { await audio.play(); setPlaybackState(true); updatePositionState(); clearToast(); }
    catch (error) {
      // A decode/network failure and a blocked autoplay both land here; only the first
      // is worth skipping the file over.
      if (audio.error) { handlePlaybackFailure('Could not play this file'); return; }
      setPlaybackState(false);
      showError('Playback was blocked. Press play once more to start the radio.');
    }
  }
  function pause() { state.wantsPlayback = false; audio.pause(); setPlaybackState(false); saveState(); }
  function togglePlay() { state.isPlaying ? pause() : play(); }
  function nextTrack() { if (!state.currentStation) return; stageNextSong({ autoplay: state.isPlaying, announce: true }); }
  function previousTrack() { if (audio.currentTime > 5) { audio.currentTime = 0; renderProgress(); return; } stageNextSong({ autoplay: state.isPlaying, announce: true }); }
  function seekBy(seconds) { if (state.currentItem?.isAd || !Number.isFinite(audio.duration)) return; audio.currentTime = clamp(audio.currentTime + seconds, 0, audio.duration); updatePositionState(); renderProgress(); }

  function tuneStation(station, { tuneIn = true } = {}) {
    if (!station) return;
    const next = chooseTrack(station, true); state.songsSinceAd = state.songsSinceAd;
    if (tuneIn && state.prefs.ads && station.adFrequency > 0 && Number(state.manifest.settings.tuneInAdChance) > 0 && Math.random() < Number(state.manifest.settings.tuneInAdChance)) { const ad = chooseAd(station); if (ad) { state.lastAdKey = ad.src; stageTrack(station, { ...ad, isAd: true }, { autoplay: state.isPlaying, announce: true }); return; } }
    stageTrack(station, next, { autoplay: state.isPlaying, announce: true });
  }

  function setView(view) {
    state.view = view; const names = { listen: ['PERSONAL RADIO', 'Listen Now'], stations: ['YOUR FREQUENCIES', 'Stations'], library: ['THE COLLECTION', 'Library'], search: ['FIND YOUR SOUND', 'Search'], settings: ['PREFERENCES', 'Settings'] }; const [kicker, title] = names[view] || names.listen;
    $('#view-kicker').textContent = kicker; $('#view-title').textContent = title;
    $$('[data-view-panel]').forEach(panel => { const visible = panel.dataset.viewPanel === view; panel.hidden = !visible; panel.classList.toggle('is-visible', visible); });
    $$('[data-view]').forEach(button => { const active = button.dataset.view === view; button.classList.toggle('is-active', active); if (button.closest('nav')) { if (active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current'); } });
    if (view === 'search') $('#search-input').focus({ preventScroll: true });
  }

  function renderArt(element, src) { if (element) element.style.backgroundImage = `url("${absoluteUrl(src)}")`; }
  function renderStationCard(station, large = false) { const art = stationArt(station); const card = document.createElement('button'); card.className = `station-card${large ? ' large' : ''}${state.currentStation?.id === station.id ? ' is-playing' : ''}`; card.style.setProperty('--station-gradient', `url("${absoluteUrl(art)}")`); card.innerHTML = `<span class="station-art" style="background-image:url(&quot;${absoluteUrl(art)}&quot;)"></span><span class="card-play">▶</span><h4>${escapeHtml(station.name)}</h4><p>${station.tracks.length} ${station.tracks.length === 1 ? 'track' : 'tracks'} · ${station.adFrequency ? 'with station idents' : 'music only'}</p>`; card.addEventListener('click', () => { tuneStation(station); if (window.innerWidth < 650) openPlayer(); }); return card; }
  function renderTrackRow(track, station, includeStation = true) { const row = document.createElement('button'); const isCurrent = state.currentItem && !state.currentItem.isAd && trackKey(state.currentItem) === trackKey(track); row.className = `track-row${isCurrent ? ' is-current' : ''}`; row.innerHTML = `<span class="track-thumb"></span><span class="track-info"><span class="track-title">${escapeHtml(track.title)}</span><span class="track-subtitle">${escapeHtml(track.artist || 'Unknown Artist')}</span></span>${includeStation ? `<span class="track-station">${escapeHtml(station.name)}</span>` : ''}<span class="track-time">${isCurrent && state.isPlaying ? 'ON AIR' : '•••'}</span><span class="playing-bars" aria-hidden="true"><i></i><i></i><i></i></span>`; renderArt($('.track-thumb', row), track.art || stationArt(station)); row.addEventListener('click', () => { stageTrack(station, track, { autoplay: true, position: 0 }); }); return row; }
  function renderAll() {
    if (!state.currentStation) return;
    const art = itemArt(state.currentItem); const display = displayItem(state.currentItem);
    $('#sidebar-station').textContent = state.currentStation.name; $('#sidebar-status').textContent = state.currentItem?.isAd ? 'Station ident' : (state.isPlaying ? 'Playing now' : 'Paused');
    $('#sheet-station').textContent = state.currentStation.name.toUpperCase(); $('#sheet-title').textContent = display.title; $('#sheet-artist').textContent = display.artist; $('#sheet-ad-label').textContent = state.currentItem?.isAd ? 'AD · Scrubbing disabled' : '';
    renderArt($('#sheet-art'), art); $('.sheet-panel').style.setProperty('--sheet-art', `url("${absoluteUrl(art)}")`); $('.sheet-panel').classList.toggle('is-playing', state.isPlaying); renderProgress(); updatePlayButtons();
    const bar = $('#now-playing-bar'); bar.innerHTML = `<div class="bar-inner"><div class="bar-track"><span class="bar-art"></span><span class="bar-copy"><strong>${escapeHtml(display.title)}</strong><span>${escapeHtml(display.artist)}${state.currentItem?.isAd ? ' · AD' : ''}</span></span></div><div class="bar-controls"><div class="transport"><button data-action="previous" aria-label="Previous track">◀◀</button><button class="play-button" data-action="toggle-play" aria-label="Play">▶</button><button data-action="next" aria-label="Next track">▶▶</button></div><div class="scrub-area"><input class="scrubber bar-scrubber" type="range" min="0" max="100" value="0" step=".1" aria-label="Seek through track"><div class="time-row"><span class="bar-elapsed">0:00</span><span class="bar-remaining">-0:00</span></div></div></div><div class="bar-volume"><span class="volume-icon min" aria-hidden="true">🔈</span><input class="volume-slider" type="range" min="0" max="1" step=".01" value="${state.volume}" aria-label="Volume"><span class="volume-icon max" aria-hidden="true">🔊</span></div><button class="bar-open" data-action="open-player" aria-label="Open now playing"></button></div>`;
    renderArt($('.bar-art', bar), art); bindDynamicActions(bar); bindScrubbers(bar); updateVolumeVisibility();
    const recent = state.stations.filter(station => station.id !== 'all').flatMap(station => station.tracks.slice(0, 2).map(track => ({ track, station }))).slice(0, 5); const listenTracks = $('#listen-tracks'); listenTracks.innerHTML = ''; recent.forEach(({ track, station }) => listenTracks.append(renderTrackRow(track, station)));
    const listenStations = $('#listen-stations'); listenStations.innerHTML = ''; state.stations.filter(station => station.id !== 'all').forEach(station => listenStations.append(renderStationCard(station)));
    const grid = $('#station-grid'); grid.innerHTML = ''; state.stations.forEach(station => grid.append(renderStationCard(station, true)));
    $('#library-count').textContent = `${state.stations.filter(station => station.id !== 'all').reduce((count, station) => count + station.tracks.length, 0)} tracks`;
    const groups = $('#library-groups'); groups.innerHTML = ''; state.stations.filter(station => station.id !== 'all').forEach(station => { const group = document.createElement('div'); group.className = 'library-group'; group.innerHTML = `<h3>${escapeHtml(station.name)}</h3>`; const list = document.createElement('div'); list.className = 'track-list'; station.tracks.forEach(track => list.append(renderTrackRow(track, station))); group.append(list); groups.append(group); });
    renderSearch($('#search-input')?.value || '');
  }

  function renderProgress() { const duration = Number.isFinite(audio.duration) ? audio.duration : 0; const position = Number.isFinite(audio.currentTime) ? audio.currentTime : 0; const percent = duration ? (position / duration) * 100 : 0; $$('.scrubber').forEach(input => { input.value = state.currentItem?.isAd ? 0 : percent; input.disabled = Boolean(state.currentItem?.isAd); }); $('#sheet-elapsed').textContent = formatTime(position); $('#sheet-remaining').textContent = `-${formatTime(Math.max(0, duration - position))}`; $$('.bar-elapsed').forEach(node => { node.textContent = formatTime(position); }); $$('.bar-remaining').forEach(node => { node.textContent = `-${formatTime(Math.max(0, duration - position))}`; }); updatePositionState(); }
  /* Every bind runs against freshly rendered markup as well as the static shell, so each
   * element is tagged once to keep repeated renders from stacking duplicate listeners. */
  function bindOnce(element, run) { if (!element || element.dataset.bound) return; element.dataset.bound = '1'; run(); }
  function bindScrubbers(root = document) { $$('.scrubber', root).forEach(input => bindOnce(input, () => { input.addEventListener('input', () => { if (state.currentItem?.isAd || !Number.isFinite(audio.duration)) return; audio.currentTime = audio.duration * (Number(input.value) / 100); renderProgress(); }); })); }
  function bindDynamicActions(root = document) { $$('[data-action]', root).forEach(button => bindOnce(button, () => { button.addEventListener('click', event => { event.stopPropagation(); const action = button.dataset.action; if (action === 'toggle-play') togglePlay(); if (action === 'next') nextTrack(); if (action === 'previous') previousTrack(); if (action === 'open-player') openPlayer(); if (action === 'close-player') closePlayer(); if (action === 'next-station') { const index = state.stations.findIndex(station => station.id === state.currentStation.id); tuneStation(state.stations[(index + 1) % state.stations.length]); } }); })); bindVolumeSliders(root); }

  /* --- Volume -------------------------------------------------------------- */
  function applyVolume(value, { save = true } = {}) {
    state.volume = clamp(Number(value) || 0, 0, 1);
    audio.volume = state.volume;
    if (state.gain) state.gain.gain.value = state.volume;
    $$('.volume-slider').forEach(input => { if (Number(input.value) !== state.volume) input.value = state.volume; });
    if (save) saveState();
  }
  function bindVolumeSliders(root = document) { $$('.volume-slider', root).forEach(input => bindOnce(input, () => { input.value = state.volume; input.addEventListener('input', () => applyVolume(input.value)); })); }
  /* When the platform ignores audio.volume the row is hidden outright rather than replaced
   * with a notice — the explanation lives in Settings, not stuck under the transport. */
  function updateVolumeVisibility() {
    const wanted = state.prefs.volume !== false;
    const usable = state.volumeSupported || Boolean(state.gain);
    $$('.volume-row, .bar-volume').forEach(row => { row.hidden = !(wanted && usable); });
    const forceRow = $('#row-force-volume'); if (forceRow) forceRow.hidden = state.volumeSupported;
    const note = $('#volume-note');
    if (note) note.textContent = usable ? 'Show the in-app volume control' : 'Unavailable on this device — see below';
  }
  /* iOS makes HTMLMediaElement.volume read-only, so the only way to honour the slider there
   * is a Web Audio gain stage. It stays opt-in: routing through an AudioContext lets iOS
   * suspend playback in the background, which is exactly what this player avoids by default. */
  function enableForcedVolume() {
    if (state.gain) return true;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return false;
    try {
      state.audioCtx = new Ctx();
      const source = state.audioCtx.createMediaElementSource(audio);
      state.gain = state.audioCtx.createGain();
      state.gain.gain.value = state.volume;
      source.connect(state.gain).connect(state.audioCtx.destination);
      state.audioCtx.resume?.();
      document.addEventListener('visibilitychange', () => { if (!document.hidden) state.audioCtx?.resume?.(); });
      return true;
    } catch (error) { console.warn('Web Audio volume unavailable:', error); state.audioCtx = null; state.gain = null; return false; }
  }
  function renderSearch(query) { const results = $('#search-results'); if (!results) return; const term = query.toLowerCase().trim(); if (!term) { results.innerHTML = '<div class="empty-state">Search your radio library.</div>'; return; } const matches = []; state.stations.filter(station => station.id !== 'all').forEach(station => station.tracks.forEach(track => { if (`${track.title} ${track.artist} ${station.name}`.toLowerCase().includes(term)) matches.push({ track, station }); })); results.innerHTML = ''; if (!matches.length) { results.innerHTML = '<div class="empty-state">No signal found.</div>'; return; } matches.forEach(({ track, station }) => results.append(renderTrackRow(track, station))); }
  function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#039;' }[char])); }
  function announce(message) { const live = $('#live-region'); live.textContent = ''; window.setTimeout(() => { live.textContent = message; }, 20); }
  function updateStatus() { $('#sidebar-status').textContent = state.currentItem?.isAd ? 'Station ident' : (state.isPlaying ? 'Playing now' : 'Paused'); }
  function showToast(message, isError = false) {
    const toast = $('#toast'); if (!toast) return;
    window.clearTimeout(state.toastTimer);
    toast.textContent = message; toast.classList.toggle('is-error', isError); toast.hidden = false;
    window.requestAnimationFrame(() => toast.classList.add('is-visible'));
    state.toastTimer = window.setTimeout(() => {
      toast.classList.remove('is-visible');
      state.toastTimer = window.setTimeout(() => { toast.hidden = true; }, 320);
    }, isError ? 7000 : 2600);
  }
  function clearToast() { const toast = $('#toast'); if (!toast || toast.hidden) return; window.clearTimeout(state.toastTimer); toast.classList.remove('is-visible'); state.toastTimer = window.setTimeout(() => { toast.hidden = true; }, 320); }
  function showError(message) { $('#sidebar-status').textContent = message; showToast(message, true); announce(message); }
  function openPlayer() { $('#player-sheet').classList.add('is-open'); $('#player-sheet').setAttribute('aria-hidden', 'false'); }
  function closePlayer() { $('#player-sheet').classList.remove('is-open'); $('#player-sheet').setAttribute('aria-hidden', 'true'); }
  /* --- Themes and preferences --------------------------------------------- */
  function loadPrefs() {
    let theme = 'red';
    try { theme = localStorage.getItem(THEME_KEY) || 'red'; } catch {}
    // An unrecognised id (including any saved before the themes were renamed) falls back.
    state.theme = THEMES.some(item => item.id === theme) ? theme : 'red';
    try { const saved = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null'); if (saved && typeof saved === 'object') state.prefs = { ...state.prefs, ...saved }; } catch {}
  }
  function savePrefs() { try { localStorage.setItem(PREFS_KEY, JSON.stringify(state.prefs)); } catch {} }
  function applyTheme(id, { notify = false } = {}) {
    const theme = THEMES.find(item => item.id === id) || THEMES[0];
    state.theme = theme.id;
    document.documentElement.dataset.theme = theme.id;
    $('meta[name="theme-color"]')?.setAttribute('content', theme.bg);
    try { localStorage.setItem(THEME_KEY, theme.id); } catch {}
    renderThemeOptions();
    if (notify) { showToast(`${theme.name} theme applied`); announce(`${theme.name} theme applied`); }
  }
  function renderThemeOptions() {
    const container = $('#theme-options'); if (!container) return;
    container.innerHTML = '';
    THEMES.forEach(theme => {
      const selected = theme.id === state.theme;
      const option = document.createElement('button');
      option.type = 'button';
      option.className = `theme-option${selected ? ' is-selected' : ''}`;
      option.setAttribute('role', 'radio');
      option.setAttribute('aria-checked', String(selected));
      option.style.cssText = `--o-bg:${theme.bg};--o-panel:${theme.panel};--o-accent:${theme.accent};--o-text:${theme.text};--o-radius:${theme.radius}`;
      option.innerHTML = `<span class="theme-preview" aria-hidden="true"><span class="tp-side"></span><span class="tp-main"><span class="tp-line"></span><span class="tp-line short"></span><span class="tp-play"></span></span></span><span class="theme-label"><strong>${escapeHtml(theme.name)}</strong><small>${escapeHtml(theme.hint)}</small></span><span class="theme-check" aria-hidden="true">✓</span>`;
      option.addEventListener('click', () => applyTheme(theme.id, { notify: true }));
      container.append(option);
    });
  }
  function setupSettings() {
    const ads = $('#setting-ads');
    if (ads) { ads.checked = state.prefs.ads !== false; ads.addEventListener('change', () => { state.prefs.ads = ads.checked; savePrefs(); showToast(ads.checked ? 'Station idents on' : 'Station idents off'); }); }
    const volume = $('#setting-volume');
    if (volume) { volume.checked = state.prefs.volume !== false; volume.addEventListener('change', () => { state.prefs.volume = volume.checked; savePrefs(); updateVolumeVisibility(); showToast(volume.checked ? 'Volume slider shown' : 'Volume slider hidden'); }); }
    const force = $('#setting-force-volume');
    if (force) {
      force.checked = Boolean(state.prefs.forceVolume);
      force.addEventListener('change', () => {
        if (!force.checked) { state.prefs.forceVolume = false; savePrefs(); showToast('Reload the page to hand volume back to your device.'); return; }
        if (enableForcedVolume()) { state.prefs.forceVolume = true; savePrefs(); applyVolume(state.volume); updateVolumeVisibility(); showToast('In-app volume enabled.'); }
        else { force.checked = false; showToast('Web Audio is unavailable in this browser.', true); }
      });
    }
    renderThemeOptions();
  }

  function setupMediaSession() {
    if (!('mediaSession' in navigator)) return;
    const actions = { play, pause, nexttrack: nextTrack, previoustrack: previousTrack, seekto: details => { if (!state.currentItem?.isAd && Number.isFinite(details.seekTime)) audio.currentTime = clamp(details.seekTime, 0, audio.duration || details.seekTime); updatePositionState(); renderProgress(); }, seekbackward: details => seekBy(-(details.seekOffset || 10)), seekforward: details => seekBy(details.seekOffset || 10), stop: pause };
    Object.entries(actions).forEach(([action, handler]) => { try { navigator.mediaSession.setActionHandler(action, handler); } catch {} });
  }

  function setupAudio() {
    audio.addEventListener('play', () => setPlaybackState(true)); audio.addEventListener('pause', () => setPlaybackState(false)); audio.addEventListener('timeupdate', () => { renderProgress(); if (state.isPlaying) saveStateIfDue(); }); audio.addEventListener('durationchange', renderProgress); audio.addEventListener('loadedmetadata', renderProgress); audio.addEventListener('ended', stageAdOrSongAfterEnd); audio.addEventListener('loadeddata', () => { state.consecutiveFailures = 0; clearTimeout(state.stalledTimer); }); audio.addEventListener('error', () => handlePlaybackFailure('Could not load this file')); audio.addEventListener('stalled', () => { clearTimeout(state.stalledTimer); state.stalledTimer = window.setTimeout(() => { if (audio.readyState < 3) handlePlaybackFailure('Playback stalled'); }, 1800); });
    state.timer = window.setInterval(() => { if (state.isPlaying) { saveState(); updatePositionState(); } }, 5000);
    audio.volume = state.volume;
    window.setTimeout(() => { const uaSuggestsIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); state.volumeSupported = !uaSuggestsIOS && Math.abs(audio.volume - state.volume) < .1; updateVolumeVisibility(); }, 0);
  }
  let lastSavedAt = 0; function saveStateIfDue() { const now = Date.now(); if (now - lastSavedAt > 4800) { saveState(); lastSavedAt = now; } }
  function handlePlaybackFailure(reason) {
    if (!state.currentItem) return;
    state.consecutiveFailures += 1;
    console.warn(`${reason}:`, state.currentItem.src);
    // A broken ident should never strand the station, so it falls through to a song too.
    if (state.consecutiveFailures >= 5) { setPlaybackState(false); state.wantsPlayback = false; showError(fileProtocolHint() || 'Five files in a row failed to load. Check the music folder.'); return; }
    stageNextSong({ autoplay: state.wantsPlayback, announce: false });
  }
  function fileProtocolHint() { return location.protocol === 'file:' ? 'No audio could be loaded from disk. Serve the folder over http:// instead of opening the file directly.' : ''; }

  function setupEvents() {
    $$('[data-view]').forEach(button => button.addEventListener('click', () => setView(button.dataset.view)));
    bindDynamicActions(); bindScrubbers(); $('#search-input').addEventListener('input', event => renderSearch(event.target.value));
    document.addEventListener('keydown', event => { if (event.key === 'Escape') { closePlayer(); return; } if (event.target.matches('input')) return; if (event.code === 'Space') { event.preventDefault(); togglePlay(); } if (event.key === 'ArrowRight' && event.shiftKey) nextTrack(); else if (event.key === 'ArrowLeft' && event.shiftKey) previousTrack(); else if (event.key === 'ArrowRight') seekBy(10); else if (event.key === 'ArrowLeft') seekBy(-10); else if (event.key === '[') { const index = state.stations.findIndex(station => station.id === state.currentStation.id); tuneStation(state.stations[(index - 1 + state.stations.length) % state.stations.length]); } else if (event.key === ']') { const index = state.stations.findIndex(station => station.id === state.currentStation.id); tuneStation(state.stations[(index + 1) % state.stations.length]); } });
    window.addEventListener('pause', saveState); window.addEventListener('pagehide', saveState);
    let touchStart = 0; $('.sheet-panel').addEventListener('touchstart', event => { touchStart = event.touches[0].clientY; }, { passive: true }); $('.sheet-panel').addEventListener('touchend', event => { if (event.changedTouches[0].clientY - touchStart > 80) closePlayer(); }, { passive: true });
  }

  /* setupAudio runs before the first track is staged so a file that fails on load is
   * caught by the error handler instead of failing silently. */
  async function init() { loadPrefs(); applyTheme(state.theme); await loadManifest(); setupAudio(); restoreState(); setupMediaSession(); setupEvents(); setupSettings(); renderAll(); setView('listen'); }
  init();
})();
