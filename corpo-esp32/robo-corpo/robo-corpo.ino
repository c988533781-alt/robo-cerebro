/*
 * robo-corpo.ino — O CORPO do robô (ESP32-S3).
 *
 * O celular é o cérebro: ele ouve, pensa, lembra e fala.
 * Este programa é o corpo: ele recebe ordens do celular pelo Bluetooth (BLE)
 * e conta para o celular o que os sentidos perceberam.
 *
 * Peças (todas da lista de compras):
 *   - ESP32-S3 DevKitC-1 N16R8
 *   - Sensor de distância VL53L0X  (opcional: sem ele, o resto funciona)
 *   - 3 LEDs + 3 resistores de 220 Ω (vermelho, verde, azul)
 *   - 1 botão 6x6 mm
 *   - Servo SG90 (opcional: a "cabeça")
 *   - Módulo micro SD + cartão (opcional: guarda o backup da memória todo dia)
 *   - Robô com rodas: 3 drivers (PWM + DIR), 2 relés em série, atuador da direção,
 *     2º sensor VL53L0X (degrau) e os fios de aviso da corrente de parada
 *   As ligações estão no arquivo LIGACOES.md, uma pasta acima.
 *
 * As regras de andar e parar estão em controle.h, e rodam numa tarefa própria a cada 10 ms.
 * Nada neste programa substitui o PARAR, os relés e o relé de tempo ligados por fio.
 *
 * Conversa com o celular (mensagens de texto curtas):
 *   Celular → ESP32:   "emocao:feliz"  "falando:1"  "gesto:sim"  "cabeca:90"  "led:1"  "ping"
 *                      "andar:<km/h x 100>:<graus>"  (só no modo SOZINHO; repetir a cada 100 ms)  "parar"
 *   ESP32 → celular:   "ola"  "dist:350"  "perto"  "longe"  "botao"  "pong"  "sensor:ausente"
 *                      "estado:<estado>:<modo>:<motivo>"  "bateria:<volts>"
 *                      "sd:pronto"  "sd:ausente"  "sd:ok:<arquivo>"  "sd:erro:<motivo>"
 *   Arquivos (backup) chegam por outro canal, em pedaços: "I<nome>", "D<pedaço>", "F<tamanho>".
 *   O backup já chega TRANCADO (criptografado) pelo celular: o ESP32 só guarda, não consegue ler.
 *
 * Precisa de: placa "ESP32S3 Dev Module" (pacote esp32 da Espressif, versão 3.x)
 *             e a biblioteca "VL53L0X" da Pololu.
 */

#include <Wire.h>
#include <SPI.h>
#include <SD.h>
#include <VL53L0X.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLE2902.h>
#include <Preferences.h>
#include <mbedtls/md.h>
#include <esp_task_wdt.h>
#include "controle.h"

// ---------------------------------------------------------------------------
// Pinos (veja LIGACOES.md). Os pinos 26 a 37 são da memória da placa: não use!
// ---------------------------------------------------------------------------
const int PINO_SDA = 8;         // sensor de distância (I2C)
const int PINO_SCL = 9;
const int PINO_LED_VERMELHO = 4;
const int PINO_LED_VERDE = 5;
const int PINO_LED_AZUL = 6;
const int PINO_BOTAO = 7;       // o outro lado do botão vai no GND
const int PINO_SERVO = 10;      // fio laranja do servo
const int PINO_SD_SCK = 12;     // módulo micro SD (SPI)
const int PINO_SD_MISO = 13;
const int PINO_SD_MOSI = 11;
const int PINO_SD_CS = 14;

const int PINO_BATERIA = 1;     // 100 k / 10 k
const int PINO_POT_DIRECAO = 2; // potenciômetro do atuador, alimentado em 3V3
const int PINO_CONTROLE_DIR = 3;// botões ESQUERDA e DIREITA do adulto
const int PINO_PWM_DIR = 15, PINO_SENTIDO_DIR = 16;   // roda direita
const int PINO_PWM_ESQ = 17, PINO_SENTIDO_ESQ = 18;   // roda esquerda
const int PINO_PWM_VOLANTE = 41, PINO_SENTIDO_VOLANTE = 42;
const int PINO_RELE_A = 21;
const int PINO_RELE_B = 48;     // é também o LED colorido da placa: NUNCA use rgbLedWrite()!
const int PINO_PUNHOS = 38;     // disparo do relé de tempo (dois punhos + ANDAR)
const int PINO_PERMISSAO = 39;  // tensão nas bobinas dos relés
const int PINO_XSHUT_CHAO = 40; // desliga o sensor de degrau para trocar o endereço do outro
const int PINO_SAIDA_RELE = 46; // 24 V depois dos dois relés
const int PINO_MODO = 47;       // fechado no GND = CRIANÇA

const int SENTIDO_FRENTE = HIGH;   // nível do DIR para andar para a frente
const int BITS_PWM = 10, FREQ_PWM = 20000;
// Canais fixos: o servo (50 Hz) não pode dividir o temporizador com os motores (20 kHz)
const int CANAL_SERVO = 0, CANAL_DIR = 2, CANAL_ESQ = 3, CANAL_VOLANTE = 4;

