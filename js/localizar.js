/* localizar.js — A página que abre no SEU celular para achar o robô. */
const GUARDADO = 'robo.dono.segredo';
const $ = (id) => document.getElementById(id);

// O código vem depois do # (essa parte do endereço nunca é enviada ao servidor). Guarda e tira da barra.
const doLink = location.hash.slice(1);
if (doLink) {
  if (CanalSecreto.valido(doLink)) localStorage.setItem(GUARDADO, doLink);
  history.replaceState(null, '', location.pathname);
}
const segredo = localStorage.getItem(GUARDADO);

const estado = (t) => { $('estado').textContent = t; };
let ultima = null, esperando = null, m = null;

function haQuantoTempo(em) {
  const min = Math.max(0, Math.round((Date.now() - em) / 60000));
  if (min < 1) return 'agora mesmo';
  if (min < 60) return `há ${min} min`;
  return `há ${Math.floor(min / 60)} h ${min % 60} min`;
}

function mostrar() {
  if (!ultima) return;
  $('detalhe').textContent = `Última posição ${haQuantoTempo(ultima.medida)} · precisão de ${ultima.precisao} m` +
    (ultima.bateria != null ? ` · bateria do celular dele: ${ultima.bateria}%` : '');
}

function recebeu(d) {
  if (d.t === 'erro') { clearTimeout(esperando); estado('O robô respondeu: ' + String(d.texto).slice(0, 200)); return; }
  if (d.t !== 'pos' || ![d.lat, d.lon, d.precisao, d.medida].every(Number.isFinite) || (ultima && d.medida < ultima.medida)) return;
  clearTimeout(esperando);
  ultima = d;
  m.camadaRobo.clearLayers();
  L.circle([d.lat, d.lon], { radius: d.precisao, color: '#0a7d8c', weight: 1 }).addTo(m.camadaRobo);
  L.marker([d.lat, d.lon], { icon: iconeDoMapa('🤖') }).addTo(m.camadaRobo);
  m.mapa.setView([d.lat, d.lon], Math.max(m.mapa.getZoom(), 16));
  $('linkRota').href = `https://www.google.com/maps/dir/?api=1&destination=${d.lat},${d.lon}`;
  $('rota').hidden = false;
  estado('Robô encontrado.');
  mostrar();
}

async function comecar() {
  m = criarMapa('mapa');
  if (!CanalSecreto.valido(segredo)) {
    estado('Este celular ainda não está ligado ao robô.');
    $('detalhe').textContent = 'No celular do robô, toque em 🗺 → Ligar o localizador e leia o código com a câmera deste celular.';
    for (const id of ['pedir', 'som', 'esquecer']) $(id).disabled = true;
    return;
  }
  const canal = new CanalSecreto(segredo, 'dono');
  const mandar = async (t, texto) => {
    try {
      await canal.mandar({ t });
      estado(texto);
      clearTimeout(esperando);
      if (t === 'onde') esperando = setTimeout(() => estado('O robô não respondeu. O app dele precisa estar aberto e com internet.'), 35000);
    } catch (e) { estado('⚠ ' + (navigator.onLine ? e.message : 'Este celular está sem internet.')); }
  };
  $('pedir').onclick = () => mandar('onde', 'Perguntando ao robô...');
  $('som').onclick = () => mandar('som', 'Pedi para ele tocar um som.');
  $('esquecer').onclick = () => {
    if (!confirm('Este celular vai deixar de ver o robô. Continuar?')) return;
    localStorage.removeItem(GUARDADO);
    location.reload();
  };
  setInterval(mostrar, 30000);
  try {
    await canal.escutar(recebeu);
    const antigas = await canal.antigos();
    const pos = antigas.filter((d) => d.t === 'pos').pop();
    if (pos) recebeu(pos);
    await mandar('onde', 'Perguntando ao robô...');
  } catch (e) { estado('⚠ ' + (navigator.onLine ? e.message : 'Este celular está sem internet.')); }
}
comecar();
