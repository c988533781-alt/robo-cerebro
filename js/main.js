/*
 * main.js — Programa principal do cérebro do robô.
 *
 * Etapa 1: olhos ✅
 * Etapa 2: conversa por texto com a IA (Groq grátis ou Claude) ✅
 * Etapa 3: voz (ouvir e falar) e câmera ✅
 * Etapa 4: virou aplicativo instalável (PWA) ✅
 * Etapa 5: memória de longo prazo, separada por pessoa ✅
 * Etapa 6: corpo no ESP32 pelo Bluetooth (código pronto, esperando as peças) ✅
 * Etapa 7: assistente pessoal (busca na memória, "anota isso" e lembretes) ✅
 * Etapa 8: dança com música e backup automático no cartão SD do corpo ✅
 * Próximas: voz ElevenLabs e motores.
 */

// ---------------------------------------------------------------------------
// Guarda os últimos erros do programa (aparecem no "Testar tudo")
// ---------------------------------------------------------------------------
const VERSAO = '5.0 (31/12)';
const errosRecentes = [];
function anotarErro(texto) {
  errosRecentes.push(new Date().toLocaleTimeString('pt-BR') + ' — ' + texto);
  if (errosRecentes.length > 5) errosRecentes.shift();
}
window.addEventListener('error', (e) => anotarErro(`${e.message} (${(e.filename || '').split('/').pop()}:${e.lineno})`));
window.addEventListener('unhandledrejection', (e) => anotarErro(String(e.reason?.message || e.reason)));

// ---------------------------------------------------------------------------
// Peças da tela
// ---------------------------------------------------------------------------
const canvas = document.getElementById('rosto');
const legenda = document.getElementById('legenda');
const fala = document.getElementById('fala');
const dica = document.getElementById('dica');
const barra = document.getElementById('barra');
const campoMensagem = document.getElementById('mensagem');
const botaoEnviar = document.getElementById('enviar');
const botaoMic = document.getElementById('microfone');
const botaoCamera = document.getElementById('botaoCamera');
const previa = document.getElementById('previa');

const painel = document.getElementById('painel');
const cfgNome = document.getElementById('cfgNome');
const cfgChave = document.getElementById('cfgChave');
const cfgModelo = document.getElementById('cfgModelo');
const cfgProvedor = document.getElementById('cfgProvedor');
const cfgDicaChave = document.getElementById('cfgDicaChave');
const cfgStatus = document.getElementById('cfgStatus');
const cfgFalar = document.getElementById('cfgFalar');
const cfgModoConversa = document.getElementById('cfgModoConversa');
const cfgChamarPeloNome = document.getElementById('cfgChamarPeloNome');
const cfgCamera = document.getElementById('cfgCamera');
const cfgModoEscuta = document.getElementById('cfgModoEscuta');
const cfgTrancar = document.getElementById('cfgTrancar');
const botaoMapa = document.getElementById('botaoMapa');

// ---------------------------------------------------------------------------
// Olhos e cérebro
// ---------------------------------------------------------------------------
const olhos = new Olhos(canvas, { cor: '#5ff3ff' });

// O corpo (ESP32) acompanha tudo o que os olhos fazem: emoção e boca falando
const corpo = new Corpo();
const _setEmocao = olhos.setEmocao.bind(olhos);
olhos.setEmocao = (nome) => { _setEmocao(nome); corpo.enviar('emocao', nome); };
const _setFalando = olhos.setFalando.bind(olhos);
olhos.setFalando = (ligado) => { _setFalando(ligado); corpo.enviar('falando', ligado ? '1' : '0'); };

let config = carregarConfig();
const memoria = new Memoria();
const cerebro = new Cerebro(() => config, (pergunta) => [memoria.paraIA(pergunta), corpoParaIA()].filter(Boolean).join('\n\n'));
const transcritorChave = () => config.chaves.groq;
const escuta = new EscutaLocal();
const transcritor = new Transcritor(escuta, transcritorChave);
let ouvido, vigia;           // quem ouve o 🎤 e quem espera o nome
let usandoLocal = false;
const local = new Local();
const voz = new Voz();
const aplicarVoz = () => voz.configurar({ nome: config.vozNome, velocidade: config.vozVelocidade, tom: config.vozTom });
aplicarVoz();
const camera = new Camera(previa);

const ordem = Object.keys(EMOCOES);

// ---------------------------------------------------------------------------
// Emoção, legenda e fala
// ---------------------------------------------------------------------------
let timerLegenda = null;
function mostrarLegenda(texto) {
  legenda.textContent = texto;
  legenda.classList.add('visivel');
  clearTimeout(timerLegenda);
  timerLegenda = setTimeout(() => legenda.classList.remove('visivel'), 1200);
}

function mudarEmocao(nome, comLegenda = true) {
  olhos.setEmocao(nome);
  if (comLegenda) mostrarLegenda(NOMES_EMOCOES[nome] || nome);
}

// Depois de um tempo sem conversa, a emoção volta para "neutro"
let timerVoltarNeutro = null;
function voltarAoNeutroDepois(segundos) {
  clearTimeout(timerVoltarNeutro);
  timerVoltarNeutro = setTimeout(() => {
    olhos.setEmocao('neutro');
    olhos.olharLivremente();
  }, segundos * 1000);
}

let timerFala = null;
function mostrarFala(texto, ehErro = false) {
  fala.textContent = texto;
  fala.classList.toggle('erro', ehErro);
  fala.classList.add('visivel');
  // Quanto maior o texto, mais tempo ele fica na tela
  const segundos = 5 + texto.length * 0.06;
  clearTimeout(timerFala);
  timerFala = setTimeout(() => fala.classList.remove('visivel'), segundos * 1000);
}

// ---------------------------------------------------------------------------
// Conversa com a IA
// ---------------------------------------------------------------------------
let ocupado = false;

// Frases de quem quer que o robô anote algo
const PEDIU_PARA_ANOTAR = /(?<!\p{L})(anota|anote|grava|guarda|n[aã]o (me )?deixa (eu )?esquecer|n[aã]o esquece)(?!\p{L})/iu;

// Frases que fazem o robô usar a câmera mesmo se ela estiver desligada
const PEDIU_PARA_VER = /(?<!\p{L})(v[eê]|vendo|enxerga\p{L}*|olha (isso|aqui|s[oó]|pra)|olhe|veja|repara|c[aâ]mera|foto|aparecendo|na minha m[aã]o|segurando)(?!\p{L})/iu;

function atualizarBotoes() {
  botaoEnviar.disabled = ocupado;
  botaoMic.classList.toggle('ativo', ouvido.ativo);
  botaoMic.classList.toggle('vigiando', vigia.ativo);
  botaoCamera.classList.toggle('ativo', camera.ligada);
  previa.hidden = !camera.ligada;
  botaoMapa.classList.toggle('ativo', local.localizadorLigado);   // 📍 aceso = a posição pode ser vista de longe
}

/**
 * Manda uma mensagem para a IA.
 * veioDaVoz = true quando a mensagem foi falada (aí, no modo conversa, ele volta a ouvir)
 */
async function enviarMensagem(texto, { veioDaVoz = false } = {}) {
  texto = texto.trim();
  if (!texto || ocupado) return;

  ocupado = true;
  atualizarBotoes();
  clearTimeout(timerVoltarNeutro);
  voz.calar();

  // Lugar e mapa são sempre respondidos aqui dentro. Sem internet ou sem chave, o resto também.
  const temChave = !!config.chaves[config.provedor];
  let r1 = null;
  try { r1 = await responderSozinho(texto, navigator.onLine && temChave); } catch (e) { anotarErro('Sem internet: ' + e.message); }
  if (r1 && !(r1.naoSei && navigator.onLine && !temChave)) {
    ocupado = false;
    await dizerSozinho(r1, texto, veioDaVoz);
    return;
  }
  if (!temChave) {
    ocupado = false;
    atualizarBotoes();
    mostrarFala('Primeiro coloque a chave da IA na engrenagem ⚙', true);
    abrirPainel('Falta a chave de quem pensa pelo robô. Cole a chave e toque em Salvar.');
    return;
  }

  // Enquanto espera a resposta: cara de quem está pensando
  mudarEmocao('pensando', false);
  mostrarFala('...');

  let resposta = null;
  let vaiDancar = false;
  let caiuInternet = false;
  try {
    // Se pediu para ver e a câmera está desligada, liga agora
    if (!camera.ligada && PEDIU_PARA_VER.test(texto)) {
      await ligarCamera();
    }
    const foto = camera.ligada ? camera.foto() : null;

    const r = await cerebro.conversar(texto, foto);
    resposta = r.texto;
    // Guarda o que a IA marcou com [lembrar: ...] (o filtro barra coisas sensíveis)
    let anotou = false;
    for (const nota of r.lembrar) if (memoria.lembrar(nota)) anotou = true;
    // Pediu com todas as letras para anotar e a IA esqueceu? Anota o que a pessoa disse.
    if (!r.lembrar.length && !r.lembretes.length && PEDIU_PARA_ANOTAR.test(texto)) {
      if (memoria.lembrar('pediu para anotar: ' + texto)) anotou = true;
    }
    let marcouLembrete = false;
    for (const l of r.lembretes) if (memoria.adicionarLembrete(l.quando, l.texto)) marcouLembrete = true;
    memoria.guardarPendente(conversaId, cerebro.historico);   // já fica no celular, mesmo se o app fechar
    agendarResumo();
    for (const g of r.gestos) {
      if (g === 'danca') vaiDancar = true;     // a dança vem depois de falar
      else corpo.enviar('gesto', g);
    }
    olhos.olharLivremente();
    mudarEmocao(r.emocao, false);
    mostrarFala(resposta);
    if (marcouLembrete) mostrarLegenda('⏰ lembrete marcado');
    else if (anotou) mostrarLegenda('🧠 guardei na memória');
  } catch (erro) {
    console.warn(erro);
    caiuInternet = erro.codigo === 'sem-internet';
    anotarErro('Conversa: ' + (erro.message || erro) + (erro.detalhe ? ` (${erro.detalhe})` : ''));
    mudarEmocao('triste', false);
    mostrarFala(erro.message || 'Deu algum problema.', true);
    voltarAoNeutroDepois(5);
    if (['sem-chave', 'chave-invalida', 'modelo'].includes(erro.codigo)) {
      abrirPainel((erro.message || 'Deu algum problema.') + (erro.detalhe ? ` (${erro.detalhe})` : ''));
    }
  } finally {
    ocupado = false;
    atualizarBotoes();
  }

  // O Wi-Fi está ligado mas sem internet: responde com o que sabe sozinho
  if (caiuInternet) {
    const r2 = await responderSozinho(texto, false).catch(() => null);
    if (r2) await dizerSozinho(r2, texto, veioDaVoz);
    return;
  }
  if (!resposta) return;

  // Fala a resposta em voz alta, com os olhos "pulando" no ritmo
  if (config.falarRespostas && voz.suportado) {
    await voz.falar(resposta, {
      aoComecar: () => olhos.setFalando(true),
      aoTerminar: () => olhos.setFalando(false),
    });
  }
  if (vaiDancar) await dancar();
  voltarAoNeutroDepois(6);
  continuarConversa(texto, veioDaVoz);
}

