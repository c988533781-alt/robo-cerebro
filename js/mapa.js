/* mapa.js — O desenho do mapa (Leaflet + OpenStreetMap), usado no robô e na página localizar.html. */

const iconeDoMapa = (emoji) => L.divIcon({ className: 'icone-mapa', html: emoji, iconSize: [32, 32], iconAnchor: [16, 16] });

function criarMapa(id) {
  const mapa = L.map(id, { zoomControl: true }).setView([-15, -52], 3);
  mapa.attributionControl.setPrefix('Leaflet');
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, crossOrigin: true, attribution: '© colaboradores do OpenStreetMap',
  }).addTo(mapa);
  return { mapa, camadaRobo: L.layerGroup().addTo(mapa), camadaLugares: L.layerGroup().addTo(mapa) };
}
