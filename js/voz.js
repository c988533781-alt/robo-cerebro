/*
 * voz.js — Os ouvidos e a boca do robô, usando o próprio Chrome (grátis).
 *
 *  Ouvido: transforma a sua fala em texto (reconhecimento de voz do Chrome).
 *          Precisa de internet e da permissão do microfone.
 *  Voz:    lê a resposta em voz alta (síntese de voz do celular).
 */

class Ouvido {
  constructor() {
    this.SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    this.suportado = !!this.SR;
    this.ativo = false;
    this.rec = null;
    this.ultimoErro = '';
  }

  /**
   * Ouve uma frase. Devolve o texto falado ('' se não ouviu nada).
   * aoParcial(texto) é chamado enquanto você ainda está falando.
   */
  ouvir({ aoParcial } = {}) {
    return new Promise((resolve, reject) => {
      if (!this.suportado) {
        reject(new ErroRobo('sem-voz', 'Este navegador não consegue ouvir. Use o Chrome.'));
        return;
      }
      const rec = new this.SR();
      rec.lang = 'pt-BR';
      rec.interimResults = true;   // mostra o texto enquanto você fala
      rec.continuous = false;      // para sozinho quando você para de falar
      rec.maxAlternatives = 1;

      let final = '';
      let parcial = '';
      let erro = null;

      rec.onresult = (e) => {
        parcial = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const trecho = e.results[i][0].transcript;
          if (e.results[i].isFinal) final += trecho;
          else parcial += trecho;
        }
        if (aoParcial) aoParcial((final + parcial).trim());
      };
      rec.onerror = (e) => { erro = e.error; this.ultimoErro = e.error; };
      rec.onend = () => {
        this.ativo = false;
        this.rec = null;
        const texto = (final || parcial).trim();
        if (texto) return resolve(texto);
        if (erro === 'not-allowed' || erro === 'service-not-allowed') {
          return reject(new ErroRobo('mic-bloqueado', 'O microfone está bloqueado. Libere nas permissões do site (cadeado ao lado do endereço).'));
        }
        if (erro === 'network') {
          return reject(new ErroRobo('sem-internet', 'Para ouvir, eu preciso de internet.'));
        }
        resolve('');   // não ouviu nada (silêncio ou cancelado)
      };

      this.rec = rec;
      this.ativo = true;
      try {
        rec.start();
      } catch (e) {
        this.ativo = false;
        this.rec = null;
        reject(new ErroRobo('mic', 'Não consegui ligar o microfone.'));
      }
    });
  }

  /** Para de ouvir e usa o que já ouviu */
  parar() {
    if (this.rec) this.rec.stop();
  }
}

/**
 * Vigia: fica escutando em segundo plano até ouvir o NOME do robô
 * ("Robô", "Ei Robô, que horas são?"). Aí avisa o programa principal.
 * Usa o mesmo reconhecimento de voz do Chrome (precisa de internet).
 * Só um reconhecimento pode ficar ligado por vez, então o programa principal
 * desliga o vigia enquanto o robô ouve, pensa ou fala.
 */
class Vigia {
  constructor() {
    this.SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    this.suportado = !!this.SR;
    this.ativo = false;        // está escutando agora
    this.querer = false;       // deve continuar tentando (reinicia sozinho)
    this.rec = null;
    this.palavras = ['robo'];  // nomes que chamam o robô (sem acento, minúsculas)
    this.aoChamar = null;      // aoChamar(restoDaFrase)
    this.aoErro = null;        // aoErro('mic-bloqueado' | ...)
    this.falhas = 0;
    this.timer = null;
    this.ultimoErro = '';
  }