const responderSozinho = (texto, online) => respostaLocal(texto, { nome: config.nome, memoria, local, online });

/** Mostra e fala uma resposta que não veio da IA */
async function dizerSozinho(r, texto, veioDaVoz) {
  olhos.olharLivremente();
  mudarEmocao(r.emocao, false);
  mostrarFala(r.texto);
  atualizarBotoes();
  if (r.acao === 'mapa') abrirMapa();
  if (r.acao === 'fechar-mapa') fecharMapa();
  if (config.falarRespostas && voz.suportado) {
    await voz.falar(r.texto, { aoComecar: () => olhos.setFalando(true), aoTerminar: () => olhos.setFalando(false) });
  }
  if (r.acao === 'dancar') await dancar();
  voltarAoNeutroDepois(6);
  continuarConversa(texto, veioDaVoz);
}

/** Modo conversa: se você falou com ele, ele já volta a ouvir */
function continuarConversa(texto, veioDaVoz) {
  const despediu = /(?<!\p{L})(tchau|at[eé] (logo|mais|amanh[aã])|boa noite|pode parar|chega)(?!\p{L})/iu.test(texto);
  if (config.modoConversa && veioDaVoz && !despediu && !ocupado) {
    setTimeout(() => comecarAOuvir(), 300);
  }
}

// ---------------------------------------------------------------------------
// Ouvir (microfone)
// ---------------------------------------------------------------------------
async function comecarAOuvir() {
  // Tocar de novo enquanto ele ouve = "terminei de falar"
  if (ouvido.ativo) { ouvido.parar(); return; }
  if (ocupado) return;
  vigia.parar();
  if (!ouvido.suportado) {
    mostrarFala('Este navegador não consegue ouvir. Use o Chrome no celular.', true);
    return;
  }

  voz.calar();
  olhos.setFalando(false);
  clearTimeout(timerVoltarNeutro);
  mudarEmocao('ouvindo', false);
  mostrarFala('Estou ouvindo...');

  let texto = '';
  const promessa = ouvido.ouvir({ aoParcial: (t) => { if (t) mostrarFala(t); } });
  atualizarBotoes();
  try {
    texto = await promessa;
  } catch (erro) {
    mudarEmocao('triste', false);
    mostrarFala(erro.message, true);
    voltarAoNeutroDepois(4);
    return;
  } finally {
    atualizarBotoes();
  }

  if (texto) {
    enviarMensagem(texto, { veioDaVoz: true });
  } else {
    mudarEmocao('neutro', false);
    mostrarFala('Não ouvi nada. Toque no 🎤 e fale comigo.');
  }
}

botaoMic.addEventListener('click', comecarAOuvir);

// ---------------------------------------------------------------------------
// Chamar pelo nome: o robô fica escutando e acorda quando ouve "Robô"
// (ou o nome que você deu a ele). Não precisa apertar o 🎤.
// ---------------------------------------------------------------------------
let micBloqueadoNoVigia = false;
let precisaDeToque = false;   // o navegador recusou ouvir antes de qualquer toque: espera o primeiro toque

function palavrasDeChamada() {
  const nome = Vigia.limpar(config.nome || '').replace(/[^a-z0-9 ]/g, '').trim();
  const lista = new Set(['robo']);
  if (nome) lista.add(nome);
  return [...lista];
}

/** Escolhe quem ouve: o motor de dentro do celular ou o serviço do Chrome */
function escolherEscuta(forcarChrome = false) {
  vigia?.parar();
  usandoLocal = !forcarChrome && config.modoEscuta !== 'chrome' && escuta.suportado;
  ouvido = usandoLocal ? new OuvidoLocal(escuta, transcritor) : new Ouvido();
  vigia = usandoLocal ? new VigiaLocal(escuta, transcritor) : new Vigia();
  if (!usandoLocal && escuta._stream) escuta.fechar();
  vigia.aoChamar = foiChamado;
  vigia.aoErro = erroDoVigia;
  micBloqueadoNoVigia = false;
}

function foiChamado(resto) {
  voz.calar();
  if (resto.length > 2) {
    // "Robô, que horas são?" → já responde ao pedido
    mudarEmocao('ouvindo', false);
    mostrarFala(resto);
    enviarMensagem(resto, { veioDaVoz: true });
  } else {
    // Só chamou: fica ouvindo o pedido
    setTimeout(() => comecarAOuvir(), 250);
  }
}

let falhasDoMotor = 0;
function erroDoVigia(codigo) {
  if (codigo === 'precisa-toque') { precisaDeToque = true; dica.classList.remove('oculta'); return; }
  if (codigo === 'mic') return;                    // outro app está usando: tenta de novo sozinho
  if (codigo === 'motor') {
    anotarErro('Escuta: ' + escuta.ultimoErro);
    if (++falhasDoMotor < 3) return;               // pode ser só a internet caindo durante o download
    if (new Ouvido().suportado && navigator.onLine) {
      escolherEscuta(true);
      mostrarFala('Não consegui ligar meus ouvidos novos. Vou usar os do Chrome por enquanto.', true);
    }
    return;
  }
  // Recusou antes do primeiro toque? Tenta de novo depois do toque, sem dar bronca.
  if (primeiroToque && !precisaDeToque) { precisaDeToque = true; return; }
  micBloqueadoNoVigia = true;
  mostrarFala('Para eu te ouvir sem apertar nada, libere o microfone nas permissões do site (cadeado ao lado do endereço) ou em Info do app → Permissões.', true);
}
escolherEscuta();
// Voltou para o app depois de mexer nas permissões? Tenta de novo.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { micBloqueadoNoVigia = false; return; }
  vigia.parar();
  ouvido.parar();
  escuta.fechar();   // 🔒 app escondido = microfone desligado
});

let avisouDownload = false;
// A cada segundo vê se o vigia deve estar ligado: só quando o robô está parado
// (senão ele escutaria a própria voz ou brigaria com o 🎤 pelo microfone).
setInterval(() => {
  const deve = config.chamarPeloNome && vigia.suportado && !micBloqueadoNoVigia && !(precisaDeToque && primeiroToque) &&
    !ouvido.ativo && !ocupado && !voz.falando && !dancando &&
    painel.hidden && painelMemoria.hidden && painelSenha.hidden && escolha.hidden && document.visibilityState === 'visible';
  if (deve) {
    vigia.palavras = usandoLocal ? [config.nome] : palavrasDeChamada();
    if (usandoLocal && !escuta.pronta && !avisouDownload) {
      avisouDownload = true;
      mostrarFala('Preparando meus ouvidos... Na primeira vez são 32 MB, só uma vez.');
      escuta.carregar().then(() => mostrarFala('Pronto! É só me chamar: "Robô, ..."'), () => {});
    }
    vigia.iniciar();
  } else if (vigia.querer || vigia.ativo) {
    vigia.parar();
  }
  atualizarBotoes();
}, 1000);

// ---------------------------------------------------------------------------
// Câmera
// ---------------------------------------------------------------------------
async function ligarCamera() {
  await camera.ligar(config.camera);
  atualizarBotoes();
}

botaoCamera.addEventListener('click', async () => {
  if (camera.ligada) {
    camera.desligar();
    atualizarBotoes();
    mostrarFala('Câmera desligada.');
    return;
  }
  try {
    await ligarCamera();
    mudarEmocao('surpreso', false);
    mostrarFala('Agora eu consigo ver! Me pergunte o que estou vendo.');
    voltarAoNeutroDepois(3);
  } catch (erro) {
    mudarEmocao('triste', false);
    mostrarFala(erro.message, true);
    voltarAoNeutroDepois(4);
  }
});

