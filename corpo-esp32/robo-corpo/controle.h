/*
 * controle.h — As REGRAS de andar e parar do robô.
 *
 * Aqui não tem nada de Arduino de propósito: só contas e decisões.
 * Assim as regras podem ser testadas no computador (veja ../testes/teste_controle.cpp).
 *
 * A cada 10 ms o programa entrega as Entradas e recebe as Saidas.
 *
 * ATENÇÃO: isto é a SEGUNDA camada. A primeira são os fios: a corrente de parada,
 * os dois relés em série e o relé de tempo têm de cortar a força mesmo com este programa travado.
 */
#pragma once
#include <stdint.h>
#include <math.h>

namespace robo {

// ---------------------------------------------------------------------------
// Limites. Estes não mudam pelo cabo USB nem pelo celular.
// ---------------------------------------------------------------------------
constexpr float VEL_TETO_CRIANCA = 3.0f;   // km/h
constexpr float VEL_TETO_SOZINHO = 1.0f;   // km/h
constexpr float GRAUS_MAX = 12.0f;         // direção, para cada lado
constexpr float SEGUNDOS_ARRANQUE = 2.0f;  // de parado até a velocidade máxima do modo
constexpr float FREIO_KMH_S = 3.0f;        // 3 km/h até parar = 1 segundo
constexpr uint32_t MS_PARADA_MAX = 1100;   // antes de 1,2 s, que é quando o relé de tempo corta
constexpr int DIST_PARA_MM = 400;          // algo mais perto que isto: para
constexpr int DIST_LIVRE_MM = 600;         // só volta a andar com este espaço
constexpr int FOLGA_CHAO_MM = 50;          // chão mais fundo que o normal + isto: é degrau
constexpr uint32_t MS_SENSOR_VELHO = 250;  // sensor calado por mais que isto: não confia
constexpr uint32_t MS_ORDEM_VELHA = 400;   // o celular tem de repetir a ordem sem parar
constexpr float BAT_PARA_V = 25.0f;
constexpr float BAT_VOLTA_V = 26.0f;
constexpr uint32_t MS_ARMADO_MAX = 120000; // SOZINHO liberado e sem uso: trava de novo
constexpr float ENTRE_EIXOS_MM = 680.0f;
constexpr float BITOLA_MM = 520.0f;        // aproximada: meça entre os meios dos pneus de trás

enum Estado : uint8_t { BLOQUEADO, PRONTO, TESTANDO, ANDANDO, PARANDO };
enum Motivo : uint8_t {
  NENHUM, LIGOU, SOLTOU, PARADA, MUDOU_MODO, BLUETOOTH, SEM_ORDEM, CHAO, OBSTACULO, BATERIA,
  SENSOR, SEM_CALIBRAR, SEM_USO, SEM_FORCA, DIRECAO, FIO_MODO, RELE_COLADO
};

inline const char *nomeEstado(Estado e) {
  static const char *n[] = {"bloqueado", "pronto", "testando", "andando", "parando"};
  return n[e];
}
inline const char *nomeMotivo(Motivo m) {
  static const char *n[] = {"nenhum", "ligou", "soltou", "parada", "mudou_modo", "bluetooth", "sem_ordem", "chao",
                            "obstaculo", "bateria", "sensor", "sem_calibrar", "sem_uso", "sem_forca", "direcao",
                            "fio_modo", "rele_colado"};
  return n[m];
}

// ---------------------------------------------------------------------------
// Ajustes que você faz pelo cabo USB (ficam guardados na placa)
// ---------------------------------------------------------------------------
struct Ajustes {
  float velCrianca = 2.0f;       // comece devagar; o teto é 3 km/h
  float velSozinho = 0.5f;       // o teto é 1 km/h
  float kmhA24V = 2.94f;         // velocidade com 24 V no motor: 60 rpm em roda de 260 mm. MEÇA!
  int chaoMm = 0;                // distância do sensor de degrau ao chão (0 = falta calibrar)
  bool direcaoLiberada = false;  // só depois de calibrar, testar e LEVANTAR o pino
  bool direcaoInvertida = false;
  int potEsq = 0, potReto = 0, potDir = 0;   // leitura (mV) a -12, 0 e +12 graus
};

struct Entradas {
  bool modoCrianca = false;    // GPIO 47
  bool permissao = false;      // GPIO 39: as bobinas têm tensão (corrente de parada fechada)
  bool punhos = false;         // GPIO 38: dois punhos + ANDAR do adulto
  bool saidaRele = false;      // GPIO 46: há 24 V depois dos dois relés
  float bateriaV = 0;
  int peitoMm = 0;             // 8190 = nada à vista
  uint32_t peitoIdade = 99999; // ms desde a última leitura
  int chaoMm = 0;
  uint32_t chaoIdade = 99999;
  int controleDir = 0;         // -1 esquerda, 0 reto, +1 direita (botões do adulto)
  int potMv = 0;               // posição do atuador da direção
  bool botaoPeito = false;
  bool bluetooth = false;
  float ordemKmh = 0;          // última ordem do celular
  float ordemGraus = 0;
  uint32_t ordemIdade = 99999;
};

struct Saidas {
  bool releA = false, releB = false;
  float motorDir = 0, motorEsq = 0;   // 0 a 1. Nunca negativo: não existe marcha à ré.
  float direcao = 0;                  // -1 a 1. Positivo = leitura do potenciômetro sobe.
};

class Controle {
 public:
  Estado estado = BLOQUEADO;
  Motivo motivo = LIGOU;
  float velocidade = 0;     // km/h pedida aos motores agora

