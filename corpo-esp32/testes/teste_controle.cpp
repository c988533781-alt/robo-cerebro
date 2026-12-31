// Testa as regras de controle.h no computador, com um robô de mentira:
//   g++ -std=c++17 -Wall -o /tmp/teste corpo-esp32/testes/teste_controle.cpp && /tmp/teste
#include "../robo-corpo/controle.h"
#include <cstdio>
#include <cstdlib>
#include <string>
using namespace robo;

// O robô de mentira: imita os fios (corrente de parada, relé de tempo e os dois relés)
struct Bancada {
  Controle c; Ajustes a; Entradas e; Saidas s;
  uint32_t t = 0, soltouEm = 0; bool tempo = false;
  bool parar = false, maos = false, crianca = true, degrau = false, colouA = false, colouB = false, fusivel = false;
  bool celular = false; float kmh = 0, graus = 0;   // celular repetindo a ordem
  float pot = 1500; bool atuadorPreso = false;
  int erros = 0;
  Bancada() {
    a.chaoMm = 150; a.potEsq = 1200; a.potReto = 1500; a.potDir = 1800;
    e.bateriaV = 27; e.peitoMm = 8190; e.chaoMm = 150; e.peitoIdade = e.chaoIdade = 10;
  }
  void falha(const char *m) { if (erros++ < 5) printf("   FALHOU em %u ms: %s (%s/%s)\n", t, m, nomeEstado(c.estado), nomeMotivo(c.motivo)); }
  void passo() {
    t += 10;
    e.modoCrianca = crianca;
    e.punhos = crianca && maos && !parar;
    if (e.punhos) { tempo = true; soltouEm = t; } else if (t - soltouEm > 1200 || parar || !crianca) tempo = false;
    e.permissao = !parar && (crianca ? tempo : !degrau);
    if (celular && e.bluetooth) { e.ordemKmh = kmh; e.ordemGraus = graus; e.ordemIdade = 50; } else if (e.ordemIdade < 90000) e.ordemIdade += 10;
    bool A = colouA || (s.releA && e.permissao), B = colouB || (s.releB && e.permissao);
    e.saidaRele = A && B && !fusivel;
    if (!atuadorPreso && e.saidaRele) pot += s.direcao * 3;
    e.potMv = (int)pot;
    s = c.passo(e, a, t);
    // O que nunca pode acontecer
    float teto = crianca ? VEL_TETO_CRIANCA : VEL_TETO_SOZINHO;
    float d = fmaxf(s.motorDir, s.motorEsq);
    if (s.motorDir < 0 || s.motorEsq < 0) falha("marcha à ré");
    if (d > 1.0f) falha("PWM acima de 100%");
    if (d > 0 && !(s.releA && s.releB)) falha("motor ligado com relé solto");
    if (d * a.kmhA24V * e.bateriaV / 24 > teto + 0.01f) falha("passou da velocidade");
    semPerm = e.permissao ? 0 : semPerm + 1;
    if (semPerm > 2 && (s.releA || s.releB || d > 0)) falha("força sem a corrente de parada");
    semMao = (crianca && !e.punhos) ? semMao + 1 : 0;
    if (semMao > 118 && (s.releA || s.releB)) falha("relé fechado 1,2 s depois de soltar");
    if (c.falhaGrave() && (s.releA || s.releB)) falha("anda com relé colado");
  }
  int semPerm = 0, semMao = 0;
  void roda(int ms) { for (int i = 0; i < ms / 10; i++) passo(); }
  void confere(bool ok, const char *m) { if (!ok) falha(m); }
  void andarCrianca() { roda(500); maos = true; roda(3500); confere(c.estado == ANDANDO, "devia estar andando"); }
  void liberar() { e.bluetooth = true; roda(1300); e.botaoPeito = true; roda(2300); e.botaoPeito = false; roda(300); }
  void andarSozinho() { crianca = false; liberar(); celular = true; kmh = 0.5f; roda(3500); confere(c.estado == ANDANDO, "devia estar andando sozinho"); }
};