// ---------------------------------------------------------------------------
// Bluetooth: os "endereços" que o celular procura (iguais aos do js/corpo.js)
// ---------------------------------------------------------------------------
#define NOME_BLUETOOTH  "Robo-Corpo"
#define UUID_SERVICO    "6e1a0001-7b3c-4d2a-9f10-526f626f0001"
#define UUID_COMANDO    "6e1a0002-7b3c-4d2a-9f10-526f626f0001"   // celular escreve aqui
#define UUID_ESTADO     "6e1a0003-7b3c-4d2a-9f10-526f626f0001"   // ESP32 avisa por aqui
#define UUID_ARQUIVO    "6e1a0004-7b3c-4d2a-9f10-526f626f0001"   // backup chega por aqui

BLECharacteristic *caracEstado = nullptr;
bool conectado = false;

// 🔒 Só o celular da família manda no corpo.
// O celular prova que sabe um segredo (guardado aqui e nele) respondendo a um desafio que muda sempre.
// Para cadastrar um celular: LIGUE o robô segurando o botão do peito. Vale por 2 minutos.
Preferences guardados;
volatile bool autenticado = false;
uint8_t segredo[32];
bool temSegredo = false;
char desafio[33] = "";                  // 16 bytes em hexadecimal
char authPendente[80];                  // mensagem de entrada esperando o loop
volatile bool temAuth = false;
unsigned long conectouEm = 0;
unsigned long cadastroAte = 0;          // 0 = cadastro fechado
uint16_t idConexao = 0;
bool estavaConectado = false;
bool anunciou = false;

// Comandos chegam pelo Bluetooth "em outra linha de execução";
// guardamos aqui e tratamos com calma dentro do loop().
char comandoPendente[64] = "";
volatile bool temComando = false;
portMUX_TYPE travaComando = portMUX_INITIALIZER_UNLOCKED;

// ---------------------------------------------------------------------------
// Cartão SD (backup da memória)
// ---------------------------------------------------------------------------
bool temSD = false;
const char *PASTA_BACKUP = "/robo";
const char *ARQUIVO_TEMP = "/robo/recebendo.tmp";
const int MAX_BACKUPS = 30;        // guarda os últimos 30 dias; os mais velhos são apagados
File arquivoAberto;
String nomeRecebendo = "";
size_t bytesRecebidos = 0;
String respostaSD = "";            // o loop() manda o resultado para o celular
volatile bool temRespostaSD = false;

// ---------------------------------------------------------------------------
// Sentidos
// ---------------------------------------------------------------------------
VL53L0X sensor;          // peito
VL53L0X sensorChao;      // embaixo do nariz, olhando para o chão
bool temSensor = false, temSensorChao = false;
const uint8_t ENDERECO_PEITO = 0x30;
// Escritos só pela tarefa dos sensores
volatile int peitoMm = 0, chaoMm = 0;
volatile uint32_t peitoEm = 0, chaoEm = 0;
volatile bool peitoLeu = false, chaoLeu = false;
const int DIST_PERTO_MM = 400;   // mais perto que 40 cm = "tem alguém aqui"
const int DIST_LONGE_MM = 600;   // mais longe que 60 cm = "foi embora" (a folga evita ficar piscando)
bool alguemPerto = false;
int ultimaDistEnviada = -1;
unsigned long ultimoEnvioDist = 0;

bool botaoAntes = HIGH;
unsigned long ultimoToqueBotao = 0;

// ---------------------------------------------------------------------------
// Andar e parar
// ---------------------------------------------------------------------------
robo::Controle controle;               // só a tarefa de controle mexe nele
robo::Ajustes ajustes;                 // protegidos por travaControle
robo::Entradas ultimasEntradas;        // cópia para mostrar no Serial
volatile uint8_t estadoAgora = robo::BLOQUEADO, motivoAgora = robo::LIGOU;
volatile bool modoCriancaAgora = true, armadoAgora = false, falhaAgora = false;
volatile float velocidadeAgora = 0;
portMUX_TYPE travaControle = portMUX_INITIALIZER_UNLOCKED;

// Última ordem de andar do celular
float ordemKmh = 0, ordemGraus = 0;
uint32_t ordemEm = 0;
bool temOrdem = false;

// ---------------------------------------------------------------------------
// Servo (a cabeça) — controlado direto pelo PWM do ESP32, sem biblioteca extra
// ---------------------------------------------------------------------------
int anguloCabeca = 90;

void moverCabeca(int angulo) {
  angulo = constrain(angulo, 0, 180);
  anguloCabeca = angulo;
  // Servo: pulso de 0,5 ms (0°) a 2,5 ms (180°), a cada 20 ms (50 Hz)
  // Com 14 bits de resolução, 20 ms = 16384 "pedacinhos"
  int micros = map(angulo, 0, 180, 500, 2500);
  ledcWrite(PINO_SERVO, (uint32_t)micros * 16384 / 20000);
}

// ---------------------------------------------------------------------------
// Luzes: cada emoção tem uma cor
// ---------------------------------------------------------------------------
volatile bool ledR = false, ledG = false, ledB = false;
void corLeds(bool r, bool g, bool b) { ledR = r; ledG = g; ledB = b; }

/** Avisos de segurança passam na frente da emoção. Chamada pela tarefa de controle. */
bool cadastroAberto();
void acenderLeds(uint32_t agora) {
  bool pisca = (agora / 250) % 2;
  bool r = ledR, g = ledG, b = ledB;
  if (falhaAgora)       { r = pisca; g = b = false; }   // vermelho piscando = relé colado, não usar
  else if (armadoAgora) { g = pisca; r = b = false; }   // verde piscando = pode sair andando sozinho
  if (!falhaAgora && !armadoAgora && cadastroAberto()) { b = pisca; r = g = false; }   // azul piscando = cadastro
  digitalWrite(PINO_LED_VERMELHO, r);
  digitalWrite(PINO_LED_VERDE, g);
  digitalWrite(PINO_LED_AZUL, b);
}

