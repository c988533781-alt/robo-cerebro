/*
 * memoria.js — A memória de longo prazo do robô.
 *
 * Cada pessoa da família tem a sua própria memória:
 *   - notas:    coisas importantes que o robô aprendeu ("gosta de dinossauros")
 *   - resumos:  um resumo curtinho de cada conversa
 *
 * 🔒 Privacidade:
 *   - Tudo fica guardado SÓ neste celular (localStorage). Nada vai para o GitHub.
 *   - Para a IA, vai só a memória de QUEM está falando, junto com a mensagem.
 *   - Um filtro impede que senhas, documentos e números longos sejam gravados.
 *   - Ver, apagar e cadastrar pessoas exige a senha da memória.
 *   - A cópia de segurança (backup) sai criptografada com essa senha.
 */

const MEMORIA_CHAVE_ARMAZENAMENTO = 'robo.memoria';
const MAX_NOTAS_POR_PESSOA = 60;     // quando passar disso, as mais antigas saem
const MAX_RESUMOS_POR_PESSOA = 20;
const RESUMOS_PARA_IA = 5;           // quantos resumos recentes vão junto na conversa

// ---------------------------------------------------------------------------
// Filtro de segurança: o que NUNCA pode ser gravado
// ---------------------------------------------------------------------------
const PALAVRAS_SENSIVEIS = /(senha|password|(?<!\p{L})pin(?!\p{L})|cpf|(?<!\p{L})rg(?!\p{L})|cart[aã]o de (cr[eé]dito|d[eé]bito)|cvv|conta banc[aá]ria|ag[eê]ncia|(?<!\p{L})pix(?!\p{L})|token|endere[cç]o|(?<!\p{L})cep(?!\p{L})|login|e-?mail)/iu;
// 5 ou mais dígitos seguidos (com ou sem espaço, ponto ou traço): telefone, CPF, cartão, conta...
const NUMERO_LONGO = /(?:\d[\s.\-]?){5,}/;

/** true se o texto parece ter algo que não deve ser guardado */
function pareceSensivel(texto) {
  return PALAVRAS_SENSIVEIS.test(texto) || NUMERO_LONGO.test(texto);
}

// ---------------------------------------------------------------------------
// Ajudantes de criptografia (Web Crypto, que já vem no navegador)
// ---------------------------------------------------------------------------
const paraBase64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const deBase64 = (texto) => Uint8Array.from(atob(texto), (c) => c.charCodeAt(0));

