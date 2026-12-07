/*
 * corpo.js — Liga o cérebro (este celular) ao corpo (o ESP32) pelo Bluetooth.
 *
 * Usa o "Web Bluetooth", que já vem no Chrome do Android: não precisa instalar nada.
 * O programa do ESP32 está na pasta corpo-esp32/ deste projeto.
 *
 * Mensagens (texto curto):
 *   celular → ESP32: "emocao:feliz"  "falando:1"  "gesto:sim"  "cabeca:90"  "ping"
 *   ESP32 → celular: "ola"  "dist:350"  "perto"  "longe"  "botao"  "pong"
 */

// Os mesmos "endereços" que estão no robo-corpo.ino
const CORPO_UUID_SERVICO = '6e1a0001-7b3c-4d2a-9f10-526f626f0001';
const CORPO_UUID_COMANDO = '6e1a0002-7b3c-4d2a-9f10-526f626f0001';
const CORPO_UUID_ESTADO  = '6e1a0003-7b3c-4d2a-9f10-526f626f0001';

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
}