void corDaEmocao(const String &e) {
  if (e == "feliz")            corLeds(0, 1, 0);   // verde
  else if (e == "triste")      corLeds(0, 0, 1);   // azul
  else if (e == "bravo")       corLeds(1, 0, 0);   // vermelho
  else if (e == "surpreso")    corLeds(1, 1, 0);   // vermelho + verde
  else if (e == "pensando")    corLeds(0, 1, 1);   // verde + azul
  else if (e == "ouvindo")     corLeds(1, 0, 1);   // vermelho + azul
  else if (e == "sono")        corLeds(0, 0, 0);   // apagado
  else                         corLeds(0, 0, 0);   // neutro e o resto
}

// O LED colorido da placa fica no GPIO 48, que agora liga o relé B dos motores.
// Por isso ele não é mais usado: acendê-lo daria pulsos no relé.

// ---------------------------------------------------------------------------
// Gestos com a cabeça
// ---------------------------------------------------------------------------
void fazerGesto(const String &g) {
  int centro = 90;
  if (g == "sim") {                 // balança para cima e para baixo (se a cabeça estiver de lado, vira "aceno")
    for (int i = 0; i < 2; i++) { moverCabeca(centro - 25); delay(220); moverCabeca(centro + 25); delay(220); }
  } else if (g == "nao") {          // balança de um lado para o outro
    for (int i = 0; i < 3; i++) { moverCabeca(centro - 35); delay(180); moverCabeca(centro + 35); delay(180); }
  } else if (g == "danca") {
    for (int i = 0; i < 4; i++) {
      moverCabeca(40);  corLeds(1, 0, 0); delay(250);
      moverCabeca(140); corLeds(0, 1, 0); delay(250);
    }
    corLeds(0, 0, 0);
  }
  moverCabeca(centro);
}

// ---------------------------------------------------------------------------
// Enviar uma mensagem para o celular
// ---------------------------------------------------------------------------
void enviarCru(const String &msg) {
  if (!conectado || !caracEstado) return;
  caracEstado->setValue((uint8_t *)msg.c_str(), msg.length());
  caracEstado->notify();
}

/** Só conta as coisas para um celular que já provou quem é */
void avisar(const String &msg) {
  Serial.println("→ celular: " + msg);
  if (autenticado) enviarCru(msg);
}

// ---------------------------------------------------------------------------
// 🔒 Conferir quem é o celular
//   celular → "auth:oi"            corpo → "auth:desafio:<32 hex>" ou "auth:cadastro" ou "auth:fechado"
//   celular → "auth:resp:<64 hex>" corpo → "auth:ok" ou desconecta     (HMAC-SHA256 do desafio)
//   celular → "auth:novo:<64 hex>" corpo → "auth:ok"                   (só com o cadastro aberto)
// ---------------------------------------------------------------------------
bool lerHex(const char *t, uint8_t *saida, size_t n) {
  if (strlen(t) != n * 2) return false;
  for (size_t i = 0; i < n * 2; i++) if (!isxdigit((unsigned char)t[i])) return false;
  for (size_t i = 0; i < n; i++) {
    char par[3] = {t[i * 2], t[i * 2 + 1], 0};
    saida[i] = strtoul(par, NULL, 16);
  }
  return true;
}

bool cadastroAberto() { return cadastroAte != 0 && (long)(cadastroAte - millis()) > 0; }

void tratarAuth(const char *t) {
  if (strcmp(t, "oi") == 0) {
    if (cadastroAberto()) { enviarCru("auth:cadastro"); return; }
    if (!temSegredo) { enviarCru("auth:fechado"); return; }
    uint8_t sorteio[16];
    esp_fill_random(sorteio, sizeof(sorteio));
    for (int i = 0; i < 16; i++) sprintf(desafio + i * 2, "%02x", sorteio[i]);
    enviarCru(String("auth:desafio:") + desafio);
  } else if (strncmp(t, "resp:", 5) == 0) {
    uint8_t veio[32], certo[32];
    bool ok = temSegredo && desafio[0] && lerHex(t + 5, veio, 32) &&
              mbedtls_md_hmac(mbedtls_md_info_from_type(MBEDTLS_MD_SHA256), segredo, 32,
                              (const uint8_t *)desafio, 32, certo) == 0;
    desafio[0] = 0;                     // cada desafio vale uma vez só
    uint8_t dif = ok ? 0 : 1;
    if (ok) for (int i = 0; i < 32; i++) dif |= veio[i] ^ certo[i];
    if (dif == 0) { autenticado = true; enviarCru("auth:ok"); }
    else { enviarCru("auth:errado"); delay(1000); BLEDevice::getServer()->disconnect(idConexao); }
  } else if (strncmp(t, "novo:", 5) == 0 && cadastroAberto() && lerHex(t + 5, segredo, 32)) {
    guardados.putBytes("segredo", segredo, 32);
    temSegredo = true;
    cadastroAte = 0;
    autenticado = true;
    Serial.println("Celular cadastrado. Os outros não entram mais.");
    enviarCru("auth:ok");
  }
}

