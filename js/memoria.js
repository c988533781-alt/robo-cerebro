/*
 * memoria.js — A memória de longo prazo do robô.
 *
 * Cada pessoa da família tem a sua própria memória:
 *   - notas:      coisas importantes que o robô aprendeu ("gosta de dinossauros")
 *   - resumos:    um resumo curtinho de cada conversa
 *   - lembretes:  coisas para avisar numa data ("amanhã: levar o documento")
 *
 * 🔒 Privacidade:
 *   - Tudo fica guardado SÓ neste celular (localStorage). Nada vai para o GitHub.
 *   - Para a IA, vai só a memória de QUEM está falando, junto com a mensagem.
 *   - Um filtro impede que senhas, documentos e números longos sejam gravados.
 *   - Ver, apagar e cadastrar pessoas exige a senha da memória.
 *   - A cópia de segurança (backup) sai criptografada com essa senha.
 *   - O backup automático no cartão SD do corpo também sai trancado com a mesma senha:
 *     guardamos no celular só a "chave" já calculada, para não precisar digitar a senha todo dia.
 *     Para abrir a cópia em outro aparelho, basta a senha.
 */

const MEMORIA_CHAVE_ARMAZENAMENTO = 'robo.memoria';
const MAX_NOTAS_POR_PESSOA = 60;     // quando passar disso, as mais antigas saem
const MAX_RESUMOS_POR_PESSOA = 300;  // texto ocupa quase nada: dá para guardar meses de conversa
const RESUMOS_PARA_IA = 5;           // quantos resumos recentes vão junto na conversa
const RESUMOS_ACHADOS_NA_BUSCA = 5;  // mais quantos resumos antigos, achados pela busca
const MAX_LEMBRETES_POR_PESSOA = 50;

// Palavras muito comuns, que não ajudam a buscar
const PALAVRAS_VAZIAS = new Set(('que para com uma uns umas por pra pro dos das nos nas num numa ele ela eles elas voce ' +
  'voces isso isto aquilo esse essa este esta como mais mas sobre quando onde qual quais quem tem tinha foi ser estava ' +
  'lembra lembrar lembro sabe falei falou disse conversa conversamos aquele aquela meu minha seu sua dia vez').split(' '));

/** Tira acentos, deixa minúsculo e separa as palavras importantes */
function palavrasDe(texto) {
  return (texto || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/).filter((p) => p.length >= 3 && !PALAVRAS_VAZIAS.has(p));
}

/** Quantas palavras da pergunta aparecem no texto (comparando o começo: "dinossauro" acha "dinossauros") */
function pontosDaBusca(palavrasPergunta, texto) {
  const doTexto = palavrasDe(texto).map((p) => p.slice(0, 5));
  return palavrasPergunta.filter((p) => doTexto.includes(p.slice(0, 5))).length;
}

/** "2026-12-08 08:00" ou "2026-12-08" → Date */
function dataDoLembrete(quando) {
  const [dia, hora = '00:00'] = quando.split(' ');
  return new Date(`${dia}T${hora}:00`);
}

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
function paraBase64(bytes) {
  const b = new Uint8Array(bytes);
  let texto = '';
  // Em pedaços, porque arquivos grandes estouram o limite do fromCharCode
  for (let i = 0; i < b.length; i += 8192) texto += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(texto);
}
const deBase64 = (texto) => Uint8Array.from(atob(texto), (c) => c.charCodeAt(0));

/** Transforma a senha numa chave forte (PBKDF2: demora de propósito, para dificultar adivinhar) */
async function chaveDaSenha(senha, sal, uso) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(senha), 'PBKDF2', false, ['deriveKey', 'deriveBits']);
  const params = { name: 'PBKDF2', salt: sal, iterations: 200000, hash: 'SHA-256' };
  if (uso === 'conferir') return crypto.subtle.deriveBits(params, base, 256);
  // 'guardar' = a chave pode ser copiada (para o backup automático)
  return crypto.subtle.deriveKey(params, base, { name: 'AES-GCM', length: 256 }, uso === 'guardar', ['encrypt', 'decrypt']);
}

