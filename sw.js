/* Optional shell cache. Enable by uncommenting the registration line in app.js.
 * Audio is deliberately never intercepted: MP3 range requests must go straight to the network. */
const SHELL = 'radio-shell-v1';
const SHELL_FILES = ['./', './index.html', './styles.css', './app.js', './manifest.webmanifest', './icons/radio.svg'];
self.addEventListener('install', event => event.waitUntil(caches.open(SHELL).then(cache => cache.addAll(SHELL_FILES))));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (url.pathname.match(/\.(mp3|wav|ogg|m4a)$/i) || event.request.headers.has('range')) return;
  event.respondWith(caches.match(event.request).then(cached => cached || fetch(event.request).then(response => { const copy = response.clone(); caches.open(SHELL).then(cache => cache.put(event.request, copy)); return response; })));
});