barra.addEventListener('submit', (e) => {
  e.preventDefault();
  const texto = campoMensagem.value;
  campoMensagem.value = '';
  enviarMensagem(texto);
});

// Enquanto você digita, o robô fica "ouvindo"
campoMensagem.addEventListener('input', () => {
  if (ocupado) return;
  if (campoMensagem.value.length > 0 && olhos.emocao !== 'ouvindo') {
    clearTimeout(timerVoltarNeutro);
    mudarEmocao('ouvindo', false);
  }
});
campoMensagem.addEventListener('blur', () => {
  if (!ocupado && olhos.emocao === 'ouvindo') voltarAoNeutroDepois(1);
});

// ---------------------------------------------------------------------------
// Painel de configurações
// ---------------------------------------------------------------------------
for (const [id, p] of Object.entries(PROVEDORES)) {
  const opcao = document.createElement('option');
  opcao.value = id;
  opcao.textContent = p.nome;
  cfgProvedor.appendChild(opcao);
}

// O painel trabalha numa cópia; só vale depois de "Salvar"
let rascunho = null;

function preencherModelos(lista, selecionado) {
  cfgModelo.innerHTML = '';
  for (const m of lista) {
    const opcao = document.createElement('option');
    opcao.value = m.id;
    opcao.textContent = m.nome || m.id;
    cfgModelo.appendChild(opcao);
  }
  if (selecionado && lista.some((m) => m.id === selecionado)) cfgModelo.value = selecionado;
}

let pedidoModelos = 0;
async function atualizarModelosGroq() {
  const chave = cfgChave.value.trim();
  const atual = rascunho.modelos.groq;
  // Enquanto não busca a lista real, mostra o modelo atual
  preencherModelos([{ id: atual }], atual);
  if (!chave.startsWith('gsk_')) return;
  const meu = ++pedidoModelos;
  cfgStatus.textContent = 'Buscando os modelos do Groq...';
  try {
    const ids = await listarModelosGroq(chave);
    if (meu !== pedidoModelos || cfgProvedor.value !== 'groq') return;
    if (!ids.length) { cfgStatus.textContent = 'O Groq não devolveu nenhum modelo.'; return; }
    const escolhido = ids.includes(atual) ? atual : ids[0];
    preencherModelos(ids.map((id) => ({ id })), escolhido);
    cfgStatus.textContent = `Chave ok ✔ (${ids.length} modelos disponíveis)`;
  } catch (e) {
    if (meu !== pedidoModelos) return;
    cfgStatus.textContent = '⚠ ' + (e.message || 'Não consegui buscar os modelos.');
  }
}

/** Tira espaços e quebras de linha que às vezes vêm junto ao copiar a chave */
function limparChave(texto) {
  return (texto || '').replace(/\s+/g, '');
}

/** Testa a chave do Claude de verdade e mostra o resultado no painel */
let pedidoTesteClaude = 0;
async function testarClaudeNoPainel() {
  const chave = limparChave(cfgChave.value);
  if (!chave) return;
  if (!chave.startsWith('sk-ant-')) {
    cfgStatus.textContent = '⚠ A chave do Claude deveria começar com "sk-ant-".';
    return;
  }
  const meu = ++pedidoTesteClaude;
  cfgStatus.textContent = 'Testando a chave do Claude...';
  try {
    await testarChaveClaude(chave, cfgModelo.value);
    if (meu !== pedidoTesteClaude) return;
    cfgStatus.textContent = 'Chave ok ✔ (o Claude respondeu)';
  } catch (e) {
    if (meu !== pedidoTesteClaude) return;
    cfgStatus.textContent = '⚠ ' + (e.message || 'A chave não funcionou.') + (e.detalhe ? ` (${e.detalhe})` : '');
  }
}

// ---------------- Voz (painel) ----------------
const cfgVoz = document.getElementById('cfgVoz');
const cfgVelocidade = document.getElementById('cfgVelocidade');
const cfgTom = document.getElementById('cfgTom');
const cfgVelocidadeValor = document.getElementById('cfgVelocidadeValor');
const cfgTomValor = document.getElementById('cfgTomValor');

function preencherVozes(escolhida) {
  const vozes = voz.listar();
  cfgVoz.innerHTML = '';
  const auto = document.createElement('option');
  auto.value = '';
  auto.textContent = vozes.length ? 'Automática (português)' : 'Padrão do celular (carregando vozes...)';
  cfgVoz.appendChild(auto);
  for (const v of vozes) {
    const op = document.createElement('option');
    op.value = v.name;
    op.textContent = `${v.name} (${v.lang})${v.localService ? '' : ' — precisa de internet'}`;
    cfgVoz.appendChild(op);
  }
  cfgVoz.value = vozes.some((v) => v.name === escolhida) ? escolhida : '';
}
function mostrarValoresVoz() {
  cfgVelocidadeValor.textContent = Number(cfgVelocidade.value).toFixed(2) + 'x';
  cfgTomValor.textContent = Number(cfgTom.value).toFixed(2);
}
cfgVelocidade.addEventListener('input', mostrarValoresVoz);
cfgTom.addEventListener('input', mostrarValoresVoz);
// O celular carrega as vozes um pouco depois: atualiza a lista se o painel estiver aberto
voz.aoMudarVozes = () => { if (!painel.hidden) preencherVozes(cfgVoz.value || config.vozNome); };

document.getElementById('cfgOuvirVoz').addEventListener('click', async () => {
  voz.liberar();
  const antes = { nome: voz.nomePreferido, velocidade: voz.velocidade, tom: voz.tom };
  voz.configurar({ nome: cfgVoz.value, velocidade: Number(cfgVelocidade.value), tom: Number(cfgTom.value) });
  const nome = cfgNome.value.trim() || config.nome;
  await voz.falar(`Oi! Eu sou ${nome}. Gostou dessa voz?`, {
    aoComecar: () => olhos.setFalando(true),
    aoTerminar: () => olhos.setFalando(false),
  });
  voz.configurar(antes);   // só fica valendo depois de tocar em Salvar
});

let provedorMostrado = null;
function mostrarProvedor() {
  const id = cfgProvedor.value;
  provedorMostrado = id;
  const p = PROVEDORES[id];
  cfgChave.value = rascunho.chaves[id] || '';
  cfgChave.placeholder = p.prefixo + '...';
  cfgDicaChave.textContent = `Pegue a chave em ${p.site}. Ela começa com "${p.prefixo}".`;
  cfgStatus.textContent = cfgChave.value ? 'Chave salva ✔' : 'Nenhuma chave salva ainda.';
  if (id === 'groq') {
    atualizarModelosGroq();
  } else {
    preencherModelos(MODELOS_CLAUDE, rascunho.modelos.claude);
    testarClaudeNoPainel();
  }
}

function guardarCamposNoRascunho() {
  const id = cfgProvedor.value;
  rascunho.chaves[id] = limparChave(cfgChave.value);
  if (cfgModelo.value) rascunho.modelos[id] = cfgModelo.value;
}

/** aviso = motivo de ter aberto o painel sozinho (por exemplo, a chave deu erro) */
async function abrirPainel(aviso = '') {
  if (typeof aviso !== 'string') aviso = '';   // quando vem do clique na engrenagem
  if (config.trancarConfig && !(await pedirSenha('Digite a senha da memória para abrir as configurações.'))) return;
  rascunho = structuredClone(config);
  cfgNome.value = config.nome;
  cfgProvedor.value = config.provedor;
  cfgFalar.checked = config.falarRespostas;
  preencherVozes(config.vozNome);
  cfgVelocidade.value = config.vozVelocidade;
  cfgTom.value = config.vozTom;
  mostrarValoresVoz();
  cfgModoConversa.checked = config.modoConversa;
  cfgChamarPeloNome.checked = config.chamarPeloNome;
  cfgCamera.value = config.camera;
  cfgModoEscuta.value = config.modoEscuta;
  cfgTrancar.checked = config.trancarConfig;
  mostrarProvedor();
  if (aviso) {
    pedidoTesteClaude++;   // não deixa o teste automático apagar o aviso
    cfgStatus.textContent = '⚠ ' + aviso;
  }
  painel.hidden = false;
}

function fecharPainel() {
  painel.hidden = true;
  rascunho = null;
}

cfgProvedor.addEventListener('change', () => {
  // guarda o que estava digitado no provedor anterior antes de trocar
  rascunho.chaves[provedorMostrado] = limparChave(cfgChave.value);
  if (cfgModelo.value) rascunho.modelos[provedorMostrado] = cfgModelo.value;
  mostrarProvedor();
});

// Quando colar a chave do Groq, já busca os modelos
cfgChave.addEventListener('change', () => {
  if (cfgProvedor.value === 'groq') atualizarModelosGroq();
  else testarClaudeNoPainel();
});
cfgModelo.addEventListener('change', () => {
  if (cfgProvedor.value === 'claude') testarClaudeNoPainel();
});

document.getElementById('engrenagem').addEventListener('click', abrirPainel);
document.getElementById('cfgFechar').addEventListener('click', fecharPainel);

