/*
 * corpo.js — Liga o cérebro (este celular) ao corpo (o ESP32) pelo Bluetooth.
 *
 * Usa o "Web Bluetooth", que já vem no Chrome do Android: não precisa instalar nada.
 * O programa do ESP32 está na pasta corpo-esp32/ deste projeto.
 *
 * Mensagens (texto curto):
 *   celular → ESP32: "emocao:feliz"  "falando:1"  "gesto:sim"  "cabeca:90"  "ping"
 *                    "andar:50:-5" (0,5 km/h, 5 graus à esquerda)  "parar"
 *   ESP32 → celular: "ola"  "dist:350"  "perto"  "longe"  "botao"  "pong"
 *                    "sd:pronto"  "sd:ausente"  "sd:ok:<arquivo>"  "sd:erro:<motivo>"
 *                    "estado:<estado>:<modo>:<motivo>"  "bateria:26.4"
 *
 * Arquivos (backup da memória para o cartão SD) vão por outro "canal", em pedacinhos:
 *   "I<nome>"  = começo de um arquivo    "D<pedaço>" = um pedaço    "F<tamanho>" = fim
 */

// Os mesmos "endereços" que estão no robo-corpo.ino
const CORPO_UUID_SERVICO = '6e1a0001-7b3c-4d2a-9f10-526f626f0001';
const CORPO_UUID_COMANDO = '6e1a0002-7b3c-4d2a-9f10-526f626f0001';
const CORPO_UUID_ESTADO  = '6e1a0003-7b3c-4d2a-9f10-526f626f0001';
const CORPO_UUID_ARQUIVO = '6e1a0004-7b3c-4d2a-9f10-526f626f0001';
const TAMANHO_PEDACO = 180;   // bytes por pedaço: pequeno o bastante para qualquer celular

class Corpo {
  constructor() {
    this.suportado = !!(navigator.bluetooth);
    this.dispositivo = null;
    this.comando = null;      // onde o celular escreve
    this.conectado = false;
    this.aoReceber = null;    // função chamada com cada mensagem do ESP32
    this.aoMudar = null;      // função chamada quando conecta ou desconecta
    this._fila = Promise.resolve();
    this._ultimo = {};        // não repete a mesma ordem à toa
  }

  /** Abre a lista do Bluetooth. Tem que ser chamado dentro de um toque na tela. */
  async conectar() {
    if (!this.suportado) {
      throw new Error('Este navegador não tem Bluetooth. Use o Chrome no Android.');
    }
    this.dispositivo = await navigator.bluetooth.requestDevice({
      filters: [{ services: [CORPO_UUID_SERVICO] }],
    });
    this.dispositivo.addEventListener('gattserverdisconnected', () => this._caiu());
    await this._ligar();
  }

  async _ligar() {
    const servidor = await this.dispositivo.gatt.connect();
    const servico = await servidor.getPrimaryService(CORPO_UUID_SERVICO);
    this.comando = await servico.getCharacteristic(CORPO_UUID_COMANDO);
    const estado = await servico.getCharacteristic(CORPO_UUID_ESTADO);
    // O canal de arquivos só existe nas versões do corpo com cartão SD
    try { this.arquivo = await servico.getCharacteristic(CORPO_UUID_ARQUIVO); } catch (_) { this.arquivo = null; }
    await estado.startNotifications();
    estado.addEventListener('characteristicvaluechanged', (e) => {
      const texto = new TextDecoder().decode(e.target.value);
      if (this.aoReceber) this.aoReceber(texto);
    });
    this.conectado = true;
    this._ultimo = {};
    if (this.aoMudar) this.aoMudar(true);
  }

  /** Se a conexão cair (ESP32 desligou ou ficou longe), tenta voltar sozinho */
  async _caiu() {
    this.conectado = false;
    this.comando = null;
    if (this.aoMudar) this.aoMudar(false);
    if (this._desligadoDePropósito) return;
    for (let tentativa = 1; tentativa <= 5; tentativa++) {
      await new Promise((r) => setTimeout(r, 2000 * tentativa));
      try {
        await this._ligar();
        return;
      } catch (_) { /* tenta de novo */ }
    }
  }

