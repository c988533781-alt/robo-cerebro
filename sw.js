/*
 * sw.js — O "ajudante" (service worker) que faz o robô funcionar como aplicativo.
 *
 *  - Com internet: pega a versão mais nova do GitHub e guarda uma cópia no celular.
 *  - Internet fraca: se demorar mais de 4 segundos, abre a cópia guardada.
 *  - Sem internet: abre a cópia guardada.
 *
 * Ele cuida só dos arquivos do robô e dos pedaços de mapa que você já viu.
 * As conversas com a IA e os recados do localizador passam direto, nunca são guardados.
 */

const CACHE = 'robo-v11';
const CACHE_MAPA = 'robo-mapa-v1';
const MAX_PEDACOS_DE_MAPA = 300;

const ARQUIVOS = [
  './', './index.html', './localizar.html', './manifest.json',
  './css/style.css', './css/localizar.css',
  './js/olhos.js', './js/config.js', './js/memoria.js', './js/cerebro.js', './js/voz.js',
  './js/ouvido-local.js', './js/captura-worklet.js', './js/offline.js',
  './js/localizador.js', './js/local.js', './js/mapa.js', './js/localizar.js',
  './js/corpo.js', './js/danca.js', './js/camera.js', './js/main.js',
  './lib/leaflet/leaflet.js', './lib/leaflet/leaflet.css', './lib/qrcode.js', './lib/voz/vosk-worker.js',
  './icones/icone-192.png', './icones/icone-512.png',
];

// Instalação: guarda uma cópia de tudo. Se um arquivo falhar, os outros continuam.
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(
    ARQUIVOS.map((a) => c.add(new Request(a, { cache: 'reload' })).catch((erro) => console.warn('Não guardei', a, erro)))
  )));
  self.skipWaiting();
});

// Ativação: apaga cópias de versões antigas
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((nomes) => Promise.all(nomes.filter((n) => n !== CACHE && n !== CACHE_MAPA).map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

async function arquivoDoRobo(pedido) {
  const c = await caches.open(CACHE);
  const rede = fetch(pedido).then((r) => { if (r.ok) c.put(pedido, r.clone()); return r; });
  rede.catch(() => {});
  // Internet fraca: só troca pela cópia se for exatamente a mesma versão do arquivo
  const demora = new Promise((ok) => setTimeout(async () => { const g = await c.match(pedido); if (g) ok(g); }, 4000));
  try { return await Promise.race([rede, demora]); } catch (_) {
    return (await c.match(pedido, { ignoreSearch: true })) || (pedido.mode === 'navigate' ? c.match('./index.html') : Response.error());
  }
}

async function pedacoDoMapa(pedido) {
  const c = await caches.open(CACHE_MAPA);
  try {
    const r = await fetch(pedido);
    if (r.ok) {
      await c.put(pedido, r.clone());
      const todos = await c.keys();
      for (const velho of todos.slice(0, Math.max(0, todos.length - MAX_PEDACOS_DE_MAPA))) await c.delete(velho);
    }
    return r;
  } catch (_) { return (await c.match(pedido)) || Response.error(); }
}

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin === 'https://tile.openstreetmap.org') e.respondWith(pedacoDoMapa(e.request));
  // O modelo de voz (32 MB) já é guardado pelo motor de voz: não guarda duas vezes
  else if (url.origin === self.location.origin && !url.pathname.endsWith('modelo-pt.tar.gz')) e.respondWith(arquivoDoRobo(e.request));
});