document.getElementById('cfgSalvar').addEventListener('click', () => {
  const id = cfgProvedor.value;
  const chave = limparChave(cfgChave.value);
  const prefixo = PROVEDORES[id].prefixo;
  if (chave && !chave.startsWith(prefixo)) {
    cfgStatus.textContent = `⚠ A chave deveria começar com "${prefixo}". Confira se copiou certo.`;
    return;
  }
  if (cfgTrancar.checked && !memoria.temSenha) {
    cfgStatus.textContent = '⚠ Para trancar, primeiro crie a senha em 🧠 Família e memória.';
    return;
  }
  guardarCamposNoRascunho();
  rascunho.modoEscuta = cfgModoEscuta.value;
  rascunho.trancarConfig = cfgTrancar.checked;
  rascunho.nome = cfgNome.value.trim() || CONFIG_PADRAO.nome;
  rascunho.provedor = id;
  rascunho.falarRespostas = cfgFalar.checked;
  rascunho.vozNome = cfgVoz.value;
  rascunho.vozVelocidade = Number(cfgVelocidade.value);
  rascunho.vozTom = Number(cfgTom.value);
  rascunho.modoConversa = cfgModoConversa.checked;
  rascunho.chamarPeloNome = cfgChamarPeloNome.checked;
  const trocouCamera = rascunho.camera !== cfgCamera.value;
  rascunho.camera = cfgCamera.value;
  const trocouProvedor = config.provedor !== id;
  config = rascunho;
  if (salvarConfig(config)) {
    if (trocouProvedor) cerebro.limpar();
    if (!config.falarRespostas) voz.calar();
    aplicarVoz();
    falhasDoMotor = 0;
    escolherEscuta();
    if (trocouCamera && camera.ligada) ligarCamera().catch(() => {});
    fecharPainel();
    mudarEmocao('feliz', false);
    mostrarFala(chave ? `Pronto! Agora eu sou ${config.nome}. Fala comigo!` : 'Configurações salvas.');
    voltarAoNeutroDepois(4);
  } else {
    cfgStatus.textContent = '⚠ Não consegui salvar neste navegador.';
  }
});

document.getElementById('cfgApagarChave').addEventListener('click', () => {
  const id = cfgProvedor.value;
  rascunho.chaves[id] = '';
  config.chaves[id] = '';
  salvarConfig(config);
  cfgChave.value = '';
  cfgStatus.textContent = 'Chave apagada deste aparelho.';
});

// ---------------------------------------------------------------------------
// 🔧 Testar tudo: descobre o que não está funcionando
// ---------------------------------------------------------------------------
const cfgRelatorio = document.getElementById('cfgRelatorio');

document.getElementById('cfgTestar').addEventListener('click', async (ev) => {
  const botao = ev.currentTarget;
  voz.liberar();
  botao.disabled = true;
  cfgRelatorio.hidden = false;
  const linhas = [];
  const escrever = (t) => { linhas.push(t); cfgRelatorio.textContent = linhas.join('\n'); };

  escrever(`Versão do robô: ${VERSAO}`);
  escrever(`Internet: ${navigator.onLine ? 'ligada ✔' : 'DESLIGADA ✖'}`);

  // 1) A IA
  const id = cfgProvedor.value;
  const chave = limparChave(cfgChave.value);
  const modelo = cfgModelo.value;
  escrever(`\nIA escolhida: ${PROVEDORES[id].nome}`);
  escrever(`Modelo: ${modelo || '(nenhum)'}`);
  if (!chave) {
    escrever('Chave: FALTANDO ✖ (cole a chave e toque em Salvar)');
  } else {
    escrever(`Chave: começa com ${chave.slice(0, 7)}… e tem ${chave.length} letras`);
    if (!chave.startsWith(PROVEDORES[id].prefixo)) {
      escrever(`✖ Deveria começar com "${PROVEDORES[id].prefixo}"`);
    }
    escrever('Perguntando "oi" para a IA...');
    try {
      const inicio = performance.now();
      const teste = new Cerebro(() => ({
        ...config,
        provedor: id,
        chaves: { ...config.chaves, [id]: chave },
        modelos: { ...config.modelos, [id]: modelo || config.modelos[id] },
      }));
      const r = await teste.conversar('Diga só: oi, estou funcionando.');
      const seg = ((performance.now() - inicio) / 1000).toFixed(1);
      escrever(`IA respondeu em ${seg}s ✔: "${r.texto}"`);
    } catch (e) {
      escrever(`IA: ✖ ${e.message || e}${e.detalhe ? `\n   (${e.detalhe})` : ''}`);
    }
  }

  // 2) A voz
  escrever(`\nVoz: ${voz.info()}`);
  escrever(`Falar as respostas: ${cfgFalar.checked ? 'ligado ✔' : 'DESLIGADO (marque a caixinha)'}`);
  if (voz.suportado) {
    escrever('Falando "teste de voz"... (aumente o volume de MÍDIA)');
    let comecou = false;
    await voz.falar('Teste de voz. Se você está me ouvindo, a voz funciona.', {
      aoComecar: () => { comecou = true; },
    });
    if (comecou) escrever('Voz: o celular começou a falar ✔');
    else escrever(`Voz: ✖ não saiu som${voz.ultimoErro ? ` (erro: ${voz.ultimoErro})` : ''}`);
  }

  // 3) Ouvido
  escrever(`\nEscuta: ${usandoLocal ? 'dentro do celular' : 'pelo Chrome'}${ouvido.suportado ? '' : ' — NÃO disponível neste navegador ✖'}`);
  if (usandoLocal) {
    try {
      escrever('Ligando o motor de voz... (na primeira vez baixa 32 MB)');
      await escuta.carregar();
      await escuta.abrir();
      escuta.definirNomes([config.nome]);
      escrever('Motor e microfone: ligados ✔');
      escrever(`Agora diga: "${config.nome}, que horas são?"`);
      const f = await new Promise((ok) => escuta.atender(ok, { aoSilencio: (ms) => { if (ms > 8000) ok(null); } }));
      const inicio = performance.now();
      if (!f) escrever('✖ Não ouvi nenhum som. O microfone pode estar tampado ou em uso.');
      else {
        escrever(`O celular entendeu: "${f.texto || '(nada)'}" ${depoisDoNome(f.texto, escuta.nomes) !== null ? '— ouvi meu nome ✔' : '— não ouvi meu nome ✖'}`);
        const t = await transcritor.entender(f, escuta.nomes);
        escrever(`Frase completa (${{ whisper: 'Whisper', comando: 'comando conhecido', ditado: 'ditado sem internet' }[t.origem]}, ${((performance.now() - inicio) / 1000).toFixed(1)}s): "${t.texto}"`);
      }
    } catch (e) { escrever('✖ ' + (e.message || e)); } finally { escuta.atender(null); }
  }
  escrever(`Precisa apertar 🎤? ${cfgChamarPeloNome.checked ? 'não, é só chamar ✔' : 'sim ("Chamar pelo nome" está desligado)'}`);

  // 3b) GPS
  try {
    const p = await local.onde();
    escrever(`\nGPS: ✔ precisão de ${Math.round(p.precisao)} m`);
  } catch (e) { escrever('\nGPS: ✖ ' + e.message); }
  escrever(`Localizador: ${local.localizadorLigado ? 'ligado' : 'desligado'}`);

  // 4) Corpo
  escrever(`\nCorpo (ESP32): ${!corpo.suportado ? 'este navegador não tem Bluetooth ✖' : corpo.conectado ? 'conectado ✔' + (distancia !== null ? ` (sensor: ${distancia} mm)` : '') : 'não conectado'}`);
  if (corpo.conectado) escrever(`Cartão SD do corpo: ${sdPronto ? 'pronto ✔' : 'não encontrado'}`);
  escrever(`Último backup no cartão: ${ultimoBackupSD() ? new Date(ultimoBackupSD()).toLocaleString('pt-BR') : 'nunca'}`);

  // 5) Memória
  escrever(`\nMemória: ${memoria.pessoas.length} pessoa(s) cadastrada(s)${memoria.temSenha ? ', com senha ✔' : ', sem senha ainda'}`);
  escrever(`Tamanho: ${memoria.tamanhoKB} KB · protegida contra limpeza do Android: ${await Memoria.protegerDoSistema() ? 'sim ✔' : 'ainda não (instale o app na tela inicial)'}`);
  if (memoria.recuperada) escrever('⚠ A memória estava estragada e voltei a cópia anterior.');
  escrever(`Falando agora: ${memoria.atual ? memoria.atual.nome : 'visitante (sem memória)'}`);

  // 6) Erros que aconteceram antes
  escrever('\nÚltimos erros:');
  escrever(errosRecentes.length ? errosRecentes.map((e) => '• ' + e).join('\n') : '• nenhum');
  escrever('\nTire um print desta tela e mande para o Claude.');
  botao.disabled = false;
});

document.getElementById('cfgNovaConversa').addEventListener('click', async () => {
  cerebro.limpar();
  resumirConversa();
  cfgStatus.textContent = 'Conversa apagada. O robô começou do zero.';
});


// ---------------------------------------------------------------------------
// 🧠 Quem está falando + memória de longo prazo
// ---------------------------------------------------------------------------
const botaoPessoa = document.getElementById('botaoPessoa');
const escolha = document.getElementById('escolha');
const listaEscolha = document.getElementById('listaEscolha');

const MINUTOS_PARA_RESUMIR = 5;   // depois de 5 minutos sem conversa, ele guarda um resumo
let conversaId = Date.now();
let timerResumo = null;

/** Pede um resumo da conversa e guarda na memória de quem estava falando */
async function resumirConversa() {
  clearTimeout(timerResumo);
  conversaId = Date.now();       // o que foi falado já está guardado; daqui para a frente é outra conversa
  await resumirPendentes();
}