  static limpar(t) {
    return t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  /** Procura o nome no texto. Devolve o que foi dito depois dele, ou null se não achou. */
  procurar(texto) {
    const t = Vigia.limpar(texto);
    for (const p of this.palavras) {
      const m = new RegExp('(?<![a-z])' + p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![a-z])').exec(t);
      if (m) return t.slice(m.index + m[0].length).replace(/^[\s,.!?:;-]+/, '').trim();
    }
    return null;
  }

  iniciar() {
    if (!this.suportado) return;
    this.querer = true;
    if (this.ativo || this.timer) return;
    this._abrir();
  }

  parar() {
    this.querer = false;
    clearTimeout(this.timer);
    this.timer = null;
    if (this.rec) {
      const r = this.rec;
      this.rec = null;
      r.onend = r.onerror = r.onresult = null;
      try { r.abort(); } catch (_) {}
    }
    this.ativo = false;
  }

  _abrir() {
    this.timer = null;
    if (!this.querer || this.ativo) return;
    const rec = new this.SR();
    rec.lang = 'pt-BR';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    let chamou = false;

    rec.onresult = (e) => {
      if (chamou) return;
      let texto = '';
      for (let i = e.resultIndex; i < e.results.length; i++) texto += e.results[i][0].transcript + ' ';
      const resto = this.procurar(texto);
      if (resto === null) return;
      this.falhas = 0;
      // Se ainda não terminou a frase, espera o resultado final para pegar o pedido inteiro
      const final = e.results[e.results.length - 1].isFinal;
      if (!resto && !final) return;
      chamou = true;
      this.parar();
      if (this.aoChamar) this.aoChamar(resto);
    };
    rec.onerror = (e) => {
      this.ultimoErro = e.error;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        this.parar();
        if (this.aoErro) this.aoErro('mic-bloqueado');
      } else if (e.error !== 'no-speech' && e.error !== 'aborted') {
        this.falhas++;
        if (this.falhas >= 4) { this.parar(); if (this.aoErro) this.aoErro('instavel'); }
      }
    };
    rec.onend = () => {
      this.ativo = false;
      this.rec = null;
      if (!this.querer || chamou) return;
      // Reinicia sozinho (o Chrome encerra de tempos em tempos); espera mais se estiver dando erro
      this.timer = setTimeout(() => this._abrir(), Math.min(300 + this.falhas * 1500, 10000));
    };
    this.rec = rec;
    try {
      rec.start();
      this.ativo = true;
    } catch (_) {
      this.rec = null;
      this.falhas++;
      this.timer = setTimeout(() => this._abrir(), 2000);
    }
  }
}

/**
 * Gravador: escuta pelo microfone do aparelho (getUserMedia), percebe quando
 * você fala e transforma a fala em texto com o Whisper do Groq (grátis).
 *
 * Por quê? O reconhecimento de voz do Chrome funciona na página, mas costuma
 * falhar dentro do app instalado (PWA). Já o microfone "cru" funciona nos dois.
 * Precisa da chave do Groq e de internet.
 */
