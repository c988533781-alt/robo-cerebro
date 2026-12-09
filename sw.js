/*
 * sw.js — O "ajudante" (service worker) que faz o robô funcionar como aplicativo.
 *
 * Estratégia: "primeiro a internet, depois a cópia guardada".
 *  - Com internet: pega sempre a versão mais nova do GitHub (assim o que você
 *    mudar lá chega no app sozinho) e guarda uma cópia no celular.
 *  - Sem internet: abre a cópia guardada (o rosto aparece; conversar precisa de internet).
 *
 * Ele só cuida dos arquivos do próprio robô. As conversas com a IA (Groq, Claude)
 * passam direto, nunca são guardadas.
 */

const CACHE = 'robo-v10';

const ARQUIVOS = [
  './',
  './index.html',
  './manifest.json',
  './css/style.css',
  './js/olhos.js',
  './js/config.js',
  './js/memoria.js',
  './js/cerebro.js',
  './js/voz.js',
  './js/corpo.js',
  './js/danca.js',
  './js/camera.js',
  './js/main.js',
  './icones/icone-192.png',
  './icones/icone-512.png',
];

// Instalação: guarda uma primeira cópia
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARQUIVOS)).catch(() => {}));
  self.skipWaiting();
});

// Ativação: apaga cópias de versões antigas
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((nomes) => Promise.all(nomes.filter((n) => n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const pedido = e.request;
  // Só arquivos do próprio robô, e só leitura (GET)
  if (pedido.method !== 'GET' || new URL(pedido.url).origin !== self.location.origin) return;

  e.respondWith(
    fetch(pedido)
      .then((resposta) => {
        if (resposta.ok) {
          const copia = resposta.clone();
          caches.open(CACHE).then((c) => c.put(pedido, copia));
        }
        return resposta;
      })
      .catch(() =>
        caches.match(pedido, { ignoreSearch: true })
          .then((r) => r || caches.match('./index.html'))
      )
  );
});