/** Resume o que ficou guardado, inclusive conversas de quando não tinha internet */
const resumirPendentes = () => memoria.resumirPendentes((mensagens) => cerebro.resumir(mensagens), conversaId);
window.addEventListener('online', () => setTimeout(resumirPendentes, 5000));
setTimeout(resumirPendentes, 8000);
Memoria.protegerDoSistema();
memoria.aoFalhar = () => mostrarFala('Não consegui guardar na memória. O celular pode estar sem espaço.', true);
if (memoria.recuperada) setTimeout(() => mostrarFala('Minha memória tinha estragado, mas recuperei a cópia anterior.'), 1500);

function agendarResumo() {
  clearTimeout(timerResumo);
  timerResumo = setTimeout(async () => {
    cerebro.limpar();   // a próxima conversa começa nova (mas com a memória)
    await resumirConversa();
  }, MINUTOS_PARA_RESUMIR * 60 * 1000);
}

function atualizarBotaoPessoa() {
  botaoPessoa.hidden = memoria.pessoas.length === 0;
  const p = memoria.atual;
  botaoPessoa.textContent = p ? `${p.emoji} ${p.nome}` : '👤 Visitante';
}

/** Mostra os botões grandes "Quem está falando?" */
function abrirEscolha() {
  listaEscolha.innerHTML = '';
  const opcoes = [...memoria.pessoas, { id: null, emoji: '👤', nome: 'Visitante' }];
  for (const p of opcoes) {
    const b = document.createElement('button');
    b.type = 'button';
    if (p.id === memoria.pessoaAtual) b.classList.add('atual');
    const e = document.createElement('span');
    e.className = 'emoji';
    e.textContent = p.emoji;
    const n = document.createElement('span');
    n.textContent = p.nome;
    b.append(e, n);
    b.addEventListener('click', () => trocarPessoa(p.id));
    listaEscolha.appendChild(b);
  }
  escolha.hidden = false;
}

async function trocarPessoa(id) {
  escolha.hidden = true;
  if (id === memoria.pessoaAtual) return;
  cerebro.limpar();
  resumirConversa();         // guarda a conversa de quem estava antes, sem fazer ninguém esperar
  memoria.escolher(id);
  atualizarBotaoPessoa();
  const p = memoria.atual;
  const oi = p ? `Oi, ${p.nome}!` : 'Oi! Prazer em te conhecer.';
  mudarEmocao('feliz', false);
  mostrarFala(oi);
  voltarAoNeutroDepois(3);
  if (config.falarRespostas && voz.suportado) {
    await voz.falar(oi, { aoComecar: () => olhos.setFalando(true), aoTerminar: () => olhos.setFalando(false) });
  }
  avisarLembretes();
}

/** Se chegou a hora de algum lembrete de quem está falando, o robô avisa */
async function avisarLembretes() {
  if (ocupado || ouvido.ativo || voz.falando || !escolha.hidden) return;
  const vencidos = memoria.lembretesVencidos();
  if (!vencidos.length) return;
  memoria.marcarAvisados(vencidos);
  const nome = memoria.atual.nome;
  const texto = vencidos.length === 1
    ? `${nome}, você me pediu para lembrar: ${vencidos[0].texto}.`
    : `${nome}, tenho ${vencidos.length} lembretes para você: ${vencidos.map((l) => l.texto).join('; ')}.`;
  // Entra no histórico, para a IA saber que já avisou
  cerebro.historico.push({ role: 'user', content: '(o robô avisou os lembretes)' }, { role: 'assistant', content: '[surpreso] ' + texto });
  mudarEmocao('surpreso', false);
  olhos.piscar();
  mostrarFala('⏰ ' + texto);
  corpo.enviar('gesto', 'sim');
  if (config.falarRespostas && voz.suportado) {
    await voz.falar(texto, { aoComecar: () => olhos.setFalando(true), aoTerminar: () => olhos.setFalando(false) });
  }
  voltarAoNeutroDepois(4);
}
// Confere os lembretes a cada 30 segundos, enquanto o app está aberto
setInterval(avisarLembretes, 30 * 1000);

botaoPessoa.addEventListener('click', abrirEscolha);
escolha.addEventListener('click', (e) => { if (e.target === escolha) escolha.hidden = true; });
atualizarBotaoPessoa();

// ---------------- Painel da memória (com senha) ----------------
const painelMemoria = document.getElementById('painelMemoria');
const memTrancada = document.getElementById('memTrancada');
const memAberta = document.getElementById('memAberta');
const memTextoSenha = document.getElementById('memTextoSenha');
const memSenha = document.getElementById('memSenha');
const memSenha2 = document.getElementById('memSenha2');
const memRotuloSenha2 = document.getElementById('memRotuloSenha2');
const memEntrar = document.getElementById('memEntrar');
const memPessoas = document.getElementById('memPessoas');
const memStatus = document.getElementById('memStatus');
const memArquivo = document.getElementById('memArquivo');

// A senha fica guardada só enquanto o painel está aberto (para trancar o backup)
let senhaAberta = null;

function abrirMemoria() {
  senhaAberta = null;
  memSenha.value = '';
  memSenha2.value = '';
  memStatus.textContent = '';
  const criar = !memoria.temSenha;
  memTextoSenha.textContent = criar
    ? 'Crie uma senha só sua. Sem ela, ninguém vê, muda ou apaga a memória. Anote num lugar seguro: se esquecer, não tem como recuperar.'
    : 'Digite a senha da memória.';
  memRotuloSenha2.hidden = !criar;
  memEntrar.textContent = criar ? 'Criar senha' : 'Entrar';
  memTrancada.hidden = false;
  memAberta.hidden = true;
  painelMemoria.hidden = false;
}

function fecharMemoria() {
  painelMemoria.hidden = true;
  senhaAberta = null;
  memPessoas.innerHTML = '';
  atualizarBotaoPessoa();
}

memEntrar.addEventListener('click', async () => {
  const senha = memSenha.value;
  memEntrar.disabled = true;
  try {
    if (!memoria.temSenha) {
      if (senha.length < 8) { memTextoSenha.textContent = '⚠ Use pelo menos 8 caracteres. Três palavras juntas é fácil de lembrar.'; return; }
      if (senha !== memSenha2.value) { memTextoSenha.textContent = '⚠ As duas senhas não estão iguais.'; return; }
      await memoria.definirSenha(senha);
    } else if (!(await memoria.conferirSenha(senha))) {
      memTextoSenha.textContent = avisoSenhaErrada();
      memSenha.value = '';
      return;
    }
    senhaAberta = senha;
    memTrancada.hidden = true;
    memAberta.hidden = false;
    desenharPessoas();
    mostrarInfoCartao();
  } finally {
    memEntrar.disabled = false;
  }
});

const avisoSenhaErrada = () => (memoria.segundosDeEspera ? `⚠ Muitas tentativas. Espere ${memoria.segundosDeEspera} segundos.` : '⚠ Senha errada.');

// ---------------- Pedir a senha para abrir outra tela ----------------
const painelSenha = document.getElementById('painelSenha');
const senTexto = document.getElementById('senTexto');
const senCampo = document.getElementById('senCampo');
let fimDaSenha = null;

/** Devolve true se a pessoa acertou a senha (ou se ainda não existe senha) */
function pedirSenha(motivo) {
  if (!memoria.temSenha) return Promise.resolve(true);
  fimDaSenha?.(false);
  senTexto.textContent = motivo;
  senCampo.value = '';
  painelSenha.hidden = false;
  return new Promise((ok) => { fimDaSenha = (certa) => { painelSenha.hidden = true; senCampo.value = ''; fimDaSenha = null; ok(certa); }; });
}
document.getElementById('senForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (await memoria.conferirSenha(senCampo.value)) fimDaSenha?.(true);
  else { senTexto.textContent = avisoSenhaErrada(); senCampo.value = ''; }
});
document.getElementById('senCancelar').addEventListener('click', () => fimDaSenha?.(false));

/** Cria um item de lista com um ✖ para apagar */
function itemApagavel(texto, aoApagar) {
  const li = document.createElement('li');
  const span = document.createElement('span');
  span.textContent = texto;
  const x = document.createElement('button');
  x.type = 'button';
  x.textContent = '✖';
  x.setAttribute('aria-label', 'Apagar');
  x.addEventListener('click', aoApagar);
  li.append(span, x);
  return li;
}

function botao(texto, aoClicar, classe = '') {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = texto;
  if (classe) b.className = classe;
  b.addEventListener('click', aoClicar);
  return b;
}