  bool falhaGrave() const { return motivo == RELE_COLADO; }   // só sai desligando a chave geral
  bool armadoSozinho() const { return !modoAtual && estado != BLOQUEADO; }

  Saidas passo(const Entradas &e, const Ajustes &a, uint32_t agora) {
    if (!comecou) { comecou = true; modoAtual = e.modoCrianca; mudar(BLOQUEADO, LIGOU, agora); ultimo = agora; }
    float dt = (agora - ultimo) / 1000.0f;
    if (dt > 0.05f) dt = 0.05f;
    ultimo = agora;

    // Tira o "tremido" dos contatos. Desligar vale em 20 ms; ligar precisa de 50 ms firmes.
    permissao = filtrar(e.permissao, contPermissao, permissao);
    punhos = filtrar(e.punhos, contPunhos, punhos);

    // Bateria: espera 1,5 s abaixo do limite, para não parar por causa de um tranco
    if (e.bateriaV >= BAT_PARA_V) bateriaBoaEm = agora;
    if (agora - bateriaBoaEm > 1500) bateriaFraca = true;
    if (e.bateriaV >= BAT_VOLTA_V) bateriaFraca = false;

    if (!e.botaoPeito) { botaoDesde = agora; botaoSoltou = true; }
    if (e.ordemIdade > MS_ORDEM_VELHA || e.ordemKmh <= 0) ordemParouUmaVez = true;

    if (e.modoCrianca != modoAtual) {
      modoAtual = e.modoCrianca;
      cortar(MUDOU_MODO, agora);
    }
    // Os punhos só têm tensão no modo CRIANÇA. Se aparecem no SOZINHO, um fio está errado.
    if (!modoAtual && e.punhos) { if (++contFio > 5) cortar(FIO_MODO, agora); } else contFio = 0;

    Saidas s;
    switch (estado) {
      case BLOQUEADO: bloqueado(e, a, agora); break;
      case PRONTO:    pronto(e, a, agora); break;
      case TESTANDO:  testando(e, s, agora); break;
      case ANDANDO:   andando(e, a, s, agora, dt); break;
      case PARANDO:   parando(e, a, s, agora, dt); break;
    }
    if (estado == BLOQUEADO || estado == PRONTO) { s = Saidas(); velocidade = 0; }
    return s;
  }

