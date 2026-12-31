/*
 * offline.js — O que o robô sabe fazer SEM internet (e sem gastar a IA).
 *
 * respostaLocal(texto, ajuda) devolve { emocao, texto, acao } ou null se não souber.
 * Com internet, só os pedidos sobre lugar e mapa passam por aqui (a posição não vai para a IA).
 */

const NUMEROS_FALADOS = { zero: 0, um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10,
  onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19,
  vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90, cem: 100, meia: 30 };
const DIAS_DA_SEMANA = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
const PIADAS = [
  'Por que o robô foi ao médico? Porque estava com um vírus!',
  'O que o zero disse para o oito? Que cinto bonito!',
  'Qual é o cúmulo da eletrônica? Ter um curto e continuar comprido!',
  'Por que o livro de matemática ficou triste? Porque tinha muitos problemas!',
];

/** "vinte e cinco" ou "25" → 25 */
function lerNumero(t) {
  if (/^\d+([.,]\d+)?$/.test(t)) return Number(t.replace(',', '.'));
  const partes = t.split(' e ').map((p) => NUMEROS_FALADOS[p.trim()]);
  return partes.length && partes.every((n) => n !== undefined) ? partes.reduce((a, b) => a + b, 0) : NaN;
}

/** "me lembra amanhã às 8 e meia de levar o documento" → { quando, texto } */
function lerLembrete(original, agoraMesmo = new Date()) {
  const t = original.toLowerCase().normalize('NFC').replace(/[,.!?]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!/^(?:por favor )?(?:me )?(?:lembra|lembre|avisa|avise)(?:r|-me)?(?= |$)/.test(t) || /lembra (?:de mim|do que|da |do |quando|que eu)/.test(t)) return null;
  let resto = ' ' + t.replace(/^(?:por favor )?(?:me )?(?:lembra|lembre|avisa|avise)(?:r|-me)?/, '').trim() + ' ';
  const d = new Date(agoraMesmo);
  let temDia = false, hora = null, minuto = 0;
  const num = '(\\d{1,2}|[a-zê]+(?: e (?:um|uma|dois|duas|três|quatro|cinco|seis|sete|oito|nove))?)';
  const tirar = (re, f) => { const m = re.exec(resto); if (m && f(m) !== false) resto = resto.replace(m[0], ' '); return !!m; };
  const lido = (x) => lerNumero(x.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
  let daqui = false;
  tirar(new RegExp(` (?:daqui a|em) ${num} (minutos?|horas?|dias?)(?= )`), (m) => {
    const n = lido(m[1]);
    if (isNaN(n)) return false;
    if (/^dia/.test(m[2])) d.setDate(d.getDate() + n);
    else { d.setMinutes(d.getMinutes() + n * (/^h/.test(m[2]) ? 60 : 1)); daqui = true; }
    temDia = true;
  });
  if (!temDia) tirar(/ depois de amanhã(?= )/, () => { d.setDate(d.getDate() + 2); temDia = true; });
  if (!temDia) tirar(/ amanhã(?= )/, () => { d.setDate(d.getDate() + 1); temDia = true; });
  if (!temDia) tirar(/ hoje(?= )/, () => { temDia = true; });
  if (!temDia) tirar(/ (?:na |no )?(domingo|segunda|terça|quarta|quinta|sexta|sábado)(?:-feira| feira)?(?= )/, (m) => {
    const alvo = DIAS_DA_SEMANA.indexOf(m[1].normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
    d.setDate(d.getDate() + (((alvo - d.getDay() + 7) % 7) || 7));
    temDia = true;
  });
  if (!daqui) {
    tirar(new RegExp(` (?:às|as|à|a) (\\d{1,2})[:h](\\d{2})(?= )`), (m) => { hora = +m[1]; minuto = +m[2]; });
    if (hora === null) tirar(/ ao meio[ -]dia(?= )/, () => { hora = 12; });
    if (hora === null) tirar(new RegExp(` (?:às|as|à|a) (\\d{1,2}|uma|duas|três|quatro|cinco|seis|sete|oito|nove|dez|onze|doze)(?: horas?)?(?: e (meia|quinze|\\d{1,2}))?(?: horas?)?(?= )`), (m) => {
      hora = lido(m[1]);
      if (m[2]) minuto = lido(m[2]);
    });
    tirar(/ (?:da|de) (manhã|tarde|noite)(?= )/, (m) => { if (hora !== null && m[1] !== 'manhã' && hora < 12) hora += 12; });
    if (hora !== null) {
      if (hora > 23 || minuto > 59) return null;
      d.setHours(hora, minuto, 0, 0);
      if (!temDia && d <= agoraMesmo) d.setDate(d.getDate() + 1);
    }
  }
  if (!temDia && hora === null) return null;
  const texto = resto.trim().replace(/^(?:de|do|da|para|pra|que) /, '').trim();
  if (!texto) return null;
  const p = (n) => String(n).padStart(2, '0');
  const dia = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  return { quando: daqui || hora !== null ? `${dia} ${p(d.getHours())}:${p(d.getMinutes())}` : dia, texto };
}

/**
 * @param ajuda { nome, memoria, local, online }
 * @returns { emocao, texto, acao } — acao: 'dancar' | 'mapa' | 'fechar-mapa'
 */
async function respostaLocal(original, { nome, memoria, local, online }) {
  const semNome = depoisDoNome(original, ['robo', nome]);
  const t = semNome || semAcento(original);
  const p = memoria.atual;
  const diga = (emocao, texto, acao) => ({ emocao, texto, acao });

  // ---- Lugar: sempre aqui dentro, para a posição não ir para a IA ----
  if (/^(abre|abra|mostra|mostre|abrir) (o |no )?mapa/.test(t)) return diga('feliz', 'Olha o mapa!', 'mapa');
  if (/^(fecha|feche|fechar) o mapa/.test(t)) return diga('neutro', 'Fechei o mapa.', 'fechar-mapa');
  if (/^(onde (e que )?(voce|nos|a gente|eu) (esta|estamos|estou|ta|to)|em que lugar|que lugar e este|qual (e )?a (sua|nossa) localizacao|a que distancia)/.test(t)) {
    try { return diga('neutro', await local.frase()); } catch (e) { return diga('triste', e.message); }
  }
  const lugar = /^(?:salva|salve|guarda|guarde|marca|marque) (?:este|esse) lugar como (?:a |o )?(.{2,30})$/.exec(t);
  if (lugar) {
    try { await local.salvarLugar(lugar[1]); return diga('feliz', `Pronto! Agora eu sei onde fica ${lugar[1]}.`); } catch (e) { return diga('triste', e.message); }
  }
  if (online) return null;

  // ---- Daqui para baixo: só sem internet ----
  const agoraMesmo = new Date();
  if (/que horas|horas sao/.test(t)) {
    const h = agoraMesmo.getHours(), m = agoraMesmo.getMinutes();
    return diga('feliz', `${h === 1 || h === 0 ? 'É' : 'São'} ${h} ${h === 1 ? 'hora' : 'horas'}${m ? ` e ${m} ${m === 1 ? 'minuto' : 'minutos'}` : ' em ponto'}.`);
  }
  if (/que dia (e|foi)|data de hoje|dia da semana/.test(t)) {
    return diga('feliz', `Hoje é ${agoraMesmo.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}.`);
  }
  if (/^(pode )?danc/.test(t) || /dancar|danca (para|pra) mim/.test(t)) return diga('feliz', 'Oba, vamos dançar!', 'dancar');
  if (/piada/.test(t)) return diga('feliz', PIADAS[Math.floor(Math.random() * PIADAS.length)]);
  if (/^(quem e voce|qual (e )?(o )?seu nome|como voce se chama)/.test(t)) return diga('feliz', `Eu sou ${nome}, o robô da família!`);

  if (/lembretes/.test(t)) {
    if (!p) return diga('neutro', 'Primeiro me diga quem está falando, no botão lá em cima.');
    const l = (p.lembretes || []).filter((x) => !x.feito).slice(0, 5);
    return diga('neutro', l.length ? 'Seus lembretes: ' + l.map((x) => x.texto).join('; ') + '.' : 'Você não tem nenhum lembrete marcado.');
  }
  const lembrete = lerLembrete(original, agoraMesmo);
  if (lembrete) {
    if (!p) return diga('neutro', 'Primeiro me diga quem está falando, no botão lá em cima.');
    if (memoria.adicionarLembrete(lembrete.quando, lembrete.texto)) {
      const [dia, hora] = lembrete.quando.split(' ');
      return diga('feliz', `Marcado: ${lembrete.texto}, dia ${dia.slice(8)}/${dia.slice(5, 7)}${hora ? ' às ' + hora : ''}.`);
    }
    return diga('desconfiado', 'Esse lembrete eu não posso guardar.');
  }
  const nota = /^(?:por favor )?(?:anota|anote|guarda|guarde|grava|grave|não (?:me deixa )?esquece[r]?)(?: aí)?(?: que| isso:?|:)?\s+(.{3,})$/iu.exec(original.trim());
  if (nota) {
    if (!p) return diga('neutro', 'Primeiro me diga quem está falando, no botão lá em cima.');
    return memoria.lembrar(nota[1]) ? diga('feliz', 'Anotei!') : diga('desconfiado', 'Isso eu não guardo, ou porque já sei ou porque parece um segredo.');
  }
  if (/lembra de mim|sabe (de|sobre) mim|o que voce lembra/.test(t)) {
    if (!p) return diga('neutro', 'Ainda não sei quem está falando. Toque no botão lá em cima.');
    const n = p.notas.slice(-4).map((x) => x.texto);
    return diga('feliz', n.length ? `Eu lembro, ${p.nome}: ${n.join('; ')}.` : `Ainda estou te conhecendo, ${p.nome}.`);
  }
  if (p && /^(voce )?(lembra|lembrar|sabe)/.test(t)) {
    const achados = memoria.buscar(original, 2);
    if (achados.length) return diga('pensando', 'Lembro disto: ' + achados.join(' Também: '));
  }
  const conta = /(?:quanto e |quanto da )?(\d+(?:[.,]\d+)?|[a-z]+(?: e [a-z]+)?) (mais|menos|vezes|dividido por) (\d+(?:[.,]\d+)?|[a-z]+(?: e [a-z]+)?)$/.exec(t);
  if (conta) {
    const a = lerNumero(conta[1]), b = lerNumero(conta[3]);
    if (!isNaN(a) && !isNaN(b)) {
      if (conta[2] === 'dividido por' && b === 0) return diga('surpreso', 'Por zero não dá para dividir!');
      const r = { mais: a + b, menos: a - b, vezes: a * b, 'dividido por': a / b }[conta[2]];
      return diga('feliz', `Dá ${String(Math.round(r * 100) / 100).replace('.', ',')}.`);
    }
  }
  if (/^(oi|ola|bom dia|boa tarde|boa noite|tudo bem|e ai)/.test(t)) return diga('feliz', `Oi${p ? ', ' + p.nome : ''}! Estou aqui com você.`);
  if (/^(tchau|ate |pode parar|para$|chega)/.test(t)) return diga('neutro', 'Tá bom! Até já.');
  if (/sabe fazer|ajuda/.test(t)) return diga('feliz', 'Sem internet eu digo a hora e o dia, faço contas, danço, conto piada, marco lembretes, anoto coisas e digo onde estamos.');
  return { naoSei: true, ...diga('triste', 'Estou sem internet, então não consigo pensar nisso agora. Mas posso dizer a hora, marcar um lembrete, dançar ou dizer onde estamos.') };
}
