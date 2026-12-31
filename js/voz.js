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
      rec.onerror = (e) => { erro = e.error; };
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
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        this.parar();
        if (this.aoErro) this.aoErro('mic-bloqueado');
      } else if (e.error !== 'no-speech' && e.error !== 'aborted') {
        this.falhas++;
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
    const todas = speechSynthesis.getVoices();
    // Sem internet, só servem as vozes que moram no celular
    const vozes = !navigator.onLine && todas.some((v) => v.localService && /^pt/i.test(v.lang)) ? todas.filter((v) => v.localService) : todas;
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
    const semNet = vozes.some((v) => /^pt/i.test(v.lang) && v.localService);
    return `${vozes.length} vozes no aparelho, ${pt} em português, ${semNet ? 'fala sem internet ✔' : 'nenhuma funciona sem internet'}` +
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
      this._escolherVoz();        // a internet pode ter caído ou voltado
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