/** Transforma a senha numa chave forte (PBKDF2: demora de propósito, para dificultar adivinhar) */
async function chaveDaSenha(senha, sal, uso) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(senha), 'PBKDF2', false, ['deriveKey', 'deriveBits']);
  const params = { name: 'PBKDF2', salt: sal, iterations: 200000, hash: 'SHA-256' };
  if (uso === 'conferir') return crypto.subtle.deriveBits(params, base, 256);
  return crypto.subtle.deriveKey(params, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

class Memoria {
  constructor() {
    this.dados = this._carregar();
    this.pessoaAtual = null;   // id de quem está falando agora (null = visitante)
  }

  // ---------------- Guardar e carregar ----------------
  _carregar() {
    try {
      const d = JSON.parse(localStorage.getItem(MEMORIA_CHAVE_ARMAZENAMENTO) || 'null');
      if (d && Array.isArray(d.pessoas)) return { senha: d.senha || null, pessoas: d.pessoas };
    } catch (e) {
      console.warn('Não consegui ler a memória:', e);
    }
    return { senha: null, pessoas: [] };
  }

  _salvar() {
    try {
      localStorage.setItem(MEMORIA_CHAVE_ARMAZENAMENTO, JSON.stringify(this.dados));
      return true;
    } catch (e) {
      console.warn('Não consegui salvar a memória:', e);
      return false;
    }
  }

  // ---------------- Pessoas ----------------
  get pessoas() { return this.dados.pessoas; }

  pessoa(id) { return this.dados.pessoas.find((p) => p.id === id) || null; }

  get atual() { return this.pessoa(this.pessoaAtual); }

  adicionarPessoa(nome, emoji = '🙂') {
    const p = { id: 'p' + Date.now().toString(36), nome: nome.trim(), emoji: emoji.trim() || '🙂', notas: [], resumos: [] };
    this.dados.pessoas.push(p);
    this._salvar();
    return p;
  }

  editarPessoa(id, { nome, emoji }) {
    const p = this.pessoa(id);
    if (!p) return;
    if (nome && nome.trim()) p.nome = nome.trim();
    if (emoji && emoji.trim()) p.emoji = emoji.trim();
    this._salvar();
  }

  removerPessoa(id) {
    this.dados.pessoas = this.dados.pessoas.filter((p) => p.id !== id);
    if (this.pessoaAtual === id) this.pessoaAtual = null;
    this._salvar();
  }

  /** Diz quem está falando agora (null = visitante, sem memória) */
  escolher(id) {
    this.pessoaAtual = this.pessoa(id) ? id : null;
  }

  // ---------------- Lembrar ----------------
  /** Guarda uma nota sobre quem está falando. Devolve true se guardou. */
  lembrar(texto) {
    const p = this.atual;
    texto = (texto || '').replace(/\s+/g, ' ').trim();
    if (!p || !texto || texto.length > 200) return false;
    if (pareceSensivel(texto)) {
      console.warn('Memória: não guardei porque parece algo sensível.');
      return false;
    }
    const igual = (a) => a.toLowerCase() === texto.toLowerCase();
    if (p.notas.some((n) => igual(n.texto))) return false;
    p.notas.push({ texto, data: new Date().toISOString() });
    while (p.notas.length > MAX_NOTAS_POR_PESSOA) p.notas.shift();
    return this._salvar();
  }

  /** Guarda o resumo de uma conversa (de quem estava falando) */
  guardarResumo(texto, pessoaId = this.pessoaAtual) {
    const p = this.pessoa(pessoaId);
    texto = (texto || '').replace(/\s+/g, ' ').trim();
    if (!p || !texto || pareceSensivel(texto)) return false;
    p.resumos.push({ texto: texto.slice(0, 400), data: new Date().toISOString() });
    while (p.resumos.length > MAX_RESUMOS_POR_PESSOA) p.resumos.shift();
    return this._salvar();
  }

  apagarNota(pessoaId, indice) {
    const p = this.pessoa(pessoaId);
    if (p) { p.notas.splice(indice, 1); this._salvar(); }
  }

  apagarResumo(pessoaId, indice) {
    const p = this.pessoa(pessoaId);
    if (p) { p.resumos.splice(indice, 1); this._salvar(); }
  }

  esquecerTudo(pessoaId) {
    const p = this.pessoa(pessoaId);
    if (p) { p.notas = []; p.resumos = []; this._salvar(); }
  }

  /** O texto que vai junto para a IA: só a memória de quem está falando */
  paraIA() {
    const p = this.atual;
    if (!p) {
      return this.pessoas.length
        ? 'Agora você NÃO sabe quem está falando (é um visitante). Não use a marcação [lembrar: ...].'
        : '';
    }
    const linhas = [`Quem está falando com você agora: ${p.nome}.`];
    if (p.notas.length) {
      linhas.push(`O que você já sabe sobre ${p.nome}:`);
      for (const n of p.notas) linhas.push('- ' + n.texto);
    } else {
      linhas.push(`Você ainda não sabe nada sobre ${p.nome}. Vá conhecendo aos poucos.`);
    }
    const resumos = p.resumos.slice(-RESUMOS_PARA_IA);
    if (resumos.length) {
      linhas.push('Conversas anteriores (da mais antiga para a mais nova):');
      for (const r of resumos) {
        const dia = new Date(r.data).toLocaleDateString('pt-BR');
        linhas.push(`- ${dia}: ${r.texto}`);
      }
    }
    return linhas.join('\n');
  }

  // ---------------- Senha ----------------
  get temSenha() { return !!this.dados.senha; }

  async definirSenha(senha) {
    const sal = crypto.getRandomValues(new Uint8Array(16));
    const hash = await chaveDaSenha(senha, sal, 'conferir');
    this.dados.senha = { sal: paraBase64(sal), hash: paraBase64(hash) };
    return this._salvar();
  }

  async conferirSenha(senha) {
    if (!this.dados.senha) return false;
    const hash = await chaveDaSenha(senha, deBase64(this.dados.senha.sal), 'conferir');
    return paraBase64(hash) === this.dados.senha.hash;
  }

  // ---------------- Cópia de segurança (backup) criptografada ----------------
  /** Devolve o conteúdo do arquivo de backup, trancado com a senha */
  async exportar(senha) {
    const sal = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const chave = await chaveDaSenha(senha, sal, 'trancar');
    const conteudo = new TextEncoder().encode(JSON.stringify({ pessoas: this.dados.pessoas }));
    const trancado = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, chave, conteudo);
    return JSON.stringify({
      formato: 'robo-memoria-v1',
      criadoEm: new Date().toISOString(),
      sal: paraBase64(sal),
      iv: paraBase64(iv),
      dados: paraBase64(trancado),
    });
  }

  /** Abre um backup com a senha e substitui a memória atual. Devolve quantas pessoas vieram. */
  async importar(textoArquivo, senha) {
    let pacote;
    try { pacote = JSON.parse(textoArquivo); } catch (_) { pacote = null; }
    if (!pacote || pacote.formato !== 'robo-memoria-v1') throw new Error('Esse arquivo não é uma cópia da memória do robô.');
    let aberto;
    try {
      const chave = await chaveDaSenha(senha, deBase64(pacote.sal), 'trancar');
      aberto = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: deBase64(pacote.iv) }, chave, deBase64(pacote.dados));
    } catch (_) {
      throw new Error('Senha errada para esta cópia.');
    }
    const dados = JSON.parse(new TextDecoder().decode(aberto));
    if (!Array.isArray(dados.pessoas)) throw new Error('A cópia está estragada.');
    this.dados.pessoas = dados.pessoas;
    this.pessoaAtual = null;
    this._salvar();
    return dados.pessoas.length;
  }
}