 private:
  bool comecou = false, modoAtual = false;
  bool permissao = false, punhos = false;
  int contPermissao = 0, contPunhos = 0, contFio = 0;
  uint32_t ultimo = 0, desde = 0, soltoDesde = 0, permissaoDesde = 0;
  uint32_t bateriaBoaEm = 0, botaoDesde = 0, forcaEm = 0;
  bool bateriaFraca = false, botaoSoltou = false, ordemParouUmaVez = false;
  int fase = 0;
  Motivo motivoParada = NENHUM;
  bool ficaPronto = false;
  float erroAntes = 0; uint32_t erroEm = 0; bool vigiandoDirecao = false;

  static bool filtrar(bool novo, int &cont, bool atual) {
    if (novo == atual) { cont = 0; return atual; }
    cont++;
    if (cont >= (novo ? 5 : 2)) { cont = 0; return novo; }
    return atual;
  }

  void mudar(Estado novo, Motivo m, uint32_t agora) {
    if (motivo != RELE_COLADO) motivo = m;    // relé colado não se esquece
    estado = novo;
    desde = agora;
    soltoDesde = permissaoDesde = agora;
    botaoSoltou = false;
    vigiandoDirecao = false;
  }
  /** Tira a força agora: os relés abrem e os freios travam */
  void cortar(Motivo m, uint32_t agora) { velocidade = 0; mudar(BLOQUEADO, m, agora); }

  /** O que impede de andar agora? */
  Motivo impedimento(const Entradas &e, const Ajustes &a, bool partindo) const {
    if (a.chaoMm <= 0) return SEM_CALIBRAR;
    if (bateriaFraca || e.bateriaV < BAT_PARA_V - 5) return BATERIA;
    if (e.peitoIdade > MS_SENSOR_VELHO || e.chaoIdade > MS_SENSOR_VELHO) return SENSOR;
    if (e.chaoMm > a.chaoMm + FOLGA_CHAO_MM) return CHAO;
    if (e.peitoMm < (partindo ? DIST_LIVRE_MM : DIST_PARA_MM)) return OBSTACULO;
    if (partindo && e.bateriaV < BAT_PARA_V) return BATERIA;
    return NENHUM;
  }

  void bloqueado(const Entradas &e, const Ajustes &a, uint32_t agora) {
    // Relés soltos há 1,5 s e ainda há 24 V na saída: os dois colaram
    if (agora - desde > 1500 && e.saidaRele) motivo = RELE_COLADO;
    if (motivo == RELE_COLADO) return;

    if (modoAtual) {
      // Tem de soltar tudo antes de poder apertar de novo
      if (punhos || permissao) soltoDesde = agora;
      if (agora - soltoDesde > 300) mudar(PRONTO, motivo, agora);
    } else {
      // SOZINHO: um adulto segura o botão do peito por 2 segundos para liberar
      if (!permissao || !e.bluetooth || !ordemParada(e)) permissaoDesde = agora;
      if (!botaoSoltou || agora - permissaoDesde < 1000) { botaoDesde = agora; return; }
      if (agora - botaoDesde < 2000) return;
      Motivo m = impedimento(e, a, false);
      if (m != NENHUM && m != OBSTACULO) { mudar(BLOQUEADO, m, agora); return; }   // quem aperta está na frente
      mudar(PRONTO, NENHUM, agora);
      ordemParouUmaVez = false;
    }
  }

  static bool ordemParada(const Entradas &e) { return e.ordemIdade > MS_ORDEM_VELHA || e.ordemKmh <= 0; }

  void pronto(const Entradas &e, const Ajustes &a, uint32_t agora) {
    if (e.saidaRele && agora - desde > 1500) { cortar(RELE_COLADO, agora); return; }
    if (modoAtual) {
      if (!(punhos && permissao)) return;
    } else {
      if (!permissao)   { cortar(PARADA, agora); return; }
      if (!e.bluetooth) { cortar(BLUETOOTH, agora); return; }
      if (agora - desde > MS_ARMADO_MAX) { cortar(SEM_USO, agora); return; }
      if (ordemParada(e) || !ordemParouUmaVez) return;
    }
    Motivo m = impedimento(e, a, true);
    if (m != NENHUM) {
      if (!modoAtual && m == OBSTACULO) { motivo = m; ordemParouUmaVez = false; return; }  // espera uma ordem nova
      cortar(m, agora);
      return;
    }
    if (e.saidaRele) return;     // ainda descarregando: espera
    fase = 0;
    mudar(TESTANDO, NENHUM, agora);
  }

