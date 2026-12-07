/*
 * danca.js — A musiquinha da dança, feita na hora pelo próprio celular.
 *
 * Não usa nenhum arquivo de música: o "Web Audio" do navegador gera as notas,
 * como os videogames antigos (som de 8 bits). A melodia é original do robô.
 */

let somDoRobo = null;   // o "aparelho de som" do navegador

/** Liga o som. O Chrome só deixa depois de um toque na tela, então chame dentro de um toque. */
function destravarSom() {
  try {
    if (!somDoRobo) somDoRobo = new (window.AudioContext || window.webkitAudioContext)();
    if (somDoRobo.state === 'suspended') somDoRobo.resume();
  } catch (_) { /* sem som neste aparelho: a dança acontece sem música */ }
}

// Frequência de cada nota (em Hz)
const NOTAS = {
  G3: 196.0, C4: 261.6, D4: 293.7, E4: 329.6, F4: 349.2, G4: 392.0, A4: 440.0,
  C5: 523.3, D5: 587.3, E5: 659.3, F5: 698.5, G5: 784.0, A5: 880.0,
};

// A melodia: [nota, quantos "tempinhos" ela dura]. Um tempinho = 0,2 segundo.
const MELODIA = [
  ['C5', 1], ['E5', 1], ['G5', 1], ['E5', 1],
  ['F5', 1], ['A5', 1], ['G5', 1], ['E5', 1],
  ['D5', 1], ['F5', 1], ['E5', 1], ['C5', 1],
  ['G4', 1], ['C5', 1], ['E5', 1], ['C5', 2],
];
// O "pum-pum" do baixo, uma nota a cada 2 tempinhos
const BAIXO = ['C4', 'C4', 'F4', 'F4', 'D4', 'G3', 'C4', 'C4', 'C4'];
const TEMPINHO = 0.2;

/** Quanto tempo a música dura, em segundos */
const DURACAO_MUSICA = MELODIA.reduce((soma, [, t]) => soma + t, 0) * TEMPINHO;

/** Toca uma nota: tipo de onda, frequência, começo, duração e volume */
function nota(tipo, freq, inicio, duracao, volume) {
  const osc = somDoRobo.createOscillator();
  const vol = somDoRobo.createGain();
  osc.type = tipo;
  osc.frequency.value = freq;
  // Começa e termina suave, para não dar "estalo"
  vol.gain.setValueAtTime(0, inicio);
  vol.gain.linearRampToValueAtTime(volume, inicio + 0.01);
  vol.gain.exponentialRampToValueAtTime(0.0001, inicio + duracao * 0.95);
  osc.connect(vol).connect(somDoRobo.destination);
  osc.start(inicio);
  osc.stop(inicio + duracao);
}

/** Toca a musiquinha da dança. Devolve quantos segundos ela dura. */
function tocarMusiquinha() {
  if (!somDoRobo || somDoRobo.state !== 'running') return DURACAO_MUSICA;
  let t = somDoRobo.currentTime + 0.05;
  const comeco = t;
  for (const [n, tempos] of MELODIA) {
    nota('square', NOTAS[n], t, tempos * TEMPINHO, 0.08);
    t += tempos * TEMPINHO;
  }
  BAIXO.forEach((n, i) => nota('triangle', NOTAS[n], comeco + i * 2 * TEMPINHO, TEMPINHO * 1.5, 0.18));
  return DURACAO_MUSICA;
}