// ---------------------------------------------------------------------------
// O que fazer com cada ordem do celular
// ---------------------------------------------------------------------------
void tratarComando(String cmd) {
  cmd.trim();
  Serial.println("← celular: " + cmd);
  int sep = cmd.indexOf(':');
  String nome = sep >= 0 ? cmd.substring(0, sep) : cmd;
  String valor = sep >= 0 ? cmd.substring(sep + 1) : "";

  if (nome == "ping")          avisar("pong");
  else if (nome == "emocao")   corDaEmocao(valor);
  else if (nome == "falando")  { }   // antes acendia o LED da placa (veja a nota do GPIO 48)
  else if (nome == "gesto")    fazerGesto(valor);
  else if (nome == "cabeca")   moverCabeca(valor.toInt());
  else if (nome == "led")      corLeds(valor == "1", valor == "1", valor == "1");
  else                         avisar("desconhecido:" + nome);
}

// ---------------------------------------------------------------------------
// "Escutadores" do Bluetooth
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Recebendo o backup em pedaços (roda dentro do Bluetooth: tem que ser rápido)
// ---------------------------------------------------------------------------
void avisarSD(const String &msg) {
  respostaSD = msg;
  temRespostaSD = true;
}

/** Apaga os backups mais velhos, deixando só os últimos MAX_BACKUPS */
void limparBackupsAntigos() {
  // Os nomes têm a data (memoria-AAAA-MM-DD.robo), então ordem alfabética = ordem de data
  String nomes[60];
  int n = 0;
  File pasta = SD.open(PASTA_BACKUP);
  if (!pasta) return;
  File f = pasta.openNextFile();
  while (f && n < 60) {
    String nome = String(f.name());
    if (nome.startsWith("memoria-") && nome.endsWith(".robo")) nomes[n++] = nome;
    f.close();
    f = pasta.openNextFile();
  }
  pasta.close();
  // Ordena (poucos arquivos: o jeito simples serve)
  for (int i = 0; i < n; i++)
    for (int j = i + 1; j < n; j++)
      if (nomes[j] < nomes[i]) { String t = nomes[i]; nomes[i] = nomes[j]; nomes[j] = t; }
  for (int i = 0; i < n - MAX_BACKUPS; i++) SD.remove(String(PASTA_BACKUP) + "/" + nomes[i]);
}

void receberPedaco(const uint8_t *dados, size_t tamanho) {
  if (tamanho < 1) return;
  char tipo = (char)dados[0];
  const uint8_t *resto = dados + 1;
  size_t n = tamanho - 1;

  if (!temSD) { if (tipo == 'I') avisarSD("sd:erro:sem cartao"); return; }

  if (tipo == 'I') {                       // começo: o nome do arquivo
    nomeRecebendo = "";
    for (size_t i = 0; i < n; i++) {
      char c = (char)resto[i];
      // Só letras, números, ponto e traço (segurança: nada de "../")
      if (isalnum(c) || c == '.' || c == '-') nomeRecebendo += c;
    }
    if (!nomeRecebendo.endsWith(".robo")) nomeRecebendo = "memoria.robo";
    if (arquivoAberto) arquivoAberto.close();
    arquivoAberto = SD.open(ARQUIVO_TEMP, FILE_WRITE);
    bytesRecebidos = 0;
    if (!arquivoAberto) avisarSD("sd:erro:nao abriu o arquivo");
  } else if (tipo == 'D') {                // um pedaço
    if (arquivoAberto) bytesRecebidos += arquivoAberto.write(resto, n);
  } else if (tipo == 'F') {                // fim: confere o tamanho
    if (!arquivoAberto) return;
    arquivoAberto.close();
    String esperado = "";
    for (size_t i = 0; i < n; i++) esperado += (char)resto[i];
    if ((size_t)esperado.toInt() != bytesRecebidos) {
      SD.remove(ARQUIVO_TEMP);
      avisarSD("sd:erro:faltaram pedacos");
      return;
    }
    String destino = String(PASTA_BACKUP) + "/" + nomeRecebendo;
    SD.remove(destino);                    // o backup do mesmo dia é substituído
    if (SD.rename(ARQUIVO_TEMP, destino)) {
      limparBackupsAntigos();
      avisarSD("sd:ok:" + nomeRecebendo);
    } else {
      avisarSD("sd:erro:nao renomeou");
    }
  }
}

class QuandoChegaArquivo : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *c) override {
    if (!autenticado) return;
    receberPedaco(c->getData(), c->getLength());
  }
};

class QuandoConecta : public BLEServerCallbacks {
  void onConnect(BLEServer *s) override {
    autenticado = false;
    desafio[0] = 0;
    idConexao = s->getConnId();
    conectouEm = millis();
    conectado = true;
  }
  void onDisconnect(BLEServer *s) override { autenticado = false; conectado = false; }
};

/** "andar:50:-5" = 0,5 km/h, 5 graus à esquerda. "parar" = parar. */
bool ordemDeAndar(const char *t) {
  int vel = 0, graus = 0;
  if (strcmp(t, "parar") != 0) {
    if (strncmp(t, "andar:", 6) != 0) return false;
    if (sscanf(t + 6, "%d:%d", &vel, &graus) < 1) vel = graus = 0;
  }
  portENTER_CRITICAL(&travaControle);
  ordemKmh = constrain(vel, 0, 100) / 100.0f;
  ordemGraus = constrain(graus, -12, 12);
  ordemEm = millis();
  temOrdem = true;
  portEXIT_CRITICAL(&travaControle);
  return true;
}

