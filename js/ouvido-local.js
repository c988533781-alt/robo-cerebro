/*
 * ouvido-local.js — O robô escuta o nome dele DENTRO do celular.
 *
 * Por que assim?
 *  - Funciona no app instalado (o reconhecimento do Chrome falha nele) e sem internet.
 *  - 🔒 O som da casa não sai do celular. Só quando a frase COMEÇA com o nome do robô (ou depois
 *    de tocar no 🎤) aquele pedaço vai para o Whisper do Groq, se houver internet e chave.
 *
 * O motor é o Vosk (pasta lib/voz). O modelo tem 32 MB e é baixado uma vez só.
 * Para o celular dar conta, ele procura só o nome e os comandos da lista abaixo. O resto do pedido é
 * entendido pelo Whisper ou, sem internet, por um ditado livre mais lento e menos preciso.
 */

const TAXA_SOM = 16000;
const COMANDOS_DE_VOZ = [
  'que horas são', 'que dia é hoje', 'dança', 'dança para mim', 'onde você está', 'onde nós estamos',
  'quem é você', 'pode parar', 'para', 'tchau', 'boa noite', 'bom dia', 'boa tarde', 'conta uma piada',
  'meus lembretes', 'o que você lembra de mim', 'tudo bem', 'abre o mapa', 'fecha o mapa', 'o que você sabe fazer',
];
// Palavras parecidas com "robô", para ele ter outra opção na hora da dúvida
const PARECIDAS = ['bobo', 'bolo', 'rolo', 'novo', 'lobo', 'globo'];
const CUMPRIMENTOS = ['ei', 'oi', 'olá', 'ô'];