class Gravador {
  constructor(obterChave) {
    this.obterChave = obterChave;
    this.suportado = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder && (window.AudioContext || window.webkitAudioContext));
    this.stream = null;
    this.ctx = null;
    this.analisador = null;
    this.atual = null;       // a captura em andamento
    this.ultimoErro = '';
  }

  async _abrirMic() {
    if (this.stream && this.stream.getTracks().some((t) => t.readyState === 'live')) return;
    this.fechar();
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (e) {
      this.ultimoErro = `${e.name || 'erro'}: ${e.message || ''}`;
      if (e.name === 'NotAllowedError' || e.name === 'SecurityError') {
        throw new ErroRobo('mic-bloqueado', 'O microfone está bloqueado. Libere nas permissões do app (Info do app → Permissões → Microfone).');
      }
      throw new ErroRobo('mic', 'Não consegui ligar o microfone.', this.ultimoErro);
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();
    try { await this.ctx.resume(); } catch (_) {}
    const fonte = this.ctx.createMediaStreamSource(this.stream);
    this.analisador = this.ctx.createAnalyser();
    this.analisador.fftSize = 1024;
    fonte.connect(this.analisador);
  }

  /** Desliga o microfone */
  fechar() {
    if (this.atual) this.atual.cancelado = true;
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    if (this.ctx) { try { this.ctx.close(); } catch (_) {} }
    this.stream = this.ctx = this.analisador = null;
  }

  /** Cancela a captura em andamento (joga fora o que gravou) */
  cancelar() {
    if (this.atual) this.atual.cancelado = true;
  }

  /** "Terminei de falar": encerra a captura em andamento e usa o que já gravou */
  terminar() {
    if (this.atual) this.atual.terminar = true;
  }

  /**
   * Espera você falar e grava até você ficar em silêncio.
   * Devolve um Blob de áudio, ou null se ninguém falou.
   */
  async capturar({ esperaMs = 8000, maxMs = 12000, silencioMs = 1100 } = {}) {
    await this._abrirMic();
    if (this.ctx.state !== 'running') {
      try { await this.ctx.resume(); } catch (_) {}
      if (this.ctx.state !== 'running') throw new ErroRobo('precisa-toque', 'Toque na tela uma vez para eu poder ouvir.');
    }
    const stream = this.stream;
    const analisador = this.analisador;
    const buf = new Float32Array(analisador.fftSize);
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t)) || '';
    const eu = { cancelado: false, terminar: false };
    this.atual = eu;

    let rec = null;
    let pedacos = [];
    let inicioRec = 0;
    const iniciarRec = () => {
      const meusPedacos = [];
      pedacos = meusPedacos;
      rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      rec.ondataavailable = (e) => { if (e.data && e.data.size) meusPedacos.push(e.data); };
      rec.start(250);
      inicioRec = performance.now();
    };
    iniciarRec();

    const t0 = performance.now();
    let falando = false, inicioFala = 0, ultimaVoz = 0, seguidos = 0, piso = 0.008;

    return new Promise((resolve) => {
      let tm;
      const fim = (usar) => {
        clearInterval(tm);
        if (this.atual === eu) this.atual = null;
        const r = rec;
        const duracao = ultimaVoz - inicioFala;
        const finalizar = () => {
          const ok = usar && pedacos.length && duracao > 350;
          resolve(ok ? new Blob(pedacos, { type: (r && r.mimeType) || mime || 'audio/webm' }) : null);
        };
        if (r && r.state !== 'inactive') { r.onstop = finalizar; try { r.stop(); } catch (_) { finalizar(); } }
        else finalizar();
      };
      tm = setInterval(() => {
        if (eu.cancelado) return fim(false);
        analisador.getFloatTimeDomainData(buf);
        let soma = 0;
        for (let i = 0; i < buf.length; i++) soma += buf[i] * buf[i];
        const rms = Math.sqrt(soma / buf.length);
        const agora = performance.now();
        const limite = Math.max(0.02, piso * 3.5);
        if (rms > limite) {
          seguidos++;
          ultimaVoz = agora;
          if (!falando && seguidos >= 2) { falando = true; inicioFala = agora - 100; }
        } else {
          seguidos = 0;
          if (!falando) piso = piso * 0.97 + rms * 0.03;   // aprende o barulho do ambiente
        }
        if (eu.terminar) return fim(falando);
        if (!falando) {
          // Sem fala ainda: recomeça a gravar de vez em quando para não guardar silêncio à toa
          if (seguidos === 0 && agora - inicioRec > 1500) {
            const velho = rec;
            velho.ondataavailable = null;
            try { velho.stop(); } catch (_) {}
            iniciarRec();
          }
          if (agora - t0 > esperaMs) fim(false);
        } else if (agora - ultimaVoz > silencioMs || agora - inicioFala > maxMs) {
          fim(true);
        }
      }, 50);
    });
  }

  /** Manda o áudio para o Whisper (Groq) e devolve o texto */
  async transcrever(blob) {
    const chave = this.obterChave();
    if (!chave) {
      throw new ErroRobo('sem-chave', 'Para eu te ouvir aqui no app, preciso da chave do Groq (grátis). Coloque na engrenagem ⚙.');
    }
    const ext = /mp4/.test(blob.type) ? 'm4a' : 'webm';
    const form = new FormData();
    form.append('file', blob, `fala.${ext}`);
    form.append('model', 'whisper-large-v3-turbo');
    form.append('language', 'pt');
    form.append('response_format', 'json');
    form.append('temperature', '0');
    let r;
    try {
      r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + chave },
        body: form,
      });
    } catch (e) {
      this.ultimoErro = 'rede: ' + (e.message || e);
      throw new ErroRobo('sem-internet', 'Para ouvir, eu preciso de internet.');
    }
    if (!r.ok) {
      const corpo = await r.text().catch(() => '');
      this.ultimoErro = `Groq ${r.status}: ${corpo.slice(0, 120)}`;
      if (r.status === 401) throw new ErroRobo('chave-invalida', 'A chave do Groq não foi aceita. Confira na engrenagem ⚙.', corpo.slice(0, 200));
      if (r.status === 429) throw new ErroRobo('limite', 'Passei do limite grátis de escuta do Groq por agora. Espere um pouco.', corpo.slice(0, 200));
      throw new ErroRobo('whisper', 'Não consegui entender o áudio agora.', this.ultimoErro);
    }
    const dados = await r.json();
    const texto = (dados.text || '').trim();
    // O Whisper "inventa" frases quando só tem barulho
    if (/legendas?\b|amara\.org|obrigad[oa] por assistir|inscreva-se|^[.\s…]*$/i.test(texto)) return '';
    return texto;
  }
}