class QuandoChegaComando : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *c) override {
    auto v = c->getValue();             // funciona nas versões novas e antigas
    if (strncmp(v.c_str(), "auth:", 5) == 0) {
      if (temAuth) return;
      strncpy(authPendente, v.c_str() + 5, sizeof(authPendente) - 1);
      authPendente[sizeof(authPendente) - 1] = 0;
      temAuth = true;
      return;
    }
    if (!autenticado) return;              // desconhecido não manda em nada
    if (ordemDeAndar(v.c_str())) return;   // urgente: não espera a fila
    portENTER_CRITICAL(&travaComando);
    strncpy(comandoPendente, v.c_str(), sizeof(comandoPendente) - 1);
    comandoPendente[sizeof(comandoPendente) - 1] = '\0';
    temComando = true;
    portEXIT_CRITICAL(&travaComando);
  }
};

void ligarBluetooth() {
  BLEDevice::init(NOME_BLUETOOTH);
  BLEDevice::setMTU(247);               // as mensagens de segurança têm até 74 letras
  BLEServer *servidor = BLEDevice::createServer();
  servidor->setCallbacks(new QuandoConecta());

  BLEService *servico = servidor->createService(UUID_SERVICO);
  BLECharacteristic *caracComando = servico->createCharacteristic(
      UUID_COMANDO, BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR);
  caracComando->setCallbacks(new QuandoChegaComando());

  caracEstado = servico->createCharacteristic(
      UUID_ESTADO, BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_NOTIFY);
  caracEstado->addDescriptor(new BLE2902());

  BLECharacteristic *caracArquivo = servico->createCharacteristic(
      UUID_ARQUIVO, BLECharacteristic::PROPERTY_WRITE);
  caracArquivo->setCallbacks(new QuandoChegaArquivo());

  servico->start();
  BLEAdvertising *anuncio = BLEDevice::getAdvertising();
  anuncio->addServiceUUID(UUID_SERVICO);
  anuncio->setScanResponse(true);
  BLEDevice::startAdvertising();
  Serial.println("Bluetooth ligado. Procurando o celular...");
}

// ---------------------------------------------------------------------------
// Os dois sensores de distância dividem os mesmos fios, então o do peito muda de endereço
// ---------------------------------------------------------------------------
bool respondeI2C(uint8_t endereco) {
  Wire.beginTransmission(endereco);
  return Wire.endTransmission() == 0;
}

void ligarSensores() {
  // O módulo tem seu próprio resistor no XSHUT: ou puxamos para o GND, ou soltamos
  pinMode(PINO_XSHUT_CHAO, OUTPUT_OPEN_DRAIN);
  digitalWrite(PINO_XSHUT_CHAO, LOW);       // o do chão dorme
  Wire.begin(PINO_SDA, PINO_SCL, 400000);
  Wire.setTimeOut(20);
  delay(10);

  sensor.setTimeout(100);
  // Se só o ESP32 reiniciou, o do peito ainda está no endereço novo
  if (respondeI2C(ENDERECO_PEITO)) sensor.setAddress(ENDERECO_PEITO);
  temSensor = sensor.init();
  if (temSensor) sensor.setAddress(ENDERECO_PEITO);

  digitalWrite(PINO_XSHUT_CHAO, HIGH);      // acorda o do chão, no endereço de fábrica
  delay(10);
  sensorChao.setTimeout(100);
  temSensorChao = sensorChao.init();

  if (temSensor) sensor.startContinuous(50);          // medem sozinhos a cada 50 ms
  if (temSensorChao) sensorChao.startContinuous(50);
  Serial.println(temSensor ? "Sensor do peito: ok" : "Sensor do peito: NÃO encontrado. O robô não anda sem ele.");
  Serial.println(temSensorChao ? "Sensor de degrau: ok" : "Sensor de degrau: NÃO encontrado. O robô não anda sem ele.");
}

void tarefaSensores(void *) {
  auto ler = [](VL53L0X &s, volatile int &mm, volatile uint32_t &em, volatile bool &leu) {
    uint8_t pronto = s.readReg(VL53L0X::RESULT_INTERRUPT_STATUS);
    if (s.last_status != 0 || (pronto & 0x07) == 0) return;   // sem resposta ou sem medida nova
    uint16_t v = s.readRangeContinuousMillimeters();
    if (s.timeoutOccurred() || s.last_status != 0 || v == 0 || v == 65535) return;
    mm = v;
    em = millis();
    leu = true;
  };
  for (;;) {
    if (temSensor) ler(sensor, peitoMm, peitoEm, peitoLeu);
    if (temSensorChao) ler(sensorChao, chaoMm, chaoEm, chaoLeu);
    vTaskDelay(pdMS_TO_TICKS(10));
  }
}

// ---------------------------------------------------------------------------
// A tarefa que manda nos motores: a cada 10 ms, com prioridade sobre todo o resto
// ---------------------------------------------------------------------------
int lerControleDirecao() {
  int mv = analogReadMilliVolts(PINO_CONTROLE_DIR);
  if (mv < 400) return -1;                  // ESQUERDA: direto no GND
  if (mv > 1100 && mv < 2200) return 1;     // DIREITA: metade da tensão
  return 0;                                 // nada apertado, ou leitura estranha: reto
}

