// 웹 버전 전용: 한 번 연 뒤에는 인터넷이 느려도 화면이 바로 뜨게 한다. 코드를 바꾸면 VERSION을 올린다.
const VERSION = 'mj-3.2.1';
const SHELL = ['./', 'index.html', 'style.css', 'jarvis-icon.svg', 'manifest.webmanifest', ...['main', 'state', 'desk', 'ai', 'voice', 'hud', 'skills', 'asr', 'asr-worker', 'asr-tap'].map(n => `js/${n}.js`)];
addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => skipWaiting())));
addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('mj-') && k !== VERSION).map(k => caches.delete(k)))).then(() => clients.claim())));
addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.includes('/download/') || u.pathname.endsWith('.gz') || e.request.headers.has('range')) return;
  // 새 버전을 먼저 받고, 인터넷이 안 되면 저장해 둔 것을 쓴다. 효과음은 저장본을 먼저 쓴다.
  const net = () => fetch(e.request).then(r => { if (r.ok) { const c = r.clone(); caches.open(VERSION).then(x => x.put(e.request, c)); } return r; });
  e.respondWith(u.pathname.includes('/sounds/') ? caches.match(e.request).then(r => r || net()) : net().catch(() => caches.match(e.request, { ignoreSearch: true })));
});