int total = 0, ruins = 0;
template <class F> void teste(const char *nome, F f) {
  Bancada b; f(b); total++; if (b.erros) ruins++;
  printf("%s %s\n", b.erros ? "✖" : "✔", nome);
}

int main() {
  teste("criança: parte em rampa e chega a 2 km/h", [](Bancada &b) {
    b.andarCrianca(); b.confere(fabsf(b.c.velocidade - 2) < 0.01f, "velocidade"); });
  teste("criança: soltar um punho para em até 1,1 s, sem tranco, e solta os relés", [](Bancada &b) {
    b.a.velCrianca = 3; b.andarCrianca(); b.maos = false; float antes = b.c.velocidade;
    for (int i = 0; i < 95; i++) { b.passo(); b.confere(antes - b.c.velocidade < 0.04f, "tranco"); antes = b.c.velocidade; }
    b.roda(150); b.confere(!b.s.releA && !b.s.releB, "relés"); });
  teste("ligar com os punhos já apertados não anda", [](Bancada &b) {
    b.maos = true; b.roda(5000); b.confere(b.c.estado == BLOQUEADO, "andou"); });
  teste("PARAR corta na hora, e soltar o PARAR não religa", [](Bancada &b) {
    b.andarCrianca(); b.parar = true; b.roda(30); b.confere(!b.s.releA && b.s.motorDir == 0, "não cortou");
    b.parar = false; b.roda(5000); b.confere(b.c.estado == BLOQUEADO, "religou");
    b.maos = false; b.roda(2000); b.maos = true; b.roda(3000); b.confere(b.c.estado == ANDANDO, "devia voltar"); });
  teste("apertar de novo durante a parada não religa", [](Bancada &b) {
    b.andarCrianca(); b.maos = false; b.roda(200); b.maos = true; b.roda(4000); b.confere(b.c.estado == BLOQUEADO, "religou"); });
  teste("relé A colado: percebe antes de andar", [](Bancada &b) {
    b.colouA = true; b.roda(500); b.maos = true; b.roda(3000); b.confere(b.c.falhaGrave(), "não percebeu"); });
  teste("relé B colado: percebe antes de andar", [](Bancada &b) {
    b.colouB = true; b.roda(500); b.maos = true; b.roda(3000); b.confere(b.c.falhaGrave(), "não percebeu"); });
  teste("os dois colados: percebe parado, e não esquece", [](Bancada &b) {
    b.colouA = b.colouB = true; b.roda(2500); b.confere(b.c.falhaGrave(), "não percebeu");
    b.colouA = b.colouB = false; b.maos = false; b.roda(3000); b.maos = true; b.roda(3000); b.confere(b.c.falhaGrave(), "esqueceu"); });
  teste("fusível aberto ou relé que não fecha: não anda", [](Bancada &b) {
    b.fusivel = true; b.roda(500); b.maos = true; b.roda(3000); b.confere(b.c.motivo == SEM_FORCA, "motivo"); });
  teste("some a força andando: corta", [](Bancada &b) {
    b.andarCrianca(); b.fusivel = true; b.roda(100); b.confere(b.c.estado == BLOQUEADO, "seguiu"); });
  teste("criança: chão some, para com calma", [](Bancada &b) {
    b.andarCrianca(); b.e.chaoMm = 8190; b.passo(); b.passo(); b.confere(b.c.estado == PARANDO, "devia parar suave");
    b.roda(1200); b.confere(b.c.estado == BLOQUEADO && b.c.motivo == CHAO, "não parou"); });
  teste("sensor de degrau calado: para", [](Bancada &b) {
    b.andarCrianca(); b.e.chaoIdade = 400; b.roda(1300); b.confere(b.c.estado == BLOQUEADO && b.c.motivo == SENSOR, "seguiu"); });
  teste("obstáculo a 35 cm: para, e não parte com menos de 60 cm", [](Bancada &b) {
    b.andarCrianca(); b.e.peitoMm = 350; b.roda(1300); b.confere(b.c.motivo == OBSTACULO, "seguiu");
    b.e.peitoMm = 500; b.maos = false; b.roda(2000); b.maos = true; b.roda(2000); b.confere(b.c.estado == BLOQUEADO, "partiu"); });
  teste("bateria: tranco curto não para, bateria fraca para", [](Bancada &b) {
    b.andarCrianca(); b.e.bateriaV = 24.5f; b.roda(1000); b.confere(b.c.estado == ANDANDO, "parou à toa");
    b.e.bateriaV = 27; b.roda(100); b.e.bateriaV = 24.8f; b.roda(3000); b.confere(b.c.motivo == BATERIA, "seguiu"); });
  teste("sem calibrar o chão, não anda", [](Bancada &b) {
    b.a.chaoMm = 0; b.roda(500); b.maos = true; b.roda(3000); b.confere(b.c.motivo == SEM_CALIBRAR, "andou"); });
  teste("virar a chave de modo andando: corta", [](Bancada &b) {
    b.andarCrianca(); b.crianca = false; b.roda(30); b.confere(!b.s.releA, "seguiu"); });
  teste("fio da chave de modo partido no modo CRIANÇA: não anda", [](Bancada &b) {
    b.a = b.a; Controle c; Entradas e = b.e; e.modoCrianca = false; e.punhos = e.permissao = e.bluetooth = true; e.ordemKmh = 1; e.ordemIdade = 0;
    bool andou = false; for (uint32_t t = 0; t < 8000; t += 10) { e.botaoPeito = t > 3000; andou |= c.passo(e, b.a, t).releA; }
    b.confere(!andou, "andou"); });
  teste("sozinho: só anda depois de 2 s no botão do peito", [](Bancada &b) {
    b.crianca = false; b.e.bluetooth = true; b.celular = true; b.kmh = 0.5f; b.roda(5000); b.confere(b.c.estado == BLOQUEADO, "andou sem liberar");
    b.celular = false; b.andarSozinho(); });
  teste("sozinho: ordens param de chegar, para em 0,8 s e segue liberado", [](Bancada &b) {
    b.andarSozinho(); b.celular = false; b.roda(800); b.confere(!b.s.releA && b.c.estado == PRONTO, "seguiu");
    b.celular = true; b.roda(2000); b.confere(b.c.estado == ANDANDO, "devia voltar"); });
  teste("sozinho: caiu o Bluetooth, para e precisa do botão", [](Bancada &b) {
    b.andarSozinho(); b.e.bluetooth = false; b.roda(700); b.confere(b.c.estado == BLOQUEADO, "seguiu");
    b.e.bluetooth = true; b.roda(5000); b.confere(b.c.estado == BLOQUEADO, "religou"); });
  teste("sozinho: alguém sobe no degrau, corta; desce, não religa", [](Bancada &b) {
    b.andarSozinho(); b.degrau = true; b.roda(30); b.confere(!b.s.releA, "seguiu");
    b.degrau = false; b.roda(5000); b.confere(b.c.estado == BLOQUEADO, "religou"); });
  teste("sozinho: obstáculo corta na hora, e só volta com ordem nova", [](Bancada &b) {
    b.andarSozinho(); b.e.peitoMm = 300; b.passo(); b.passo(); b.confere(!b.s.releA, "seguiu");
    b.e.peitoMm = 8190; b.roda(3000); b.confere(b.c.estado == PRONTO, "arrancou sozinho");
    b.celular = false; b.roda(600); b.celular = true; b.roda(2000); b.confere(b.c.estado == ANDANDO, "devia voltar"); });
  teste("sozinho: obstáculo que só pisca também exige ordem nova", [](Bancada &b) {
    b.andarSozinho(); b.e.peitoMm = 300; b.passo(); b.e.peitoMm = 8190; b.roda(3000); b.confere(b.c.estado == PRONTO, "arrancou sozinho"); });
  teste("sozinho: botão do peito emperrado não libera", [](Bancada &b) {
    b.crianca = false; b.e.bluetooth = true; b.e.botaoPeito = true; b.roda(9000); b.confere(b.c.estado == BLOQUEADO, "liberou"); });
  teste("sozinho: pedir 9 km/h dá no máximo 1", [](Bancada &b) {
    b.a.velSozinho = 5; b.andarSozinho(); b.kmh = 9; b.roda(4000); b.confere(b.c.velocidade <= 1.0f, "passou"); });
  teste("sozinho: liberado e esquecido trava em 2 minutos", [](Bancada &b) {
    b.crianca = false; b.liberar(); b.confere(b.c.estado == PRONTO, "não liberou"); b.roda(121000); b.confere(b.c.estado == BLOQUEADO, "ficou liberado"); });
  teste("direção travada: o atuador nunca se mexe", [](Bancada &b) {
    b.e.controleDir = 1; b.roda(500); b.maos = true; for (int i = 0; i < 400; i++) { b.passo(); b.confere(b.s.direcao == 0, "mexeu"); } });
  teste("direção liberada: vira 12 graus e volta ao meio ao soltar", [](Bancada &b) {
    b.a.direcaoLiberada = true; b.andarCrianca(); b.e.controleDir = 1; b.roda(2500);
    b.confere(fabsf(Controle::grausAgora(b.e, b.a) - 12) < 1.5f, "não virou"); b.confere(b.s.motorDir < b.s.motorEsq, "roda de dentro");
    b.e.controleDir = 0; b.roda(2500); b.confere(fabsf(Controle::grausAgora(b.e, b.a)) < 1.5f && b.c.estado == ANDANDO, "não voltou"); });
  teste("direção com potenciômetro ao contrário também funciona", [](Bancada &b) {
    b.a.potEsq = 1800; b.a.potDir = 1200; b.a.direcaoLiberada = true; b.andarCrianca(); b.e.controleDir = -1; b.roda(2500);
    b.confere(fabsf(Controle::grausAgora(b.e, b.a) + 12) < 1.5f, "não virou"); });
  teste("direção emperrada ou ligada ao contrário: para", [](Bancada &b) {
    b.a.direcaoLiberada = true; b.andarCrianca(); b.atuadorPreso = true; b.e.controleDir = 1; b.roda(2600); b.confere(b.c.motivo == DIRECAO, "seguiu emperrada");
    Bancada d; d.a.direcaoLiberada = d.a.direcaoInvertida = true; d.andarCrianca(); d.e.controleDir = 1; d.roda(2600); b.confere(d.c.motivo == DIRECAO, "seguiu invertida"); });
  teste("bagunça: 3000 passeios com tudo mudando ao acaso", [](Bancada &b) {
    srand(7); long andou = 0;
    for (int k = 0; k < 3000; k++) {
      Bancada x; x.crianca = rand() % 2; x.a.velCrianca = 0.5f + rand() % 30 / 10.0f; x.a.velSozinho = 0.2f + rand() % 20 / 10.0f;
      x.a.direcaoLiberada = rand() % 2; x.e.bluetooth = true;
      if (x.crianca) { x.roda(500); x.maos = true; } else { x.liberar(); x.celular = true; x.kmh = 0.8f; }
      for (int i = 0; i < 1500; i++) {
        if (rand() % 60 == 0) switch (rand() % 14) {
          case 0: x.maos = !x.maos; break; case 1: x.parar = !x.parar; break; case 2: x.degrau = !x.degrau; break;
          case 3: x.celular = !x.celular; break; case 4: x.kmh = rand() % 30 / 10.0f; break; case 5: x.graus = rand() % 60 - 30; break;
          case 6: x.e.peitoMm = rand() % 3 ? 8190 : 300; break; case 7: x.e.chaoMm = rand() % 4 ? 150 : 900; break;
          case 8: x.e.bateriaV = 23 + rand() % 7; break; case 9: x.e.controleDir = rand() % 3 - 1; break;
          case 10: if (rand() % 4 == 0) x.crianca = !x.crianca; break; case 11: x.e.botaoPeito = !x.e.botaoPeito; break;
          case 12: if (rand() % 10 == 0) x.colouA = true; break; case 13: x.e.bluetooth = !x.e.bluetooth; break; }
        x.passo(); andou += x.c.estado == ANDANDO;
      }
      b.erros += x.erros;
    }
    b.confere(andou > 100000, "quase não andou: o teste não vale"); });
  printf("\n%d testes, %d com falha\n", total, ruins);
  return ruins != 0;
}
