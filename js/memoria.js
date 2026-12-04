/*
 * memoria.js — A memória do robô (Etapa 4).
 *
 * Guarda NESTE aparelho (localStorage):
 *  - fatos: coisas importantes que o robô decidiu lembrar ("O Pedro tem 7 anos")
 *  - conversa: as últimas mensagens, para ele não esquecer ao recarregar a página
 *
 * Nada disso vai para o GitHub. A IA só recebe os fatos junto com a conversa.
 */

const MEMORIA_CHAVE = 'robo.memoria';
const MAX_FATOS = 40;           // quantas coisas ele guarda (as mais antigas saem primeiro)
const MAX_TAMANHO_FATO = 160;   // letras por fato

class Memoria {
  constructor() {
    this.fatos = [];      // [{ texto, quando }]
    this.conversa = [];   // [{ role, content }]
    this._carregar();
  }

  _carregar() {
    try {
      const salvo = JSON.parse(localStorage.getItem(MEMORIA_CHAVE) || '{}');
      this.fatos = (salvo.fatos || [])
        .filter((f) => f && typeof f.texto === 'string')
        .slice(-MAX_FATOS);
      this.conversa = (salvo.conversa || [])
        .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string');
    } catch (e) {
      console.warn('Não consegui ler a memória:', e);
    }
  }

  _salvar() {
    try {
      localStorage.setItem(MEMORIA_CHAVE, JSON.stringify({ fatos: this.fatos, conversa: this.conversa }));
      return true;
    } catch (e) {
      console.warn('Não consegui salvar a memória:', e);
      return false;
    }
  }

  /** Guarda um fato novo. Devolve true se era novidade. */
  lembrar(texto) {
    texto = String(texto || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TAMANHO_FATO);
    if (texto.length < 3) return false;
    const chave = texto.toLowerCase();
    if (this.fatos.some((f) => f.texto.toLowerCase() === chave)) return false;
    this.fatos.push({ texto, quando: Date.now() });
    while (this.fatos.length > MAX_FATOS) this.fatos.shift();
    this._salvar();
    return true;
  }

  /** Esquece o fato na posição i */
  esquecer(i) {
    if (i < 0 || i >= this.fatos.length) return;
    this.fatos.splice(i, 1);
    this._salvar();
  }

  /** Esquece todos os fatos (a conversa continua) */
  esquecerTudo() {
    this.fatos = [];
    this._salvar();
  }

  /** Guarda a conversa atual (chamado depois de cada resposta) */
  guardarConversa(mensagens) {
    this.conversa = mensagens.map((m) => ({ role: m.role, content: m.content }));
    this._salvar();
  }

  limparConversa() {
    this.conversa = [];
    this._salvar();
  }

  /** Texto com os fatos, para a IA saber o que o robô já aprendeu */
  paraInstrucoes() {
    if (!this.fatos.length) return '';
    return this.fatos.map((f) => `- ${f.texto}`).join('\n');
  }
}

/** Tira de uma resposta os pedidos "[lembrar: ...]" e devolve { texto, fatos } */
function extrairLembrancas(bruto) {
  const fatos = [];
  const texto = bruto.replace(/\[\s*lembrar\s*:\s*([^\]]+)\]/gi, (_, f) => {
    fatos.push(f.trim());
    return '';
  });
  return { texto: texto.replace(/[ \t]+\n/g, '\n').trim(), fatos };
}