/** Tranca um texto com uma chave AES. Devolve o pacote no formato do backup. */
async function trancar(texto, chave, sal) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const trancado = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, chave, new TextEncoder().encode(texto));
  return JSON.stringify({
    formato: 'robo-memoria-v1',
    criadoEm: new Date().toISOString(),
    sal: paraBase64(sal),
    iv: paraBase64(iv),
    dados: paraBase64(trancado),
  });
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
      if (d && Array.isArray(d.pessoas)) return { senha: d.senha || null, chaveBackup: d.chaveBackup || null, pessoas: d.pessoas };
    } catch (e) {
      console.warn('Não consegui ler a memória:', e);
    }
    return { senha: null, chaveBackup: null, pessoas: [] };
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
    const p = { id: 'p' + Date.now().toString(36), nome: nome.trim(), emoji: emoji.trim() || '🙂', notas: [], resumos: [], lembretes: [] };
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
    if (p) { p.notas = []; p.resumos = []; p.lembretes = []; this._salvar(); }
  }

  // ---------------- Lembretes ----------------
  /** quando = "AAAA-MM-DD" ou "AAAA-MM-DD HH:MM". Devolve true se guardou. */
  adicionarLembrete(quando, texto, pessoaId = this.pessoaAtual) {
    const p = this.pessoa(pessoaId);
    quando = (quando || '').trim().replace('T', ' ');
    texto = (texto || '').replace(/\s+/g, ' ').trim();
    if (!p || !texto || texto.length > 200) return false;
    if (!/^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/.test(quando) || isNaN(dataDoLembrete(quando))) return false;
    if (pareceSensivel(texto)) return false;
    p.lembretes = p.lembretes || [];
    if (p.lembretes.some((l) => !l.feito && l.quando === quando && l.texto.toLowerCase() === texto.toLowerCase())) return false;
    p.lembretes.push({ quando, texto, feito: false });
    p.lembretes.sort((a, b) => dataDoLembrete(a.quando) - dataDoLembrete(b.quando));
    while (p.lembretes.length > MAX_LEMBRETES_POR_PESSOA) {
      const i = p.lembretes.findIndex((l) => l.feito);
      p.lembretes.splice(i >= 0 ? i : 0, 1);
    }
    return this._salvar();
  }

  /** Lembretes de quem está falando que já chegaram na hora e ainda não foram avisados */
  lembretesVencidos() {
    const p = this.atual;
    if (!p || !p.lembretes) return [];
    const agora = new Date();
    return p.lembretes.filter((l) => !l.feito && dataDoLembrete(l.quando) <= agora);
  }

  marcarAvisados(lista) {
    for (const l of lista) l.feito = true;
    this._salvar();
  }

  apagarLembrete(pessoaId, indice) {
    const p = this.pessoa(pessoaId);
    if (p && p.lembretes) { p.lembretes.splice(indice, 1); this._salvar(); }
  }

  /**
   * O texto que vai junto para a IA: só a memória de quem está falando.
   * pergunta = o que a pessoa acabou de dizer (para buscar conversas antigas parecidas)
   */
  paraIA(pergunta = '') {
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
    // Resumos: os mais recentes + os antigos que combinam com a pergunta (busca na memória)
    const recentes = p.resumos.slice(-RESUMOS_PARA_IA);
    const palavras = palavrasDe(pergunta);
    const achados = palavras.length
      ? p.resumos.slice(0, -RESUMOS_PARA_IA)
          .map((r) => ({ r, pontos: pontosDaBusca(palavras, r.texto) }))
          .filter((x) => x.pontos > 0)
          .sort((a, b) => b.pontos - a.pontos)
          .slice(0, RESUMOS_ACHADOS_NA_BUSCA)
          .map((x) => x.r)
      : [];
    const resumos = [...achados, ...recentes].sort((a, b) => new Date(a.data) - new Date(b.data));
    if (resumos.length) {
      linhas.push('Conversas anteriores (da mais antiga para a mais nova):');
      for (const r of resumos) {
        const dia = new Date(r.data).toLocaleDateString('pt-BR');
        linhas.push(`- ${dia}: ${r.texto}`);
      }
    }
    if (p.resumos.length > resumos.length) {
      linhas.push(`(Você guarda ${p.resumos.length} conversas no total; aqui estão só as recentes e as que combinam com o assunto.)`);
    }
    const pendentes = (p.lembretes || []).filter((l) => !l.feito);
    if (pendentes.length) {
      linhas.push('Lembretes marcados (ainda vão ser avisados):');
      for (const l of pendentes) linhas.push(`- ${l.quando}: ${l.texto}`);
    }
    const avisados = (p.lembretes || []).filter((l) => l.feito).slice(-5);
    if (avisados.length) {
      linhas.push('Lembretes já avisados (os últimos):');
      for (const l of avisados) linhas.push(`- ${l.quando}: ${l.texto}`);
    }
    return linhas.join('\n');
  }

  // ---------------- Senha ----------------
  get temSenha() { return !!this.dados.senha; }

  async definirSenha(senha) {
    const sal = crypto.getRandomValues(new Uint8Array(16));
    const hash = await chaveDaSenha(senha, sal, 'conferir');
    this.dados.senha = { sal: paraBase64(sal), hash: paraBase64(hash) };
    await this._prepararChaveBackup(senha);
    return this._salvar();
  }

  async conferirSenha(senha) {
    if (!this.dados.senha) return false;
    const hash = await chaveDaSenha(senha, deBase64(this.dados.senha.sal), 'conferir');
    const certa = paraBase64(hash) === this.dados.senha.hash;
    if (certa && !this.dados.chaveBackup) { await this._prepararChaveBackup(senha); this._salvar(); }
    return certa;
  }

  /** Calcula a chave do backup automático a partir da senha (uma vez só) */
  async _prepararChaveBackup(senha) {
    const sal = crypto.getRandomValues(new Uint8Array(16));
    const chave = await chaveDaSenha(senha, sal, 'guardar');
    const bruta = await crypto.subtle.exportKey('raw', chave);
    this.dados.chaveBackup = { sal: paraBase64(sal), chave: paraBase64(bruta) };
  }

  /** true se já dá para fazer backup sem digitar a senha */
  get podeBackupAutomatico() { return !!this.dados.chaveBackup; }

  /** O backup trancado, sem pedir a senha (usa a chave guardada). Abre com a senha normal. */
  async exportarAutomatico() {
    if (!this.dados.chaveBackup) throw new Error('Abra o painel da memória com a senha uma vez.');
    const chave = await crypto.subtle.importKey('raw', deBase64(this.dados.chaveBackup.chave), 'AES-GCM', false, ['encrypt']);
    return trancar(JSON.stringify({ pessoas: this.dados.pessoas }), chave, deBase64(this.dados.chaveBackup.sal));
  }

  // ---------------- Cópia de segurança (backup) criptografada ----------------
  /** Devolve o conteúdo do arquivo de backup, trancado com a senha */
  async exportar(senha) {
    const sal = crypto.getRandomValues(new Uint8Array(16));
    const chave = await chaveDaSenha(senha, sal, 'trancar');
    return trancar(JSON.stringify({ pessoas: this.dados.pessoas }), chave, sal);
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