  /**
   * Manda um arquivo de texto para o cartão SD do corpo, em pedacinhos.
   * Cada pedaço espera a confirmação do ESP32 antes do próximo (assim nada se perde).
   */
  enviarArquivo(nome, texto, aoProgresso) {
    if (!this.conectado || !this.arquivo) return Promise.reject(new Error('O corpo não está conectado ou não tem cartão.'));
    const bytes = new TextEncoder().encode(texto);
    const enviar = (prefixo, conteudo) => {
      const p = new TextEncoder().encode(prefixo);
      const pacote = new Uint8Array(p.length + conteudo.length);
      pacote.set(p);
      pacote.set(conteudo, p.length);
      return this.arquivo.writeValueWithResponse(pacote);
    };
    const tarefa = this._fila.then(async () => {
      await enviar('I', new TextEncoder().encode(nome));
      for (let i = 0; i < bytes.length; i += TAMANHO_PEDACO) {
        await enviar('D', bytes.subarray(i, i + TAMANHO_PEDACO));
        if (aoProgresso) aoProgresso(Math.min(1, (i + TAMANHO_PEDACO) / bytes.length));
      }
      await enviar('F', new TextEncoder().encode(String(bytes.length)));
    });
    this._fila = tarefa.catch(() => {});
    return tarefa;
  }

  desconectar() {
    this._desligadoDePropósito = true;
    if (this.dispositivo?.gatt?.connected) this.dispositivo.gatt.disconnect();
    this._desligadoDePropósito = false;
  }

  /**
   * Manda uma ordem para o ESP32, ex.: enviar('emocao', 'feliz').
   * As ordens vão uma de cada vez, em fila (o Bluetooth não gosta de atropelo).
   */
  enviar(nome, valor = '') {
    if (!this.conectado || !this.comando) return;
    const texto = valor === '' ? nome : `${nome}:${valor}`;
    if (nome !== 'gesto' && nome !== 'ping' && this._ultimo[nome] === texto) return;
    this._ultimo[nome] = texto;
    this._fila = this._fila
      .then(() => this.comando.writeValueWithoutResponse(new TextEncoder().encode(texto)))
      .catch((e) => console.warn('Corpo: não consegui enviar', texto, e));
  }

  /**
   * Anda para a frente, só no modo SOZINHO e depois que um adulto segurar o botão do peito por 2 segundos.
   * kmh: até 1 · graus: -12 (esquerda) a 12 (direita) · segundos: no máximo 10 por pedido.
   * A ordem é repetida o tempo todo: se o celular travar ou o Bluetooth cair, o corpo para sozinho.
   */
  andar(kmh, graus = 0, segundos = 1) {
    clearInterval(this._andando);
    const fim = performance.now() + Math.min(Math.max(Number(segundos) || 0, 0), 10) * 1000;
    const vel = Math.round(Math.min(Math.max(Number(kmh) || 0, 0), 1) * 100);
    const lado = Math.round(Math.min(Math.max(Number(graus) || 0, -12), 12));
    let ocupado = false;
    const mandar = async () => {
      if (!this.conectado || !this.comando || performance.now() >= fim) { this.parar(); return; }
      if (ocupado) return;              // não acumula ordens velhas
      ocupado = true;
      try { await this._urgente(`andar:${vel}:${lado}`); } catch (_) { /* a próxima vai */ }
      ocupado = false;
    };
    this._andando = setInterval(mandar, 100);
    mandar();
  }

  /** Para de andar. Não substitui o botão vermelho PARAR. */
  parar() {
    clearInterval(this._andando);
    this._andando = null;
    if (this.conectado && this.comando) this._urgente('parar').catch(() => {});
  }

  /** Vai direto, sem esperar a fila das outras ordens */
  _urgente(texto) {
    return this.comando.writeValueWithoutResponse(new TextEncoder().encode(texto));
  }
}