void tarefaControle(void *) {
  esp_task_wdt_add(NULL);
  float bateria = analogReadMilliVolts(PINO_BATERIA) * 11 / 1000.0f;
  TickType_t relogio = xTaskGetTickCount();
  for (;;) {
    uint32_t agora = millis();
    robo::Entradas e;
    robo::Ajustes a;
    e.modoCrianca = digitalRead(PINO_MODO) == LOW;
    e.permissao = digitalRead(PINO_PERMISSAO);
    e.punhos = digitalRead(PINO_PUNHOS);
    e.saidaRele = digitalRead(PINO_SAIDA_RELE);
    bateria += (analogReadMilliVolts(PINO_BATERIA) * 11 / 1000.0f - bateria) * 0.05f;
    e.bateriaV = bateria;
    e.potMv = analogReadMilliVolts(PINO_POT_DIRECAO);
    e.controleDir = lerControleDirecao();
    e.botaoPeito = digitalRead(PINO_BOTAO) == LOW;
    e.bluetooth = autenticado;
    // Lê a hora antes do valor; millis() de novo depois, para a conta nunca dar negativa
    if (peitoLeu) { uint32_t em = peitoEm; e.peitoMm = peitoMm; e.peitoIdade = millis() - em; }
    if (chaoLeu)  { uint32_t em = chaoEm;  e.chaoMm = chaoMm;   e.chaoIdade = millis() - em; }
    portENTER_CRITICAL(&travaControle);
    a = ajustes;
    if (temOrdem) { e.ordemKmh = ordemKmh; e.ordemGraus = ordemGraus; e.ordemIdade = millis() - ordemEm; }
    ultimasEntradas = e;
    portEXIT_CRITICAL(&travaControle);

    robo::Saidas s = controle.passo(e, a, agora);

    // Primeiro os relés quando é para cortar; o PWM vai junto, no mesmo instante
    digitalWrite(PINO_RELE_A, s.releA);
    digitalWrite(PINO_RELE_B, s.releB);
    const int cheio = (1 << BITS_PWM) - 1;
    digitalWrite(PINO_SENTIDO_DIR, SENTIDO_FRENTE);
    digitalWrite(PINO_SENTIDO_ESQ, SENTIDO_FRENTE);
    digitalWrite(PINO_SENTIDO_VOLANTE, s.direcao > 0);
    ledcWrite(PINO_PWM_DIR, (uint32_t)(s.motorDir * cheio));
    ledcWrite(PINO_PWM_ESQ, (uint32_t)(s.motorEsq * cheio));
    ledcWrite(PINO_PWM_VOLANTE, (uint32_t)(fabsf(s.direcao) * cheio));

    estadoAgora = controle.estado;
    motivoAgora = controle.motivo;
    modoCriancaAgora = e.modoCrianca;
    armadoAgora = controle.armadoSozinho();
    falhaAgora = controle.falhaGrave();
    velocidadeAgora = controle.velocidade;
    acenderLeds(agora);

    esp_task_wdt_reset();                   // se isto parar de rodar, a placa reinicia com os relés soltos
    vTaskDelayUntil(&relogio, pdMS_TO_TICKS(10));
  }
}

void ligarTarefas() {
  // Entradas com divisor de resistores por fora: sem resistor interno, que mudaria a tensão
  pinMode(PINO_PERMISSAO, INPUT);
  pinMode(PINO_PUNHOS, INPUT);
  pinMode(PINO_SAIDA_RELE, INPUT);
  pinMode(PINO_MODO, INPUT_PULLUP);
  bool pwm = ledcAttachChannel(PINO_PWM_DIR, FREQ_PWM, BITS_PWM, CANAL_DIR) &&
             ledcAttachChannel(PINO_PWM_ESQ, FREQ_PWM, BITS_PWM, CANAL_ESQ) &&
             ledcAttachChannel(PINO_PWM_VOLANTE, FREQ_PWM, BITS_PWM, CANAL_VOLANTE);
  xTaskCreatePinnedToCore(tarefaSensores, "sensores", 4096, NULL, 3, NULL, 1);
  if (!pwm) { Serial.println("ERRO: o PWM dos motores não ligou. O robô não vai andar."); return; }

  // Vigia: 500 ms sem a tarefa de controle responder = reinicia a placa
  esp_task_wdt_config_t vigia = {.timeout_ms = 500, .idle_core_mask = 0, .trigger_panic = true};
  if (esp_task_wdt_reconfigure(&vigia) != ESP_OK) esp_task_wdt_init(&vigia);
  xTaskCreatePinnedToCore(tarefaControle, "controle", 6144, NULL, 15, NULL, 1);
}

// ---------------------------------------------------------------------------
// Conta ao celular quando algo muda
// ---------------------------------------------------------------------------
void contarEstado() {
  static int antes = -1;
  static unsigned long ultimaBateria = 0;
  int agora = estadoAgora * 1000 + motivoAgora * 10 + (modoCriancaAgora ? 1 : 0);
  if (agora != antes) {
    antes = agora;
    avisar(String("estado:") + robo::nomeEstado((robo::Estado)estadoAgora) + ":" +
           (modoCriancaAgora ? "crianca" : "sozinho") + ":" + robo::nomeMotivo((robo::Motivo)motivoAgora));
  }
  if (autenticado && millis() - ultimaBateria > 30000) {
    ultimaBateria = millis();
    portENTER_CRITICAL(&travaControle);
    float v = ultimasEntradas.bateriaV;
    portEXIT_CRITICAL(&travaControle);
    avisar("bateria:" + String(v, 1));
  }
}