/** Faz o mesmo que o Ouvido, mas usando o Gravador (Whisper) */
class OuvidoGravado {
  constructor(gravador) {
    this.g = gravador;
    this.suportado = gravador.suportado;
    this.ativo = false;
  }

  async ouvir({ aoParcial } = {}) {
    this.ativo = true;
    try {
      const blob = await this.g.capturar({ esperaMs: 7000, maxMs: 15000, silencioMs: 1300 });
      if (!blob) return '';
      if (aoParcial) aoParcial('…');
      return await this.g.transcrever(blob);
    } finally {
      this.ativo = false;
      this.g.fechar();
    }
  }

  parar() { this.g.terminar(); }
}

/** Faz o mesmo que o Vigia ("Robô, ..."), mas usando o Gravador (Whisper) */
class VigiaGravado {
  constructor(gravador) {
    this.g = gravador;
    this.suportado = gravador.suportado;
    this.ativo = false;
    this.querer = false;
    this.palavras = ['robo'];
    this.aoChamar = null;
    this.aoErro = null;
    this.falhas = 0;
    this.timer = null;
    this.ultimoErro = '';
  }

  procurar(texto) { return Vigia.prototype.procurar.call(this, texto); }

  iniciar() {
    if (!this.suportado) return;
    this.querer = true;
    if (this.ativo || this.timer) return;
    this._ciclo();
  }

  parar() {
    this.querer = false;
    clearTimeout(this.timer);
    this.timer = null;
    this.g.cancelar();
    this.g.fechar();
    this.ativo = false;
  }

  async _ciclo() {
    this.timer = null;
    if (!this.querer || this.ativo) return;
    this.ativo = true;
    let blob = null;
    try {
      blob = await this.g.capturar({ esperaMs: 6000, maxMs: 9000, silencioMs: 900 });
      this.falhas = 0;
    } catch (e) {
      this.ativo = false;
      this.ultimoErro = e.codigo + ': ' + (e.detalhe || e.message);
      if (['mic-bloqueado', 'precisa-toque'].includes(e.codigo)) {
        this.parar();
        if (this.aoErro) this.aoErro(e.codigo);
        return;
      }
      this.falhas++;
    }
    this.ativo = false;
    if (!this.querer) return;
    if (blob) this._tratar(blob);   // transcreve em segundo plano, sem parar de escutar
    this.timer = setTimeout(() => this._ciclo(), Math.min(50 + this.falhas * 2000, 15000));
  }

  async _tratar(blob) {
    try {
      const texto = await this.g.transcrever(blob);
      if (!this.querer || !texto) return;
      const resto = this.procurar(texto);
      if (resto === null) return;
      this.parar();
      if (this.aoChamar) this.aoChamar(resto);
    } catch (e) {
      this.ultimoErro = e.codigo + ': ' + (e.detalhe || e.message);
      if (['sem-chave', 'chave-invalida'].includes(e.codigo)) {
        this.parar();
        if (this.aoErro) this.aoErro(e.codigo);
      } else {
        this.falhas++;
      }
    }
  }
}

