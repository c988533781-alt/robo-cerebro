/*
 * local.js — Onde o robô está: GPS do celular, lugares com nome e o "me encontre".
 *
 *  - O GPS funciona sem internet (ao ar livre). O desenho do mapa vem do OpenStreetMap e precisa de
 *    internet; os pedaços que você já viu ficam guardados.
 *  - 🔒 A posição não vai para a IA e não é gravada na memória. Só sai do celular, trancada,
 *    se VOCÊ ligar o localizador na tela do mapa.
 */
const LUGARES_CHAVE = 'robo.lugares';
const LOCALIZADOR_CHAVE = 'robo.localizador';

/** Distância em metros e rumo entre dois pontos */
function distanciaERumo(a, b) {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  const y = Math.sin(dLon) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos(dLon);
  const graus = (Math.atan2(y, x) / r + 360) % 360;
  const rumo = ['norte', 'nordeste', 'leste', 'sudeste', 'sul', 'sudoeste', 'oeste', 'noroeste'][Math.round(graus / 45) % 8];
  return { metros: 12742000 * Math.asin(Math.min(1, Math.sqrt(h))), rumo };
}
const falarDistancia = (m) => (m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} metros` : `${(m / 1000).toFixed(1).replace('.', ',')} quilômetros`);

class Local {
  constructor() {
    this.suportado = 'geolocation' in navigator;
    this.ultima = null;        // { lat, lon, precisao, em }
    this.aoMudar = null;
    this.aoTocarSom = null;
    this.aoLocalizador = null; // aoLocalizador(texto) para mostrar o estado
    this._quemUsa = new Set();
    this.lugares = this._ler(LUGARES_CHAVE, []);
    const l = this._ler(LOCALIZADOR_CHAVE, {});
    this.segredo = CanalSecreto.valido(l.segredo) ? l.segredo : null;
    this.localizadorLigado = !!l.ligado && !!this.segredo;
  }

  _ler(chave, padrao) { try { return JSON.parse(localStorage.getItem(chave)) || padrao; } catch (_) { return padrao; } }

  // ---------------- GPS ----------------
  _guardar(p) {
    this.ultima = { lat: p.coords.latitude, lon: p.coords.longitude, precisao: p.coords.accuracy, em: p.timestamp };
    this.aoMudar?.(this.ultima);
    this._talvezMandar();
  }

  /** Liga o GPS enquanto alguém ("mapa" ou "localizador") precisar dele */
  usar(quem) {
    if (!this.suportado) return;
    this._quemUsa.add(quem);
    if (this._vigia !== undefined) return;
    this._vigia = navigator.geolocation.watchPosition((p) => this._guardar(p), (e) => { this.erro = Local.explicar(e); this.aoMudar?.(null); },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 60000 });
  }

  largar(quem) {
    this._quemUsa.delete(quem);
    if (this._quemUsa.size || this._vigia === undefined) return;
    navigator.geolocation.clearWatch(this._vigia);
    this._vigia = undefined;
  }

  static explicar(e) {
    if (e.code === 1) return 'Não tenho permissão para usar o GPS. Libere em Info do app → Permissões → Local.';
    return 'Não consegui pegar o sinal do GPS. Tente perto de uma janela ou ao ar livre, com a localização do celular ligada.';
  }

  /** A posição de agora (até 1 minuto atrás serve) */
  onde() {
    if (!this.suportado) return Promise.reject(new Error('Este aparelho não tem GPS.'));
    if (this.ultima && Date.now() - this.ultima.em < 60000) return Promise.resolve(this.ultima);
    return new Promise((ok, nao) => navigator.geolocation.getCurrentPosition((p) => { this._guardar(p); ok(this.ultima); },
      (e) => nao(new Error(Local.explicar(e))), { enableHighAccuracy: true, maximumAge: 60000, timeout: 20000 }));
  }

  // ---------------- Lugares com nome ----------------
  async salvarLugar(nome) {
    nome = (nome || '').replace(/\s+/g, ' ').trim().slice(0, 30);
    if (!nome) throw new Error('Qual é o nome do lugar?');
    const p = await this.onde();
    if (p.precisao > 150) throw new Error('O GPS está impreciso agora. Tente de novo ao ar livre.');
    this.lugares = this.lugares.filter((l) => semAcento(l.nome) !== semAcento(nome));
    this.lugares.push({ nome, lat: p.lat, lon: p.lon });
    localStorage.setItem(LUGARES_CHAVE, JSON.stringify(this.lugares.slice(-30)));
  }

  apagarLugar(nome) {
    this.lugares = this.lugares.filter((l) => l.nome !== nome);
    localStorage.setItem(LUGARES_CHAVE, JSON.stringify(this.lugares));
  }

  /** Uma frase dizendo onde está, sem precisar de internet */
  async frase() {
    const p = await this.onde();
    if (!this.lugares.length) return 'Achei minha posição no GPS, mas ainda não conheço nenhum lugar. Abra o mapa e salve a nossa casa.';
    const perto = this.lugares.map((l) => ({ l, ...distanciaERumo(l, p) })).sort((a, b) => a.metros - b.metros)[0];
    if (perto.metros <= Math.max(40, Math.min(p.precisao, 100))) return `Estou em ${perto.l.nome}.`;
    return `Estou a ${p.precisao > 100 ? 'mais ou menos ' : ''}${falarDistancia(perto.metros)} de ${perto.l.nome}, para o lado ${perto.rumo}.`;
  }

  // ---------------- Localizador ----------------
  _guardarLocalizador() { localStorage.setItem(LOCALIZADOR_CHAVE, JSON.stringify({ segredo: this.segredo, ligado: this.localizadorLigado })); }

  async ligarLocalizador() {
    if (!this.segredo) this.segredo = CanalSecreto.novoSegredo();
    this.localizadorLigado = true;
    this._guardarLocalizador();
    this.usar('localizador');
    this.canal?.fechar();
    const canal = this.canal = new CanalSecreto(this.segredo, 'robo', Local.servico);
    await canal.escutar(async (d) => {
      if (Date.now() - d.em > VALIDADE_PEDIDO_MS) return;     // pedido velho
      if (d.t === 'onde') {
        try { await this.onde(); await this.mandarPosicao('pedido'); } catch (e) { canal.mandar({ t: 'erro', texto: e.message }).catch(() => {}); }
      } else if (d.t === 'som') this.aoTocarSom?.();
    }, (ok) => this.aoLocalizador?.(ok ? 'Localizador ligado ✔' : 'Localizador ligado, esperando a internet...'));
  }

  desligarLocalizador() {
    this.localizadorLigado = false;
    this._guardarLocalizador();
    this.canal?.fechar();
    this.canal = null;
    this.largar('localizador');
  }

  /** Sorteia outro segredo: todos os celulares cadastrados param de ver o robô */
  async trocarSegredo() {
    const ligado = this.localizadorLigado;
    this.desligarLocalizador();
    this.segredo = CanalSecreto.novoSegredo();
    this._mandada = null;
    this._guardarLocalizador();
    if (ligado) await this.ligarLocalizador();
  }

  get link() { return new URL('localizar.html#' + this.segredo, location.href.split('#')[0]).href; }

  async mandarPosicao(motivo = 'movimento') {
    if (!this.canal || !this.ultima) return;
    let bateria = null;
    try { bateria = Math.round((await navigator.getBattery()).level * 100); } catch (_) { /* sem essa informação */ }
    const u = this.ultima;
    this._mandada = { lat: u.lat, lon: u.lon, em: Date.now() };
    await this.canal.mandar({ t: 'pos', lat: +u.lat.toFixed(6), lon: +u.lon.toFixed(6), precisao: Math.round(u.precisao), medida: u.em, bateria, motivo });
  }

  /** Andou mais de 50 m? Avisa, no máximo a cada 5 minutos. Parado, avisa a cada 30 minutos. (Limite do serviço: 250 por dia.) */
  _talvezMandar() {
    if (!this.canal || !this.ultima) return;
    const m = this._mandada, passou = m ? Date.now() - m.em : Infinity;
    const andou = m ? distanciaERumo(m, this.ultima).metros > Math.max(50, this.ultima.precisao) : true;
    if (passou > 30 * 60000 || (andou && passou > 5 * 60000)) this.mandarPosicao().catch((e) => this.aoLocalizador?.('⚠ ' + e.message));
  }
}