// ---------------------------------------------------------------------------
// Ajustes pelo cabo USB (Serial Monitor, 115200). De propósito, não dá para mexer pelo Bluetooth.
// ---------------------------------------------------------------------------
void guardarAjustes(const robo::Ajustes &a) {
  portENTER_CRITICAL(&travaControle);
  ajustes = a;
  portEXIT_CRITICAL(&travaControle);
  guardados.putBytes("ajustes", &a, sizeof(a));
}

void carregarAjustes() {
  guardados.begin("robo", false);
  robo::Ajustes a;
  if (guardados.getBytesLength("ajustes") == sizeof(a)) guardados.getBytes("ajustes", &a, sizeof(a));
  ajustes = a;
}

void mostrarEstado() {
  portENTER_CRITICAL(&travaControle);
  robo::Entradas e = ultimasEntradas;
  robo::Ajustes a = ajustes;
  portEXIT_CRITICAL(&travaControle);
  Serial.printf("\nEstado: %s (%s)   velocidade: %.2f km/h\n", robo::nomeEstado((robo::Estado)estadoAgora),
                robo::nomeMotivo((robo::Motivo)motivoAgora), velocidadeAgora);
  Serial.printf("Chave: %s   corrente de parada/bobinas: %d   punhos+ANDAR: %d   24 V na saída: %d\n",
                e.modoCrianca ? "CRIANÇA" : "SOZINHO", e.permissao, e.punhos, e.saidaRele);
  Serial.printf("Bateria: %.1f V   peito: %d mm (há %lu ms)   chão: %d mm (há %lu ms)\n", e.bateriaV, e.peitoMm,
                (unsigned long)e.peitoIdade, e.chaoMm, (unsigned long)e.chaoIdade);
  Serial.printf("Controle do adulto: %s   direção: %d mV\n",
                e.controleDir < 0 ? "ESQUERDA" : e.controleDir > 0 ? "DIREITA" : "reto", e.potMv);
  Serial.printf("Ajustes: criança %.1f km/h, sozinho %.1f km/h, %.2f km/h a 24 V, chão %d mm\n", a.velCrianca,
                a.velSozinho, a.kmhA24V, a.chaoMm);
  Serial.printf("Direção: %s, esquerda %d, reto %d, direita %d mV%s\n", a.direcaoLiberada ? "LIBERADA" : "travada",
                a.potEsq, a.potReto, a.potDir, a.direcaoInvertida ? ", invertida" : "");
}

void tratarAjuste(String t) {
  t.trim();
  t.toLowerCase();
  if (t == "") return;
  if (t == "estado") { mostrarEstado(); return; }
  if (estadoAgora != robo::BLOQUEADO && estadoAgora != robo::PRONTO) { Serial.println("Só com o robô parado."); return; }

  portENTER_CRITICAL(&travaControle);
  robo::Ajustes a = ajustes;
  robo::Entradas e = ultimasEntradas;
  portEXIT_CRITICAL(&travaControle);
  float n = t.substring(t.lastIndexOf(' ') + 1).toFloat();

  if (t == "chao") {
    if (!temSensorChao || e.chaoIdade > 250 || e.chaoMm < 30 || e.chaoMm > 400) { Serial.println("Leitura ruim. Ponha o robô num chão plano e confira o sensor."); return; }
    a.chaoMm = e.chaoMm;
  } else if (t.startsWith("crianca ")) {
    if (n < 0.3 || n > robo::VEL_TETO_CRIANCA) { Serial.println("De 0.3 a 3.0 km/h."); return; }
    a.velCrianca = n;
  } else if (t.startsWith("sozinho ")) {
    if (n < 0.2 || n > robo::VEL_TETO_SOZINHO) { Serial.println("De 0.2 a 1.0 km/h."); return; }
    a.velSozinho = n;
  } else if (t.startsWith("medi ")) {
    // Pediu velCrianca e mediu n: corrige a conta na mesma proporção
    if (n < 0.3 || n > 8) { Serial.println("Confira a medida, em km/h."); return; }
    float novo = a.kmhA24V * n / a.velCrianca;
    if (novo < 1.2 || novo > 12) { Serial.println("Valor estranho. Meça de novo."); return; }
    a.kmhA24V = novo;
  } else if (t == "direcao esquerda") a.potEsq = e.potMv;
  else if (t == "direcao reto")       a.potReto = e.potMv;
  else if (t == "direcao direita")    a.potDir = e.potMv;
  else if (t == "direcao inverter")   a.direcaoInvertida = !a.direcaoInvertida;
  else if (t == "direcao travar")     a.direcaoLiberada = false;
  else if (t == "direcao liberar") {
    if (!robo::Controle::direcaoCalibrada(a)) { Serial.println("Calibre antes: direcao esquerda, reto e direita."); return; }
    a.direcaoLiberada = true;
  } else {
    Serial.println("estado | chao | crianca 2.0 | sozinho 0.5 | medi 2.1 |\n"
                   "direcao esquerda | direcao reto | direcao direita | direcao inverter | direcao liberar | direcao travar");
    return;
  }
  guardarAjustes(a);
  Serial.println("Guardado.");
  mostrarEstado();
}

void lerSerial() {
  static String linha = "";
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') { tratarAjuste(linha); linha = ""; }
    else if (linha.length() < 40) linha += c;
  }
}