/** Desenha um cartão para cada pessoa, com o que o robô lembra dela */
function desenharPessoas() {
  memPessoas.innerHTML = '';
  if (!memoria.pessoas.length) {
    const p = document.createElement('p');
    p.className = 'aviso';
    p.textContent = 'Ninguém cadastrado ainda. Toque em "Adicionar pessoa".';
    memPessoas.appendChild(p);
  }
  for (const p of memoria.pessoas) {
    const cartao = document.createElement('div');
    cartao.className = 'cartao-pessoa';

    // Emoji + nome
    const linha = document.createElement('div');
    linha.className = 'linha';
    const emoji = document.createElement('input');
    emoji.className = 'campo-emoji';
    emoji.value = p.emoji;
    emoji.maxLength = 4;
    const nome = document.createElement('input');
    nome.value = p.nome;
    nome.maxLength = 30;
    nome.placeholder = 'Como o robô chama';
    const salvar = botao('Salvar', () => {
      memoria.editarPessoa(p.id, { nome: nome.value, emoji: emoji.value });
      memStatus.textContent = `✔ ${nome.value} salvo.`;
    }, 'pequeno');
    salvar.style.flex = '0 0 auto';
    linha.append(emoji, nome, salvar);
    cartao.appendChild(linha);

    // O que ele lembra
    const notas = document.createElement('details');
    const s1 = document.createElement('summary');
    s1.textContent = `O que ele lembra (${p.notas.length})`;
    const ul1 = document.createElement('ul');
    p.notas.forEach((n, i) => ul1.appendChild(itemApagavel(n.texto, () => { memoria.apagarNota(p.id, i); desenharPessoas(); })));
    notas.append(s1, ul1);
    cartao.appendChild(notas);

    // Resumos das conversas
    const resumos = document.createElement('details');
    const s2 = document.createElement('summary');
    s2.textContent = `Conversas (${p.resumos.length})`;
    const ul2 = document.createElement('ul');
    p.resumos.forEach((r, i) => {
      const dia = new Date(r.data).toLocaleDateString('pt-BR');
      ul2.appendChild(itemApagavel(`${dia}: ${r.texto}`, () => { memoria.apagarResumo(p.id, i); desenharPessoas(); }));
    });
    resumos.append(s2, ul2);
    cartao.appendChild(resumos);

    // Lembretes
    const lembretes = document.createElement('details');
    const s3 = document.createElement('summary');
    const lista = p.lembretes || [];
    s3.textContent = `Lembretes (${lista.filter((l) => !l.feito).length} marcados)`;
    const ul3 = document.createElement('ul');
    lista.forEach((l, i) => {
      const [dia, hora] = l.quando.split(' ');
      const quando = dia.split('-').reverse().join('/') + (hora ? ' ' + hora : '');
      ul3.appendChild(itemApagavel(`${l.feito ? '✔' : '⏰'} ${quando}: ${l.texto}`, () => { memoria.apagarLembrete(p.id, i); desenharPessoas(); }));
    });
    lembretes.append(s3, ul3);
    cartao.appendChild(lembretes);

    // Apagar
    const linhaBotoes = document.createElement('div');
    linhaBotoes.className = 'botoes';
    linhaBotoes.append(
      botao('Esquecer tudo', () => {
        if (confirm(`Apagar tudo o que o robô lembra de ${p.nome}?`)) { memoria.esquecerTudo(p.id); desenharPessoas(); }
      }, 'perigo'),
      botao('Remover pessoa', () => {
        if (confirm(`Remover ${p.nome} e toda a memória dele(a)?`)) { memoria.removerPessoa(p.id); desenharPessoas(); }
      }, 'perigo'),
    );
    cartao.appendChild(linhaBotoes);
    memPessoas.appendChild(cartao);
  }
}

document.getElementById('memAdicionar').addEventListener('click', () => {
  memoria.adicionarPessoa('Nova pessoa', '🙂');
  desenharPessoas();
  const campos = memPessoas.querySelectorAll('.cartao-pessoa .linha input:not(.campo-emoji)');
  const ultimo = campos[campos.length - 1];
  if (ultimo) { ultimo.select(); ultimo.focus(); }
  memStatus.textContent = 'Troque o nome e o emoji e toque em Salvar.';
});