  /** Antes de cada partida, fecha um relé de cada vez: não pode aparecer 24 V. Depois fecha os dois. */
  void testando(const Entradas &e, Saidas &s, uint32_t agora) {
    if (!permissao) { cortar(PARADA, agora); return; }
    if (modoAtual && !punhos) { cortar(SOLTOU, agora); return; }
    if (!modoAtual && !e.bluetooth) { cortar(BLUETOOTH, agora); return; }
    uint32_t t = agora - desde;
    if (fase < 4 && e.saidaRele) { cortar(RELE_COLADO, agora); return; }
    switch (fase) {
      case 0: s.releA = true; if (t > 120) proxima(agora); break;
      case 1: if (t > 60) proxima(agora); break;
      case 2: s.releB = true; if (t > 120) proxima(agora); break;
      case 3: if (t > 60) proxima(agora); break;
      case 4:
        s.releA = s.releB = true;
        if (e.saidaRele) proxima(agora);
        else if (t > 250) cortar(SEM_FORCA, agora);     // um relé não fechou, ou fusível
        break;
      default:                                          // dá tempo de o freio soltar
        s.releA = s.releB = true;
        if (!e.saidaRele) { cortar(SEM_FORCA, agora); return; }
        if (t > 250) { mudar(ANDANDO, NENHUM, agora); forcaEm = agora; }
    }
    if (estado == BLOQUEADO) s = Saidas();
  }
  void proxima(uint32_t agora) { fase++; desde = agora; }

  void parar(Motivo m, bool volta, uint32_t agora) {
    motivoParada = m; ficaPronto = volta;
    mudar(PARANDO, m, agora);
  }

  /** Coisas que cortam na hora, andando ou parando. Devolve true se cortou. */
  bool corteImediato(const Entradas &e, uint32_t agora) {
    if (e.saidaRele) forcaEm = agora;
    if (!permissao) { cortar(PARADA, agora); return true; }
    if (agora - forcaEm > 50) { cortar(SEM_FORCA, agora); return true; }
    return false;
  }

  void andando(const Entradas &e, const Ajustes &a, Saidas &s, uint32_t agora, float dt) {
    if (corteImediato(e, agora)) return;
    Motivo m = impedimento(e, a, false);
    float alvo, teto, graus;
    if (modoAtual) {
      if (!punhos) { parar(SOLTOU, false, agora); saidaMotores(e, a, s, 0); return; }
      if (m != NENHUM) { parar(m, false, agora); saidaMotores(e, a, s, 0); return; }   // com criança, sempre suave
      teto = limitar(a.velCrianca, 0, VEL_TETO_CRIANCA);
      alvo = teto;
      graus = e.controleDir * GRAUS_MAX;
    } else {
      if (m == OBSTACULO) { mudar(PRONTO, m, agora); ordemParouUmaVez = false; return; }   // corta já, sem ninguém em cima
      if (m == BATERIA) { parar(m, false, agora); return saidaMotores(e, a, s, 0); }
      if (m != NENHUM) { cortar(m, agora); return; }
      if (!e.bluetooth) { parar(BLUETOOTH, false, agora); return saidaMotores(e, a, s, 0); }
      if (ordemParada(e)) { parar(SEM_ORDEM, true, agora); return saidaMotores(e, a, s, 0); }
      teto = limitar(a.velSozinho, 0, VEL_TETO_SOZINHO);
      alvo = limitar(e.ordemKmh, 0, teto);
      graus = limitar(e.ordemGraus, -GRAUS_MAX, GRAUS_MAX);
    }
    if (velocidade < alvo) velocidade = fminf(alvo, velocidade + teto / SEGUNDOS_ARRANQUE * dt);
    else                   velocidade = fmaxf(alvo, velocidade - FREIO_KMH_S * dt);
    if (!moverDirecao(e, a, s, graus, agora)) {
      if (modoAtual) parar(DIRECAO, false, agora); else { cortar(DIRECAO, agora); s = Saidas(); return; }
    }
    saidaMotores(e, a, s, a.direcaoLiberada ? grausAgora(e, a) : 0);
  }