// ---------------------------------------------------------------------------
// Começo
// ---------------------------------------------------------------------------
void setup() {
  // Antes de tudo: relés soltos e motores parados
  for (int p : {PINO_RELE_A, PINO_RELE_B, PINO_PWM_DIR, PINO_PWM_ESQ, PINO_PWM_VOLANTE,
                PINO_SENTIDO_DIR, PINO_SENTIDO_ESQ, PINO_SENTIDO_VOLANTE}) {
    digitalWrite(p, LOW);
    pinMode(p, OUTPUT);
    digitalWrite(p, LOW);
  }
  Serial.begin(115200);
  delay(300);
  Serial.println("\n=== Robô: corpo ligando ===");

  carregarAjustes();
  pinMode(PINO_LED_VERMELHO, OUTPUT);
  pinMode(PINO_LED_VERDE, OUTPUT);
  pinMode(PINO_LED_AZUL, OUTPUT);
  pinMode(PINO_BOTAO, INPUT_PULLUP);

  // Ligou segurando o botão do peito? Abre o cadastro de celular por 2 minutos (luz azul piscando)
  temSegredo = guardados.getBytesLength("segredo") == 32 && guardados.getBytes("segredo", segredo, 32) == 32;
  delay(20);
  if (digitalRead(PINO_BOTAO) == LOW) cadastroAte = millis() + 120000;
  Serial.println(cadastroAte ? "CADASTRO ABERTO por 2 minutos: conecte o celular agora."
                 : temSegredo ? "Só o celular cadastrado entra."
                              : "Nenhum celular cadastrado. Ligue segurando o botão do peito para cadastrar.");

  // Teste das luzes: vermelho, verde, azul
  for (int p : {PINO_LED_VERMELHO, PINO_LED_VERDE, PINO_LED_AZUL}) {
    digitalWrite(p, HIGH); delay(200); digitalWrite(p, LOW);
  }

  // Servo: 50 Hz, 14 bits
  ledcAttachChannel(PINO_SERVO, 50, 14, CANAL_SERVO);
  moverCabeca(90);

  ligarSensores();

  // Cartão SD
  SPI.begin(PINO_SD_SCK, PINO_SD_MISO, PINO_SD_MOSI, PINO_SD_CS);
  temSD = SD.begin(PINO_SD_CS, SPI);
  if (temSD) {
    if (!SD.exists(PASTA_BACKUP)) SD.mkdir(PASTA_BACKUP);
    Serial.printf("Cartão SD: ok (%llu MB)\n", SD.cardSize() / (1024ULL * 1024ULL));
  } else {
    Serial.println("Cartão SD: NÃO encontrado (confira os fios e se o cartão está em FAT32). Seguindo sem ele.");
  }

  ligarBluetooth();
  ligarTarefas();
  Serial.println("Digite 'ajuda' para ver os ajustes.");
}

// ---------------------------------------------------------------------------
// Repete para sempre
// ---------------------------------------------------------------------------
void loop() {
  // 1) Chegou ou saiu o celular?
  if (temAuth) { tratarAuth(authPendente); temAuth = false; }
  if (conectado && !autenticado && millis() - conectouEm > 20000) {
    Serial.println("Um celular conectou e não provou quem é. Desliguei ele.");
    conectouEm = millis();
    BLEDevice::getServer()->disconnect(idConexao);
  }
  if (autenticado && !estavaConectado) {
    estavaConectado = true;
    anunciou = false;
    Serial.println("Celular da família conectado!");
    delay(300);
    avisar("ola");
    if (!temSensor) avisar("sensor:ausente");
    avisar(temSD ? "sd:pronto" : "sd:ausente");
  }
  if (conectado) anunciou = false;
  if (!conectado && estavaConectado) {
    estavaConectado = false;
    corLeds(0, 0, 0);
    Serial.println("Celular desconectou. Esperando de novo...");
  }
  if (!conectado && !anunciou) {
    delay(300);
    BLEDevice::startAdvertising();   // deixa o celular achar de novo
    anunciou = true;
  }

  // 2) Tem ordem nova do celular?
  char copia[64] = "";
  bool chegou = false;
  portENTER_CRITICAL(&travaComando);
  if (temComando) { strcpy(copia, comandoPendente); temComando = false; chegou = true; }
  portEXIT_CRITICAL(&travaComando);
  if (chegou) tratarComando(String(copia));

  // 2b) Resultado do backup no cartão
  if (temRespostaSD) {
    temRespostaSD = false;
    avisar(respostaSD);
  }

  // 3) Sensor do peito (quem lê é a tarefa dos sensores)
  if (temSensor && peitoLeu && millis() - peitoEm < 300) {
    int mm = peitoMm;
    if (mm > 0 && mm < 8000) {
      if (!alguemPerto && mm < DIST_PERTO_MM) { alguemPerto = true; avisar("perto"); }
      if (alguemPerto && mm > DIST_LONGE_MM)  { alguemPerto = false; avisar("longe"); }
      // Manda a distância de vez em quando (no máximo 4 vezes por segundo, e só se mudou)
      if (millis() - ultimoEnvioDist > 250 && abs(mm - ultimaDistEnviada) > 30) {
        ultimoEnvioDist = millis();
        ultimaDistEnviada = mm;
        avisar("dist:" + String(mm));
      }
    }
  }

  // 3b) Conta ao celular como está o corpo, e atende o cabo USB
  contarEstado();
  lerSerial();

  // 4) Botão (com proteção contra "tremida" do contato)
  bool botaoAgora = digitalRead(PINO_BOTAO);
  if (botaoAntes == HIGH && botaoAgora == LOW && millis() - ultimoToqueBotao > 300) {
    ultimoToqueBotao = millis();
    avisar("botao");
  }
  botaoAntes = botaoAgora;

  delay(10);
}