// Cópia de segurança trancada com a senha
document.getElementById('memExportar').addEventListener('click', async () => {
  if (!senhaAberta) return;
  memStatus.textContent = 'Trancando a cópia...';
  const conteudo = await memoria.exportar(senhaAberta);
  const dia = new Date().toISOString().slice(0, 10);
  const nome = `robo-memoria-${dia}.robo`;
  // No app instalado (PWA) o Android costuma ignorar o download direto.
  // Então primeiro tenta o menu "Compartilhar" (Drive, Arquivos, WhatsApp...) e só depois o download comum.
  try {
    const arquivo = new File([conteudo], nome, { type: 'application/octet-stream' });
    if (navigator.canShare && navigator.canShare({ files: [arquivo] })) {
      await navigator.share({ files: [arquivo], title: 'Cópia da memória do robô' });
      memStatus.textContent = `✔ Cópia enviada pelo menu (${nome}). Escolha "Arquivos"/"Drive" para guardar.`;
      return;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') { memStatus.textContent = 'Cópia cancelada.'; return; }
    // qualquer outro erro: cai para o download comum abaixo
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([conteudo], { type: 'application/octet-stream' }));
  link.download = nome;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  memStatus.textContent = `✔ Cópia salva em Downloads (${nome}). Se não aparecer, abra o robô pelo Chrome (não pelo ícone) e tente de novo.`;
});

document.getElementById('memImportar').addEventListener('click', () => memArquivo.click());
memArquivo.addEventListener('change', async () => {
  const arquivo = memArquivo.files[0];
  memArquivo.value = '';
  if (!arquivo) return;
  if (!confirm('Carregar esta cópia vai SUBSTITUIR a memória atual. Continuar?')) return;
  const texto = await arquivo.text();
  try {
    let n;
    try {
      n = await memoria.importar(texto, senhaAberta);
    } catch (e) {
      // A cópia pode ter sido trancada com outra senha
      if (!/Senha errada/.test(e.message)) throw e;
      const outra = prompt('Esta cópia tem outra senha. Digite a senha da cópia:');
      if (!outra) return;
      n = await memoria.importar(texto, outra);
    }
    cerebro.limpar();
    desenharPessoas();
    memStatus.textContent = `✔ Memória carregada (${n} pessoa(s)).`;
  } catch (e) {
    memStatus.textContent = '⚠ ' + e.message;
  }
});

const memInfoCartao = document.getElementById('memInfoCartao');
function mostrarInfoCartao() {
  const t = ultimoBackupSD();
  memInfoCartao.textContent = 'Último backup automático no cartão: ' + (t ? new Date(t).toLocaleString('pt-BR') : 'nunca') +
    (corpo.conectado ? (sdPronto ? ' · cartão pronto ✔' : ' · o corpo não achou o cartão') : ' · corpo desconectado');
}
document.getElementById('memCartao').addEventListener('click', async () => {
  memStatus.textContent = 'Guardando no cartão do corpo...';
  memStatus.textContent = await backupNoCartao({ manual: true });
  mostrarInfoCartao();
});

document.getElementById('memFechar1').addEventListener('click', fecharMemoria);
document.getElementById('memFechar2').addEventListener('click', fecharMemoria);
document.getElementById('cfgMemoria').addEventListener('click', () => { fecharPainel(); abrirMemoria(); });

// ---------------------------------------------------------------------------
// 💃 Dança: olhos pulando + musiquinha + cabeça do corpo (se estiver ligado)
// ---------------------------------------------------------------------------
let dancando = false;

async function dancar() {
  if (dancando) return;
  dancando = true;
  clearTimeout(timerVoltarNeutro);
  const segundos = tocarMusiquinha();
  corpo.enviar('gesto', 'danca');
  canvas.classList.add('dancando');
  mudarEmocao('feliz', false);
  // Os olhos olham de um lado para o outro no ritmo (um passo a cada 0,4 s)
  const passos = Math.round(segundos / 0.4);
  for (let i = 0; i < passos; i++) {
    olhos.olhar(i % 2 ? 0.9 : -0.9, i % 4 < 2 ? -0.3 : 0.2);
    if (i % 4 === 3) olhos.piscar();
    await new Promise((r) => setTimeout(r, 400));
  }
  canvas.classList.remove('dancando');
  mudarEmocao('surpreso', false);   // "tcharam!"
  olhos.olhar(0, -0.2);
  await new Promise((r) => setTimeout(r, 500));
  mudarEmocao('feliz', false);
  olhos.olharLivremente();
  dancando = false;
}

// ---------------------------------------------------------------------------
// 🤖 Corpo (ESP32 pelo Bluetooth)
// ---------------------------------------------------------------------------
const cfgCorpo = document.getElementById('cfgCorpo');
let distancia = null;   // última distância do sensor, em milímetros

/** Regras do corpo para a IA (só quando o corpo está ligado) */
function corpoParaIA() {
  const danca = '- Se pedirem para você dançar, coloque [gesto: danca] no final da resposta: você dança com música!';
  if (!corpo.conectado) return 'Dança:\n' + danca;
  const linhas = [
    'Seu corpo:',
    '- Agora você tem um corpo de verdade, com uma cabeça que mexe.',
    '- Quando combinar, coloque no final da resposta um gesto: [gesto: sim] (balança a cabeça dizendo sim),',
    '  [gesto: nao] (balança dizendo não) ou [gesto: danca] (dancinha). No máximo um gesto por resposta.',
    danca,
  ];
  if (distancia !== null) linhas.push(`- Seu sensor vê algo a ${Math.round(distancia / 10)} cm de você.`);
  return linhas.join('\n');
}

function atualizarBotaoCorpo() {
  cfgCorpo.textContent = corpo.conectado ? '🔌 Desconectar o corpo' : '🔗 Conectar o corpo (Bluetooth)';
}

corpo.aoMudar = (ligado) => {
  atualizarBotaoCorpo();
  if (!ligado) { distancia = null; sdPronto = false; mostrarFala('Perdi o contato com o meu corpo...'); }
};

// ---------------- Backup automático no cartão SD do corpo ----------------
const BACKUP_SD_CHAVE = 'robo.ultimoBackupSD';
const HORAS_ENTRE_BACKUPS = 20;   // uma vez por dia, mais ou menos
let sdPronto = false;             // o corpo avisou que tem cartão funcionando
let fazendoBackupSD = false;
let esperandoSD = null;           // espera o "sd:ok" do corpo

function ultimoBackupSD() {
  try { return Number(localStorage.getItem(BACKUP_SD_CHAVE) || 0); } catch (_) { return 0; }
}

/**
 * Manda a memória (trancada com a senha) para o cartão do corpo.
 * Sem "manual", só faz se o último backup tiver mais de 20 horas.
 * Devolve uma frase dizendo o que aconteceu.
 */
async function backupNoCartao({ manual = false } = {}) {
  if (fazendoBackupSD) return 'Já estou guardando...';
  if (!corpo.conectado) return 'O corpo não está conectado.';
  if (!sdPronto) return 'O corpo não encontrou o cartão SD.';
  if (!memoria.pessoas.length) return 'Ainda não tem memória para guardar.';
  if (!memoria.podeBackupAutomatico) return 'Abra 🧠 Família e memória com a senha uma vez, para liberar o backup automático.';
  if (!manual && (Date.now() - ultimoBackupSD()) < HORAS_ENTRE_BACKUPS * 3600 * 1000) return '';
  fazendoBackupSD = true;
  try {
    const texto = await memoria.exportarAutomatico();
    const d = new Date();
    const nome = `memoria-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.robo`;
    const confirmou = new Promise((ok, falhou) => { esperandoSD = { ok, falhou }; });
    await corpo.enviarArquivo(nome, texto);
    await Promise.race([
      confirmou,
      new Promise((_, falhou) => setTimeout(() => falhou(new Error('O corpo não confirmou a gravação.')), 15000)),
    ]);
    localStorage.setItem(BACKUP_SD_CHAVE, String(Date.now()));
    mostrarLegenda('💾 memória guardada no cartão');
    return `✔ Memória guardada no cartão (${nome}).`;
  } catch (e) {
    anotarErro('Cartão SD: ' + e.message);
    return '⚠ ' + e.message;
  } finally {
    fazendoBackupSD = false;
    esperandoSD = null;
  }
}
// Enquanto o corpo estiver ligado, confere de hora em hora se já é hora do backup do dia
setInterval(() => backupNoCartao(), 60 * 60 * 1000);

corpo.aoReceber = (msg) => {
  const partes = msg.split(':');
  const [nome, valor] = partes;
  if (nome === 'ola') {
    mudarEmocao('feliz', false);
    mostrarFala('Oba! Ganhei um corpo!');
    corpo.enviar('emocao', 'feliz');
    voltarAoNeutroDepois(3);
  } else if (nome === 'dist') {
    distancia = Number(valor);
  } else if (nome === 'perto') {
    // Alguém chegou perto: ele se surpreende (se não estiver ocupado)
    if (!ocupado && !ouvido.ativo && !voz.falando) {
      mudarEmocao('surpreso', false);
      olhos.piscar();
      voltarAoNeutroDepois(2);
    }
  } else if (nome === 'botao') {
    // Botão do corpo = falar com o robô
    comecarAOuvir();
  } else if (nome === 'sensor') {
    anotarErro('Corpo: sensor de distância ' + valor);
  } else if (nome === 'sd') {
    if (valor === 'pronto') {
      sdPronto = true;
      setTimeout(() => backupNoCartao(), 3000);   // logo que conecta, vê se precisa guardar
    } else if (valor === 'ausente') {
      sdPronto = false;
    } else if (valor === 'ok') {
      esperandoSD?.ok();
    } else if (valor === 'erro') {
      esperandoSD?.falhou(new Error('O cartão deu erro: ' + partes.slice(2).join(':')));
    }
  }
};

cfgCorpo.addEventListener('click', async () => {
  if (corpo.conectado) { corpo.desconectar(); return; }
  try {
    cfgStatus.textContent = 'Procurando o corpo...';
    await corpo.conectar();
    cfgStatus.textContent = corpo.avisoSeguranca ? '⚠ ' + corpo.avisoSeguranca : 'Corpo conectado ✔ 🔒';
  } catch (e) {
    // Fechar a lista sem escolher nada também cai aqui
    cfgStatus.textContent = /cancel/i.test(e.message) ? '' : '⚠ ' + (e.message || 'Não consegui conectar.');
  }
});

// ---------------------------------------------------------------------------
// 🗺 Mapa, lugares e localizador
// ---------------------------------------------------------------------------
const painelMapa = document.getElementById('painelMapa');
const mapaStatus = document.getElementById('mapaStatus');
const mapaLugares = document.getElementById('mapaLugares');
const locLigar = document.getElementById('locLigar');
const locStatus = document.getElementById('locStatus');
const locCodigo = document.getElementById('locCodigo');
let mapa = null;             // { mapa, camadaRobo, camadaLugares }
let mapaSeguir = true;

function desenharMapa(p) {
  if (painelMapa.hidden) return;
  if (!p) { mapaStatus.textContent = '⚠ ' + (local.erro || 'Sem sinal do GPS.'); return; }
  mapaStatus.textContent = `Precisão: ${Math.round(p.precisao)} m · ${new Date(p.em).toLocaleTimeString('pt-BR')}${navigator.onLine ? '' : ' · sem internet: só aparece o mapa já visto'}`;
  mapa.camadaRobo.clearLayers();
  L.circle([p.lat, p.lon], { radius: p.precisao, color: '#0a7d8c', weight: 1 }).addTo(mapa.camadaRobo);
  L.marker([p.lat, p.lon], { icon: iconeDoMapa('🤖') }).addTo(mapa.camadaRobo);
  if (mapaSeguir) mapa.mapa.setView([p.lat, p.lon], Math.max(mapa.mapa.getZoom(), 16));
}

function desenharLugares() {
  mapa.camadaLugares.clearLayers();
  mapaLugares.replaceChildren();
  for (const l of local.lugares) {
    const nome = document.createElement('b');
    nome.textContent = l.nome;                     // como texto, nunca como HTML
    L.marker([l.lat, l.lon], { icon: iconeDoMapa('🏠') }).bindPopup(nome).addTo(mapa.camadaLugares);
    mapaLugares.appendChild(itemApagavel('📌 ' + l.nome, () => { local.apagarLugar(l.nome); desenharLugares(); }));
  }
}

function abrirMapa() {
  painelMapa.hidden = false;
  mapaSeguir = true;
  locCodigo.hidden = true;
  if (!mapa) {
    mapa = criarMapa('mapa');
    mapa.mapa.on('dragstart', () => { mapaSeguir = false; });
  }
  mapa.mapa.invalidateSize();
  mapaStatus.textContent = 'Procurando o sinal do GPS...';
  desenharLugares();
  atualizarLocalizador();
  if (local.ultima) desenharMapa(local.ultima);
  local.usar('mapa');
}

function fecharMapa() {
  painelMapa.hidden = true;
  locCodigo.hidden = true;
  document.getElementById('locQR').replaceChildren();
  local.largar('mapa');
}

function atualizarLocalizador(texto) {
  locLigar.textContent = local.localizadorLigado ? '📍 Desligar o localizador' : '📍 Ligar o localizador';
  locStatus.textContent = texto || (local.localizadorLigado ? 'Localizador ligado.' : 'Desligado: a posição não sai deste celular.');
  document.getElementById('locMostrar').hidden = document.getElementById('locTrocar').hidden = !local.localizadorLigado;
  atualizarBotoes();
}

function mostrarCodigo() {
  const qr = qrcode(0, 'M');
  qr.addData(local.link);
  qr.make();
  const img = document.createElement('img');
  img.src = qr.createDataURL(6, 12);
  img.alt = 'Código QR para ver onde o robô está';
  document.getElementById('locQR').replaceChildren(img);
  locCodigo.hidden = false;
  locCodigo.scrollIntoView({ block: 'center' });
}

local.aoMudar = desenharMapa;
local.aoLocalizador = (t) => { atualizarLocalizador(t); if (t.startsWith('⚠')) anotarErro('Localizador: ' + t); };
local.aoTocarSom = async () => {
  mudarEmocao('surpreso', false);
  mostrarFala('Estou aqui!');
  for (let i = 0; i < 4; i++) { tocarMusiquinha(); await new Promise((r) => setTimeout(r, 4500)); }
  voltarAoNeutroDepois(2);
};

botaoMapa.addEventListener('click', abrirMapa);
document.getElementById('mapaFechar').addEventListener('click', fecharMapa);
document.getElementById('mapaCentro').addEventListener('click', () => { mapaSeguir = true; if (local.ultima) desenharMapa(local.ultima); });
document.getElementById('mapaSalvar').addEventListener('submit', async (e) => {
  e.preventDefault();
  const campo = document.getElementById('mapaNome');
  try {
    mapaStatus.textContent = 'Pegando a posição...';
    await local.salvarLugar(campo.value);
    mapaStatus.textContent = `✔ ${campo.value.trim()} salvo.`;
    campo.value = '';
    desenharLugares();
  } catch (erro) { mapaStatus.textContent = '⚠ ' + erro.message; }
});
locLigar.addEventListener('click', async () => {
  if (!(await pedirSenha('Digite a senha da memória para mexer no localizador.'))) return;
  if (local.localizadorLigado) { local.desligarLocalizador(); locCodigo.hidden = true; atualizarLocalizador(); return; }
  try {
    await local.ligarLocalizador();
    atualizarLocalizador('Localizador ligado. Agora leia o código com o SEU celular.');
    mostrarCodigo();
  } catch (e) { atualizarLocalizador('⚠ ' + e.message); }
});
document.getElementById('locMostrar').addEventListener('click', async () => {
  if (await pedirSenha('Quem lê o código consegue ver onde o robô está. Digite a senha da memória.')) mostrarCodigo();
});
document.getElementById('locTrocar').addEventListener('click', async () => {
  if (!(await pedirSenha('Digite a senha da memória para trocar o código.'))) return;
  await local.trocarSegredo();
  mostrarCodigo();
  atualizarLocalizador('Código novo. Os celulares que usavam o antigo não veem mais o robô.');
});
if (local.localizadorLigado) local.ligarLocalizador().catch((e) => anotarErro('Localizador: ' + e.message));

// ---------------------------------------------------------------------------
// Tela cheia + tela sempre ligada (só funciona depois de um toque do usuário)
// ---------------------------------------------------------------------------
let travaTela = null;

async function manterTelaLigada() {
  try {
    if ('wakeLock' in navigator) {
      travaTela = await navigator.wakeLock.request('screen');
    }
  } catch (e) {
    console.warn('Não consegui manter a tela ligada:', e);
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && travaTela !== null) {
    manterTelaLigada();
  }
});

