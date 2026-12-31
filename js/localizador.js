/*
 * localizador.js — O canal secreto entre o robô e o seu celular.
 *
 * 🔒 Como funciona:
 *  - O robô sorteia um segredo de 256 bits. Ele só sai do robô no código QR que você lê.
 *  - Cada mensagem é trancada (AES-GCM) antes de sair do aparelho. O serviço que entrega os recados
 *    (ntfy.sh) só vê texto embaralhado num endereço sorteado. Ele vê os horários e o endereço de internet (IP).
 *  - Pedidos velhos ou repetidos são ignorados.
 *  - Por aqui dá só para pedir a posição e tocar um som. NÃO dá para dirigir o robô.
 */
const SERVICO_RECADOS = 'https://ntfy.sh';
const VALIDADE_PEDIDO_MS = 3 * 60 * 1000;

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deB64url = (t) => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

class CanalSecreto {
  /** lado = 'robo' ou 'dono' */
  constructor(segredo, lado, servico = SERVICO_RECADOS) {
    this.segredo = segredo;
    this.lado = lado;
    this.outro = lado === 'robo' ? 'dono' : 'robo';
    this.servico = servico;
    this.vistos = new Set();
  }

  static novoSegredo() { return b64url(crypto.getRandomValues(new Uint8Array(32))); }
  static valido(s) { return typeof s === 'string' && /^[A-Za-z0-9_-]{43}$/.test(s); }

  async preparar() {
    if (this.chave) return;
    const base = await crypto.subtle.importKey('raw', deB64url(this.segredo), 'HKDF', false, ['deriveKey', 'deriveBits']);
    const p = (info) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: new TextEncoder().encode('robo-localizador-v1 ' + info) });
    const topico = async (de) => 'r' + b64url(await crypto.subtle.deriveBits(p('topico ' + de), base, 192));
    this.meuTopico = await topico(this.lado);
    this.topicoDele = await topico(this.outro);
    this.chave = await crypto.subtle.deriveKey(p('chave'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  async trancar(dados) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const texto = new TextEncoder().encode(JSON.stringify({ ...dados, em: Date.now(), id: b64url(crypto.getRandomValues(new Uint8Array(9))) }));
    // additionalData diz quem mandou: um recado do robô não serve como pedido do dono
    const fechado = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(this.lado) }, this.chave, texto);
    const tudo = new Uint8Array(12 + fechado.byteLength);
    tudo.set(iv);
    tudo.set(new Uint8Array(fechado), 12);
    return b64url(tudo);
  }

  /** Devolve os dados, ou null se for falso, repetido ou do futuro */
  async abrir(texto) {
    try {
      const tudo = deB64url(texto);
      const aberto = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: tudo.slice(0, 12), additionalData: new TextEncoder().encode(this.outro) }, this.chave, tudo.slice(12));
      const d = JSON.parse(new TextDecoder().decode(aberto));
      if (!d.id || this.vistos.has(d.id) || !(d.em < Date.now() + VALIDADE_PEDIDO_MS)) return null;
      this.vistos.add(d.id);
      if (this.vistos.size > 500) this.vistos.delete(this.vistos.values().next().value);
      return d;
    } catch (_) { return null; }
  }

  async mandar(dados) {
    await this.preparar();
    const r = await fetch(`${this.servico}/${this.meuTopico}`, { method: 'POST', body: await this.trancar(dados), signal: AbortSignal.timeout(15000), referrerPolicy: 'no-referrer' });
    if (!r.ok) throw new Error(r.status === 429 ? 'Passei do limite de recados por hoje.' : 'O serviço de recados não respondeu (' + r.status + ').');
  }

  /** Busca os recados das últimas 12 horas (é o tempo que o serviço guarda) */
  async antigos() {
    await this.preparar();
    const r = await fetch(`${this.servico}/${this.topicoDele}/json?poll=1&since=12h`, { signal: AbortSignal.timeout(15000), referrerPolicy: 'no-referrer' });
    if (!r.ok) throw new Error('O serviço de recados não respondeu (' + r.status + ').');
    const lista = [];
    for (const linha of (await r.text()).split('\n')) {
      let m = null;
      try { m = JSON.parse(linha); } catch (_) { continue; }
      const d = m.event === 'message' && await this.abrir(m.message || '');
      if (d) lista.push(d);
    }
    return lista.sort((a, b) => a.em - b.em);
  }

  /** Fica escutando os recados novos. O navegador reconecta sozinho se a internet cair. */
  async escutar(aoReceber, aoMudar = () => {}) {
    await this.preparar();
    this.fechar();
    const fonte = this.fonte = new EventSource(`${this.servico}/${this.topicoDele}/sse`);
    fonte.onopen = () => aoMudar(true);
    fonte.onerror = () => aoMudar(false);
    fonte.onmessage = async (e) => {
      let m = null;
      try { m = JSON.parse(e.data); } catch (_) { return; }
      const d = await this.abrir(m.message || '');
      if (d && this.fonte === fonte) aoReceber(d);
    };
  }

  fechar() { this.fonte?.close(); this.fonte = null; }
}
