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
 *   As ligações estão no arquivo LIGACOES.md, nesta mesma pasta.
 *
 * Conversa com o celular (mensagens de texto curtas):
 *   Celular → ESP32:   "emocao:feliz"  "falando:1"  "gesto:sim"  "cabeca:90"  "led:1"  "ping"
 *   ESP32 → celular:   "ola"  "dist:350"  "perto"  "longe"  "botao"  "pong"  "sensor:ausente"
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
bool estavaConectado = false;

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
VL53L0X sensor;
bool temSensor = false;
const int DIST_PERTO_MM = 400;   // mais perto que 40 cm = "tem alguém aqui"
const int DIST_LONGE_MM = 600;   // mais longe que 60 cm = "foi embora" (a folga evita ficar piscando)
bool alguemPerto = false;
int ultimaDistEnviada = -1;
unsigned long ultimoEnvioDist = 0;

bool botaoAntes = HIGH;
unsigned long ultimoToqueBotao = 0;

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
void corLeds(bool r, bool g, bool b) {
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

// LED colorido que já vem na placa: mostra se o Bluetooth está ligado
void luzDaPlaca(uint8_t r, uint8_t g, uint8_t b) {
#ifdef RGB_BUILTIN
  rgbLedWrite(RGB_BUILTIN, r, g, b);
#endif
}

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
void avisar(const String &msg) {
  Serial.println("→ celular: " + msg);
  if (!conectado || !caracEstado) return;
  caracEstado->setValue((uint8_t *)msg.c_str(), msg.length());
  caracEstado->notify();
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
  else if (nome == "falando")  { if (valor == "1") luzDaPlaca(0, 0, 40); else luzDaPlaca(0, 20, 0); }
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
    receberPedaco(c->getData(), c->getLength());
  }
};

class QuandoConecta : public BLEServerCallbacks {
  void onConnect(BLEServer *s) override { conectado = true; }
  void onDisconnect(BLEServer *s) override { conectado = false; }
};

class QuandoChegaComando : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *c) override {
    auto v = c->getValue();             // funciona nas versões novas e antigas
    portENTER_CRITICAL(&travaComando);
    strncpy(comandoPendente, v.c_str(), sizeof(comandoPendente) - 1);
    comandoPendente[sizeof(comandoPendente) - 1] = '\0';
    temComando = true;
    portEXIT_CRITICAL(&travaComando);
  }
};

void ligarBluetooth() {
  BLEDevice::init(NOME_BLUETOOTH);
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
// Começo
// ---------------------------------------------------------------------------
void setup() {
  Serial.begin(115200);
  delay(300);
  Serial.println("\n=== Robô: corpo ligando ===");

  pinMode(PINO_LED_VERMELHO, OUTPUT);
  pinMode(PINO_LED_VERDE, OUTPUT);
  pinMode(PINO_LED_AZUL, OUTPUT);
  pinMode(PINO_BOTAO, INPUT_PULLUP);

  // Teste das luzes: vermelho, verde, azul
  corLeds(1, 0, 0); delay(200);
  corLeds(0, 1, 0); delay(200);
  corLeds(0, 0, 1); delay(200);
  corLeds(0, 0, 0);

  // Servo: 50 Hz, 14 bits
  ledcAttach(PINO_SERVO, 50, 14);
  moverCabeca(90);

  // Sensor de distância
  Wire.begin(PINO_SDA, PINO_SCL);
  sensor.setTimeout(100);
  temSensor = sensor.init();
  if (temSensor) {
    sensor.startContinuous(50);   // mede sozinho a cada 50 ms
    Serial.println("Sensor de distância: ok");
  } else {
    Serial.println("Sensor de distância: NÃO encontrado (confira os fios SDA/SCL). Seguindo sem ele.");
  }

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
  luzDaPlaca(20, 0, 0);   // vermelho fraquinho = esperando o celular
}

// ---------------------------------------------------------------------------
// Repete para sempre
// ---------------------------------------------------------------------------
void loop() {
  // 1) Chegou ou saiu o celular?
  if (conectado && !estavaConectado) {
    estavaConectado = true;
    luzDaPlaca(0, 20, 0);   // verde = conectado
    Serial.println("Celular conectado!");
    delay(300);
    avisar("ola");
    if (!temSensor) avisar("sensor:ausente");
    avisar(temSD ? "sd:pronto" : "sd:ausente");
  }
  if (!conectado && estavaConectado) {
    estavaConectado = false;
    luzDaPlaca(20, 0, 0);
    corLeds(0, 0, 0);
    Serial.println("Celular desconectou. Esperando de novo...");
    delay(300);
    BLEDevice::startAdvertising();   // deixa o celular achar de novo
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

  // 3) Sensor de distância
  if (temSensor) {
    int mm = sensor.readRangeContinuousMillimeters();
    if (!sensor.timeoutOccurred() && mm > 0 && mm < 8000) {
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

  // 4) Botão (com proteção contra "tremida" do contato)
  bool botaoAgora = digitalRead(PINO_BOTAO);
  if (botaoAntes == HIGH && botaoAgora == LOW && millis() - ultimoToqueBotao > 300) {
    ultimoToqueBotao = millis();
    avisar("botao");
  }
  botaoAntes = botaoAgora;

  delay(10);
}