async function entrarTelaCheia() {
  try {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    }
  } catch (e) {
    console.warn('Tela cheia não disponível:', e);
  }
}

// Primeiro toque em qualquer lugar: tela cheia e tela sempre ligada
let primeiroToque = true;
document.addEventListener('pointerdown', async () => {
  voz.liberar();   // destrava a voz do Chrome (precisa ser dentro de um toque)
  destravarSom();  // e o som da musiquinha da dança
  if (!primeiroToque) return;
  primeiroToque = false;
  dica.classList.add('oculta');
  // Se tem família cadastrada, pergunta quem está falando (depois do toque terminar)
  if (memoria.pessoas.length && !memoria.atual) setTimeout(() => {
    if (painel.hidden && painelMapa.hidden && painelSenha.hidden && painelMemoria.hidden) abrirEscolha();
  }, 400);
  await entrarTelaCheia();
  await manterTelaLigada();
}, { capture: true });

// ---------------------------------------------------------------------------
// Toques e movimentos: o robô sente carinho, abraço, cutucada e susto
//   toque rápido ........ feliz
//   arrastar devagar .... carinho (feliz; se continuar, fica com sono) e os olhos seguem o dedo
//   segurar ............. abraço (sono, olhos fechando)
//   vários toques ....... 3 = desconfiado, 5 ou mais = bravo ("Ei, para!")
//   pegar / balançar .... surpreso
// ---------------------------------------------------------------------------
const toque = { ativo: false, x0: 0, y0: 0, ultX: 0, ultY: 0, caminho: 0, inicio: 0, carinho: false, segurou: false, timerSegurar: null, toques: [] };
const ocupadoComEmocao = () => ocupado || dancando;

function reagir(emocao, segundos, frase) {
  mudarEmocao(emocao, false);
  voltarAoNeutroDepois(segundos);
  if (frase && config.falarRespostas) {
    voz.falar(frase, { aoComecar: () => olhos.setFalando(true), aoTerminar: () => olhos.setFalando(false) }).catch(() => {});
  }
}

function olharParaODedo(e) {
  const r = canvas.getBoundingClientRect();
  const x = ((e.clientX - r.left) / r.width) * 2 - 1;
  const y = ((e.clientY - r.top) / r.height) * 2 - 1;
  olhos.olhar(Math.max(-1, Math.min(1, x)), Math.max(-1, Math.min(1, y)));
}

canvas.addEventListener('pointerdown', (e) => {
  if (ocupadoComEmocao()) return;
  Object.assign(toque, { ativo: true, x0: e.clientX, y0: e.clientY, ultX: e.clientX, ultY: e.clientY, caminho: 0, inicio: performance.now(), carinho: false, segurou: false });
  olharParaODedo(e);
  clearTimeout(toque.timerSegurar);
  toque.timerSegurar = setTimeout(() => {
    // Segurou parado por quase 1 segundo = abraço
    if (toque.ativo && toque.caminho < 25 && !ocupadoComEmocao()) {
      toque.segurou = true;
      clearTimeout(timerVoltarNeutro);
      mudarEmocao('sono', false);
    }
  }, 900);
});

canvas.addEventListener('pointermove', (e) => {
  if (!toque.ativo || ocupadoComEmocao()) return;
  toque.caminho += Math.hypot(e.clientX - toque.ultX, e.clientY - toque.ultY);
  toque.ultX = e.clientX; toque.ultY = e.clientY;
  olharParaODedo(e);
  if (toque.caminho > 40 && !toque.segurou) {
    clearTimeout(timerVoltarNeutro);
    if (!toque.carinho) { toque.carinho = true; mudarEmocao('feliz', false); }
    else if (performance.now() - toque.inicio > 3500) mudarEmocao('sono', false);   // muito carinho = soninho
  }
});

function soltou() {
  if (!toque.ativo) return;
  toque.ativo = false;
  clearTimeout(toque.timerSegurar);
  if (ocupadoComEmocao()) return;
  const agora = performance.now();
  if (toque.segurou || toque.carinho) {
    // Depois do abraço ou do carinho, ele fica mais um pouquinho com a emoção e volta ao normal
    olhos.piscar();
    voltarAoNeutroDepois(toque.segurou ? 3 : 2.5);
    return;
  }
  // Toque rápido: conta quantos toques seguidos (janela de 2,5 segundos)
  toque.toques = toque.toques.filter((t) => agora - t < 2500);
  toque.toques.push(agora);
  const n = toque.toques.length;
  olhos.piscar();
  if (n >= 5) { reagir('bravo', 3, 'Ei, para!'); toque.toques = []; }
  else if (n >= 3) reagir('desconfiado', 2.5);
  else reagir('feliz', 2.5);
}
canvas.addEventListener('pointerup', soltou);
canvas.addEventListener('pointercancel', soltou);

// Sensores de movimento: pegar ou balançar o celular = susto
// (no Android/Chrome não pede permissão; onde pedir, o primeiro toque libera)
let ultimoSusto = 0;
function aoMexer(e) {
  if (ocupadoComEmocao() || toque.ativo) return;
  const a = e.acceleration;   // já sem a gravidade
  if (!a || a.x == null) return;
  const forca = Math.hypot(a.x, a.y, a.z);
  const agora = performance.now();
  if (forca > 14 && agora - ultimoSusto > 4000) {   // movimento brusco
    ultimoSusto = agora;
    olhos.piscar();
    reagir('surpreso', 2.5);
  }
}
function ligarSensores() {
  if (!('DeviceMotionEvent' in window)) return;
  if (typeof DeviceMotionEvent.requestPermission === 'function') {
    DeviceMotionEvent.requestPermission().then((r) => { if (r === 'granted') window.addEventListener('devicemotion', aoMexer); }).catch(() => {});
  } else {
    window.addEventListener('devicemotion', aoMexer);
  }
}
document.addEventListener('pointerdown', ligarSensores, { once: true });

// ---------------------------------------------------------------------------
// Teclado (para testar no PC): teclas 1 a 9 escolhem a emoção,
// setas fazem olhar, espaço pisca, 0 volta a olhar livremente.
// (Não funciona enquanto você está digitando na caixa de mensagem.)
// ---------------------------------------------------------------------------
window.addEventListener('keydown', (e) => {
  const alvo = e.target;
  if (alvo && (alvo.tagName === 'INPUT' || alvo.tagName === 'SELECT' || alvo.tagName === 'TEXTAREA')) return;
  const n = parseInt(e.key, 10);
  if (n >= 1 && n <= ordem.length) mudarEmocao(ordem[n - 1]);
  else if (e.key === '0') olhos.olharLivremente();
  else if (e.key === ' ') olhos.piscar();
  else if (e.key === 'ArrowLeft') olhos.olhar(-1, 0);
  else if (e.key === 'ArrowRight') olhos.olhar(1, 0);
  else if (e.key === 'ArrowUp') olhos.olhar(0, -1);
  else if (e.key === 'ArrowDown') olhos.olhar(0, 1);
});

// ---------------------------------------------------------------------------
// "Painel de controle" do robô, para as próximas etapas e para testes:
//   robo.emocao('feliz')   robo.olhar(1, 0)   robo.falar('Oi!')
// ---------------------------------------------------------------------------
window.robo = {
  emocao: (nome) => mudarEmocao(nome),
  olhar: (x, y) => olhos.olhar(x, y),
  olharLivre: () => olhos.olharLivremente(),
  piscar: () => olhos.piscar(),
  falar: (texto) => enviarMensagem(texto),
  ouvir: () => comecarAOuvir(),
  dizer: (texto) => voz.falar(texto, { aoComecar: () => olhos.setFalando(true), aoTerminar: () => olhos.setFalando(false) }),
  emocoes: ordem,
  corpo: (nome, valor) => corpo.enviar(nome, valor),
  dancar: () => dancar(),   // ex.: robo.corpo('gesto', 'danca')
};

// Se ainda não tem chave, avisa logo de cara
if (!config.chaves[config.provedor]) {
  setTimeout(() => mostrarFala('Oi! Toque na engrenagem ⚙ para colocar a chave da IA. Sem ela eu só sei o básico.'), 800);
}

// ---------------------------------------------------------------------------
// Aplicativo: liga o "ajudante" (sw.js) que deixa o robô ser instalado
// ---------------------------------------------------------------------------
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch((e) => anotarErro('App: ' + e.message));
  });
}