class Voz {
  constructor() {
    this.suportado = 'speechSynthesis' in window;
    this.voz = null;
    this.falando = false;
    this.nomePreferido = '';   // voz escolhida na engrenagem
    this.velocidade = 1.05;
    this.tom = 1.3;
    this.aoMudarVozes = null;  // avisa o painel quando o celular termina de carregar as vozes
    this.ultimoErro = '';       // para o diagnóstico
    this.liberada = false;      // o Chrome do celular só deixa falar depois de um toque
    if (this.suportado) {
      this._escolherVoz();
      // No Android as vozes chegam um pouco depois
      speechSynthesis.addEventListener?.('voiceschanged', () => {
        this._escolherVoz();
        if (this.aoMudarVozes) this.aoMudarVozes();
      });
    }
  }

  /** Vozes que dá para escolher: as em português (ou todas, se não tiver nenhuma) */
  listar() {
    if (!this.suportado) return [];
    const vozes = speechSynthesis.getVoices();
    const pt = vozes.filter((v) => /^pt/i.test(v.lang));
    const lista = pt.length ? pt : vozes;
    // Português do Brasil primeiro
    return lista.slice().sort((a, b) => (/BR/i.test(b.lang) - /BR/i.test(a.lang)) || a.name.localeCompare(b.name));
  }

  /** Aplica o que foi escolhido na engrenagem */
  configurar({ nome = '', velocidade = 1.05, tom = 1.3 } = {}) {
    this.nomePreferido = nome;
    this.velocidade = velocidade;
    this.tom = tom;
    this._escolherVoz();
  }

  _escolherVoz() {
    const vozes = speechSynthesis.getVoices();
    this.voz =
      (this.nomePreferido && vozes.find((v) => v.name === this.nomePreferido)) ||
      vozes.find((v) => /pt[-_]BR/i.test(v.lang)) ||
      vozes.find((v) => /^pt/i.test(v.lang)) ||
      null;
  }

  /**
   * "Destrava" a voz. Tem que ser chamado DENTRO de um toque na tela,
   * senão o Chrome do Android fica mudo.
   */
  liberar() {
    if (!this.suportado || this.liberada) return;
    try {
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0;
      speechSynthesis.speak(u);
      this.liberada = true;
    } catch (_) { /* tenta de novo no próximo toque */ }
  }

  /** Quantas vozes o aparelho tem, e qual vai ser usada (para o diagnóstico) */
  info() {
    if (!this.suportado) return 'não suportada neste navegador';
    const vozes = speechSynthesis.getVoices();
    this._escolherVoz();
    const pt = vozes.filter((v) => /^pt/i.test(v.lang)).length;
    return `${vozes.length} vozes no aparelho, ${pt} em português` +
      (this.voz ? ` (usando: ${this.voz.name})` : ' (usando a voz padrão)');
  }

  /** Fala o texto. Devolve uma promessa que termina quando acabar de falar. */
  falar(texto, { aoComecar, aoTerminar } = {}) {
    return new Promise((resolve) => {
      if (!this.suportado || !texto) { resolve(); return; }
      // Se estava falando algo, para. (Chamar cancel() à toa trava a voz em alguns Androids.)
      if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel();
      // No Android a voz às vezes fica "pausada" sozinha
      if (speechSynthesis.paused) speechSynthesis.resume();

      const u = new SpeechSynthesisUtterance(texto);
      u.lang = 'pt-BR';
      if (this.voz) u.voice = this.voz;
      u.rate = this.velocidade;   // velocidade
      u.pitch = this.tom;         // tom: mais alto = voz mais fininha, jeitinho de robozinho

      let acabou = false;
      const fim = () => {
        if (acabou) return;
        acabou = true;
        this.falando = false;
        clearTimeout(seguranca);
        if (aoTerminar) aoTerminar();
        resolve();
      };
      u.onstart = () => { this.falando = true; this.ultimoErro = ''; if (aoComecar) aoComecar(); };
      u.onend = fim;
      u.onerror = (e) => {
        this.ultimoErro = e.error || 'erro desconhecido';
        console.warn('Erro na voz:', this.ultimoErro);
        fim();
      };
      // Às vezes o celular não avisa que terminou; isto garante que não trava
      const seguranca = setTimeout(fim, 4000 + texto.length * 120);

      // Pequena espera depois do cancel(), senão o Android às vezes engole a fala
      setTimeout(() => speechSynthesis.speak(u), 80);
    });
  }

  /** Para de falar na hora */
  calar() {
    if (this.suportado) speechSynthesis.cancel();
  }
}