const semAcento = (t) => (t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Guarda o som num arquivo WAV (para mandar ao Whisper) */
function paraWav(som) {
  const b = new DataView(new ArrayBuffer(44 + som.length * 2));
  const txt = (p, s) => { for (let i = 0; i < s.length; i++) b.setUint8(p + i, s.charCodeAt(i)); };
  txt(0, 'RIFF'); b.setUint32(4, 36 + som.length * 2, true); txt(8, 'WAVEfmt ');
  b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
  b.setUint32(24, TAXA_SOM, true); b.setUint32(28, TAXA_SOM * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true);
  txt(36, 'data'); b.setUint32(40, som.length * 2, true);
  for (let i = 0; i < som.length; i++) b.setInt16(44 + i * 2, Math.max(-1, Math.min(1, som[i])) * 32767, true);
  return new Blob([b.buffer], { type: 'audio/wav' });
}

/**
 * Procura o nome no COMEÇO da frase ("Robô, ...", "Ei robô, ...").
 * Devolve o que vem depois, ou null. No meio da frase não vale: senão ele acordaria à toa.
 */
function depoisDoNome(texto, nomes, extras = []) {
  let t = semAcento(texto);
  const cumprimento = new RegExp('^(?:' + CUMPRIMENTOS.map(semAcento).join('|') + ') ');
  t = t.replace(cumprimento, '');
  for (const nome of [...nomes, ...extras].map(semAcento).filter(Boolean)) {
    if (t === nome) return '';
    if (t.startsWith(nome + ' ')) return t.slice(nome.length + 1).trim();
  }
  return null;
}

class EscutaLocal {
  constructor() {
    this.suportado = !!(window.Worker && window.WebAssembly && window.AudioWorkletNode && navigator.mediaDevices?.getUserMedia);
    this.pronta = false;
    this.nomes = ['robo'];
    this.aoFrase = null;       // aoFrase({ texto, som, segundos }) quando alguém termina de falar
    this.aoSilencio = null;    // aoSilencio(ms) enquanto ninguém fala
    this.aoParcial = null;
    this.ultimoErro = '';
    this._fila = [];
    this._reiniciarSom();
  }

  _reiniciarSom() {
    this._antes = [];          // o meio segundo antes de a fala começar
    this._som = [];
    this._textos = [];
    this._falando = false;
    this._altos = 0;
    this._quieto = 0;
    this._piso = this._piso || 0.006;
    this._desde = performance.now();
  }

  // ---------------- Motor ----------------
  /** Liga o motor. Na primeira vez baixa o modelo (32 MB); depois ele já está no celular. */
  carregar() {
    if (!this._carregando) {
      this._carregando = this._carregar().catch((e) => {
        this.ultimoErro = 'motor: ' + (e.message || e);
        this._carregando = null;
        this._worker?.terminate();
        this._worker = null;
        this._fila = [];
        throw e;
      });
    }
    return this._carregando;
  }

  async _carregar() {
    this._worker = new Worker('lib/voz/vosk-worker.js');
    const falhou = new Promise((_, nao) => { this._worker.onerror = (e) => nao(new Error(e.message || 'o motor de voz parou')); });
    this._worker.onmessage = (e) => { if (e.data) this._fila.shift()?.(e.data); };
    const r = await Promise.race([this._pedir({ action: 'load', modelUrl: new URL('lib/voz/modelo-pt.tar.gz', location.href).href }), falhou]);
    if (r.event !== 'load' || !r.result) throw new Error(r.error || 'não consegui abrir o modelo');
    this._worker.postMessage({ action: 'create', recognizerId: 'livre', sampleRate: TAXA_SOM });
    this.pronta = true;
    this._criarLista();
    return true;
  }

  _pedir(msg, levar = []) {
    return new Promise((ok) => { this._fila.push(ok); this._worker.postMessage(msg, levar); });
  }

  definirNomes(nomes) {
    const novos = [...new Set(['robô', ...nomes.map((n) => n.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').trim()).filter(Boolean)])];
    if (novos.join() === (this._nomesCrus || []).join()) return;
    this._nomesCrus = novos;
    this.nomes = novos.map(semAcento);
    if (this.pronta) this._criarLista();
  }

  _criarLista() {
    const nomes = this._nomesCrus || ['robô'];
    const lista = [...nomes, ...CUMPRIMENTOS, ...PARECIDAS, ...COMANDOS_DE_VOZ];
    for (const n of nomes) lista.push(...CUMPRIMENTOS.map((c) => c + ' ' + n));
    this._lista = 'lista' + (this._numLista = (this._numLista || 0) + 1);
    this._worker.postMessage({ action: 'create', recognizerId: this._lista, sampleRate: TAXA_SOM, grammar: JSON.stringify([...lista, '[unk]']) });
  }

  _pedaco(som, qual) {
    const alto = som.map((v) => v * 32768);
    return this._pedir({ action: 'audioChunk', recognizerId: qual, data: alto, sampleRate: TAXA_SOM }, [alto.buffer]);
  }

  /** Ditado livre: entende qualquer frase, mas é mais lento e erra mais. Só para quando não há Whisper. */
  async ditar(som) {
    const textos = [];
    const tudo = new Float32Array(som.length + TAXA_SOM / 2);
    tudo.set(som);
    for (let i = 0; i < tudo.length; i += 3200) {
      const r = await this._pedaco(tudo.slice(i, i + 3200), 'livre');
      if (r.event === 'result' && r.result.text) textos.push(r.result.text);
    }
    const r = await this._pedir({ action: 'retrieveFinalResult', recognizerId: 'livre' });
    if (r.result?.text) textos.push(r.result.text);
    return textos.join(' ').trim();
  }

  // ---------------- Microfone ----------------
  async abrir() {
    clearTimeout(this._timerFechar);
    if (!this._abrindo) this._abrindo = this._abrir().catch((e) => { this.fechar(); throw e; });
    await this._abrindo;
    if (this._ctx.state !== 'running') {
      await Promise.race([this._ctx.resume(), new Promise((r) => setTimeout(r, 500))]);
      if (this._ctx.state !== 'running') throw new ErroRobo('precisa-toque', 'Toque na tela uma vez para eu poder ouvir.');
    }
  }

  async _abrir() {
    try {
      // Sem cancelamento de eco: ele não escuta enquanto fala, e no Android isso abaixaria o volume da voz
      this._stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } });
    } catch (e) {
      this.ultimoErro = 'microfone: ' + e.name;
      if (e.name === 'NotAllowedError' || e.name === 'SecurityError') {
        throw new ErroRobo('mic-bloqueado', 'O microfone está bloqueado. Libere em Info do app → Permissões → Microfone.');
      }
      throw new ErroRobo('mic', 'Não consegui ligar o microfone. Outro app pode estar usando.', e.name);
    }
    this._ctx = new AudioContext({ sampleRate: TAXA_SOM });
    await this._ctx.audioWorklet.addModule('js/captura-worklet.js');
    // Outro app tomou o microfone (uma ligação, por exemplo)? Fecha e deixa o vigia abrir de novo.
    this._stream.getTracks()[0].onended = () => { this.fechar(); this.aoPerder?.(); };
    this._no = new AudioWorkletNode(this._ctx, 'captura', { numberOfOutputs: 0 });
    this._no.port.onmessage = (e) => this._ouviu(e.data);
    this._ctx.createMediaStreamSource(this._stream).connect(this._no);
  }

  /** Desliga o microfone de verdade */
  fechar() {
    clearTimeout(this._timerFechar);
    this._stream?.getTracks().forEach((t) => t.stop());
    this._ctx?.close().catch(() => {});
    this._stream = this._ctx = this._no = this._abrindo = null;
    this._reiniciarSom();
  }

  /** Alguém quer escutar? Sem ninguém, o microfone desliga sozinho em poucos segundos. */
  atender(aoFrase, { aoSilencio = null, aoParcial = null } = {}) {
    this.aoFrase = aoFrase;
    this.aoSilencio = aoSilencio;
    this.aoParcial = aoParcial;
    this._vez = (this._vez || 0) + 1;
    this._reiniciarSom();
    clearTimeout(this._timerFechar);
    if (!aoFrase && this._stream) this._timerFechar = setTimeout(() => this.fechar(), 15000);
  }

  _ouviu(som) {
    if (!this.aoFrase) return;
    let soma = 0;
    for (const v of som) soma += v * v;
    const forca = Math.sqrt(soma / som.length);
    const alto = forca > Math.max(0.012, this._piso * 3);
    if (!this._falando) {
      this._antes.push(som);
      if (this._antes.length > 6) this._antes.shift();
      this._altos = alto ? this._altos + 1 : 0;
      if (!alto) this._piso = this._piso * 0.95 + forca * 0.05;   // aprende o barulho do lugar
      if (this._altos >= 2) {
        this._falando = true;
        this._quieto = 0;
        this._comecoDaFala = Math.max(0, this._antes.length - 2) * 0.1;
        for (const p of this._antes) this._mandar(p);
        this._antes = [];
      } else if (this.aoSilencio) this.aoSilencio(performance.now() - this._desde);
      return;
    }
    this._mandar(som);
    this._quieto = alto ? 0 : this._quieto + 1;
    if (this._quieto >= 9 || this._som.length >= 120) this.terminar();   // 0,9 s quieto, ou 12 s de fala
  }

  _mandar(som) {
    this._som.push(som);
    const vez = this._vez, textos = this._textos;
    this._pedaco(som, this._lista).then((r) => {
      if (r.event === 'result' && r.result.text) textos.push(r.result.text);
      if (vez === this._vez && this.aoParcial) this.aoParcial([...textos, r.result?.partial].filter(Boolean).join(' '));
    });
  }

  /** Acabou a frase: entrega o texto e o som */
  async terminar() {
    if (!this._falando) return false;
    const vez = this._vez, textos = this._textos, pedacos = this._som;
    const segundos = (pedacos.length - this._quieto) * 0.1 - this._comecoDaFala;
    this._reiniciarSom();
    const r = await this._pedir({ action: 'retrieveFinalResult', recognizerId: this._lista });
    if (r.result?.text) textos.push(r.result.text);
    if (vez !== this._vez || !this.aoFrase) return true;
    const som = new Float32Array(pedacos.length * 1600);
    pedacos.forEach((p, i) => som.set(p, i * 1600));
    this.aoFrase({ texto: textos.join(' ').replace(/\[unk\]/g, ' ').replace(/\s+/g, ' ').trim(), som, segundos });
    return true;
  }
}

/** Transforma o som em texto da melhor forma disponível agora */
class Transcritor {
  constructor(escuta, obterChave) {
    this.escuta = escuta;
    this.obterChave = obterChave;
    this.ultimoErro = '';
  }

  get temWhisper() { return navigator.onLine && !!this.obterChave(); }

  async whisper(som) {
    const form = new FormData();
    form.append('file', paraWav(som), 'fala.wav');
    form.append('model', 'whisper-large-v3-turbo');
    form.append('language', 'pt');
    form.append('temperature', '0');
    const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST', headers: { Authorization: 'Bearer ' + this.obterChave() }, body: form, signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error('Groq ' + r.status);
    const texto = ((await r.json()).text || '').trim();
    // Com barulho, o Whisper às vezes inventa frases de legenda
    return /legendas?\b|amara\.org|por assistir|inscreva-se|^[.\s…]*$/i.test(texto) ? '' : texto;
  }

  /** Devolve { texto, origem: 'whisper' | 'comando' | 'ditado' } */
  async entender({ texto, som }, nomes = []) {
    if (this.temWhisper) {
      try { return { texto: await this.whisper(som), origem: 'whisper' }; } catch (e) { this.ultimoErro = 'Whisper: ' + (e.message || e); }
    }
    const pedido = depoisDoNome(texto, nomes) ?? semAcento(texto);
    if (COMANDOS_DE_VOZ.some((c) => semAcento(c) === pedido)) return { texto, origem: 'comando' };
    return { texto: await this.escuta.ditar(som), origem: 'ditado' };
  }
}

/** O 🎤: ouve uma frase. Mesma forma de usar da classe Ouvido. */
class OuvidoLocal {
  constructor(escuta, transcritor) {
    this.e = escuta;
    this.t = transcritor;
    this.suportado = escuta.suportado;
    this.ativo = false;
  }

  async ouvir({ aoParcial } = {}) {
    this.ativo = true;
    try {
      await this.e.carregar();
      await this.e.abrir();
      const frase = await new Promise((ok) => {
        this._acabar = async () => { if (!(await this.e.terminar())) ok(null); };
        this.e.atender(ok, { aoSilencio: (ms) => { if (ms > 7000) ok(null); }, aoParcial: () => aoParcial?.('Estou ouvindo...') });
      });
      this.e.atender(null);
      if (!frase || frase.segundos < 0.2) return '';
      aoParcial?.('Entendendo...');
      const r = await this.t.entender(frase, this.e.nomes);
      return depoisDoNome(r.texto, this.e.nomes) || r.texto;
    } finally {
      this.e.atender(null);
      this.ativo = false;
      this._acabar = null;
    }
  }

  parar() { this._acabar?.(); }
}

/** Fica esperando o nome. Mesma forma de usar da classe Vigia. */
class VigiaLocal {
  constructor(escuta, transcritor) {
    this.e = escuta;
    this.t = transcritor;
    this.suportado = escuta.suportado;
    this.ativo = false;
    this.querer = false;
    this.palavras = ['robo'];
    this.aoChamar = null;
    this.aoErro = null;
    this._tentarDepoisDe = 0;
    escuta.aoPerder = () => { this.querer = this.ativo = false; };
  }

  async iniciar() {
    if (this.querer || performance.now() < this._tentarDepoisDe) return;
    this.querer = true;
    const vez = (this._vez = (this._vez || 0) + 1);
    const valeAinda = () => this.querer && vez === this._vez;
    try {
      await this.e.carregar();
      if (!valeAinda()) return;
      await this.e.abrir();
      if (!valeAinda()) { if (!this.e.aoFrase) this.e.atender(null); return; }
      this.e.definirNomes(this.palavras);
      this.e.atender((f) => this._frase(f));
      this.ativo = true;
    } catch (erro) {
      if (!valeAinda()) return;
      this.querer = false;
      this._tentarDepoisDe = performance.now() + 5000;
      this.aoErro?.(erro.codigo || 'motor');
    }
  }

  parar() {
    this.querer = false;
    this._vez = (this._vez || 0) + 1;
    if (this.ativo) this.e.atender(null);
    this.ativo = false;
  }

  async _frase(f) {
    const nomes = this.e.nomes;
    let resto = depoisDoNome(f.texto, nomes);
    if (resto === null) return;                      // não era com ele: o som é jogado fora aqui mesmo
    const soChamou = !resto && f.segundos < 1.3;
    if (!soChamou) {
      const vez = this._vez;
      const r = await this.t.entender(f, nomes);
      if (vez !== this._vez) return;
      const conferido = depoisDoNome(r.texto, nomes, ['robo', 'roubo', 'robos', 'rubo', 'robot', 'hobo', 'o robo']);
      // O Whisper entende melhor: se ele não ouviu o nome, foi alarme falso
      if (r.origem === 'whisper' && conferido === null) return;
      // Tira o nome, mas guarda os acentos e a pontuação do que veio depois
      const sobra = conferido ?? (r.origem === 'ditado' ? depoisDoNome(r.texto.replace(/^\S+/, 'robo'), ['robo']) : null);
      if (sobra !== null) {
        const total = semAcento(r.texto).split(' ').length, quantas = sobra ? sobra.split(' ').length : 0;
        resto = quantas ? r.texto.trim().split(/\s+/).slice(total - quantas).join(' ') : '';
      }
    }
    this.parar();
    this.aoChamar?.(resto || '');
  }
}