  void parando(const Entradas &e, const Ajustes &a, Saidas &s, uint32_t agora, float dt) {
    if (corteImediato(e, agora)) return;
    velocidade = fmaxf(0, velocidade - FREIO_KMH_S * dt);
    if (velocidade <= 0 || agora - desde > MS_PARADA_MAX) {
      velocidade = 0;
      mudar(ficaPronto ? PRONTO : BLOQUEADO, motivoParada, agora);
      return;
    }
    saidaMotores(e, a, s, a.direcaoLiberada ? grausAgora(e, a) : 0);
  }

  void saidaMotores(const Entradas &e, const Ajustes &a, Saidas &s, float graus) {
    s.releA = s.releB = true;
    // Com a bateria cheia o motor gira mais: desconta isso
    float bat = fmaxf(e.bateriaV, 20.0f);
    float base = velocidade / fmaxf(a.kmhA24V, 1.0f) * 24.0f / bat;
    // Na curva, a roda de dentro anda menos
    float dif = BITOLA_MM / 2 * tanf(graus * 0.0174533f) / ENTRE_EIXOS_MM;
    float maior = 1 + fabsf(dif);
    s.motorDir = limitar(base * (1 - dif) / maior, 0, 1);
    s.motorEsq = limitar(base * (1 + dif) / maior, 0, 1);
  }

 public:
  static bool direcaoCalibrada(const Ajustes &a) {
    int d = a.potDir - a.potReto, q = a.potReto - a.potEsq;
    return abs(d) > 60 && abs(q) > 60 && ((d > 0) == (q > 0));
  }
  static float grausAgora(const Entradas &e, const Ajustes &a) {
    if (!direcaoCalibrada(a)) return 0;
    float r = e.potMv - a.potReto, d = a.potDir - a.potReto, q = a.potReto - a.potEsq;
    bool praDireita = (r > 0) == (d > 0);
    return limitar(GRAUS_MAX * r / (praDireita ? d : q), -30, 30);
  }

 private:
  /** Leva as rodas até o ângulo pedido. Devolve false se a direção não obedece. */
  bool moverDirecao(const Entradas &e, const Ajustes &a, Saidas &s, float graus, uint32_t agora) {
    if (!a.direcaoLiberada) return true;          // pino embaixo: nem tenta
    if (!direcaoCalibrada(a) || e.potMv < 80 || e.potMv > 3050) return false;
    float erro = graus - grausAgora(e, a);
    if (fabsf(erro) < 0.8f) { vigiandoDirecao = false; return true; }
    // Tem de chegar mais perto a cada segundo
    if (!vigiandoDirecao || erro * erroAntes < 0 || fabsf(erro) < fabsf(erroAntes) - 1.0f) {
      vigiandoDirecao = true; erroAntes = erro; erroEm = agora;
    } else if (agora - erroEm > 1000) return false;
    else if (fabsf(erro) > fabsf(erroAntes) + 2.0f && graus == grausPedidos) return false;   // indo para o lado errado
    if (graus != grausPedidos) { erroAntes = erro; erroEm = agora; }
    grausPedidos = graus;
    float forca = limitar(fabsf(erro) / 4.0f, 0.35f, 1.0f);
    bool sobe = (erro > 0) == (a.potDir > a.potEsq);
    s.direcao = (sobe != a.direcaoInvertida) ? forca : -forca;
    return true;
  }
  float grausPedidos = 0;

  static float limitar(float v, float a, float b) { return v < a ? a : (v > b ? b : v); }
};

}  // namespace robo
