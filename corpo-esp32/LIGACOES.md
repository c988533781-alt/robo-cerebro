# Corpo do robô (ESP32-S3): ligações e como gravar

O programa do corpo está em `robo-corpo/robo-corpo.ino`.
O celular conversa com ele pelo Bluetooth, usando o arquivo `js/corpo.js` do robô.

> ⚠️ Sempre ligue e desligue os fios com a placa **desconectada do USB**.
> ⚠️ Os pinos **26 a 37** são da memória da placa N16R8. **Não use.**

## Ligações

| Peça | Perna/fio da peça | Vai no pino do ESP32-S3 |
|---|---|---|
| **Sensor VL53L0X** | VIN (ou VCC) | **3V3** |
| | GND | **GND** |
| | SDA | **GPIO 8** |
| | SCL | **GPIO 9** |
| **LED vermelho** | perna comprida (+) → resistor de 220 Ω → | **GPIO 4** |
| | perna curta (−) | **GND** |
| **LED verde** | perna comprida → resistor de 220 Ω → | **GPIO 5** |
| | perna curta | **GND** |
| **LED azul** | perna comprida → resistor de 220 Ω → | **GPIO 6** |
| | perna curta | **GND** |
| **Botão** | uma perna | **GPIO 7** |
| | a perna do lado oposto (na diagonal) | **GND** |
| **Servo SG90** (opcional) | fio laranja (sinal) | **GPIO 10** |
| | fio vermelho (+) | **5V** (pino "5V" da placa) |
| | fio marrom (−) | **GND** |
| **Módulo micro SD** (opcional) | VCC | **5V** (se o módulo tiver o regulador, o "AMS1117"; se não tiver, **3V3**) |
| | GND | **GND** |
| | MISO | **GPIO 13** |
| | MOSI | **GPIO 11** |
| | SCK | **GPIO 12** |
| | CS | **GPIO 14** |

O sensor, o servo e o cartão são opcionais: sem eles, o resto funciona normalmente.

## Backup da memória no cartão SD

- O cartão precisa estar em **FAT32** (cartões de até 32 GB já vêm assim).
- Quando o celular conecta no corpo, ele confere se o último backup tem mais de 20 horas. Se tiver, manda a memória
  **já trancada com a sua senha** para o cartão. O ESP32 só guarda: ele não consegue ler o que está dentro.
- Os arquivos ficam na pasta **`/robo`** do cartão, com o nome `memoria-AAAA-MM-DD.robo`. Ficam os últimos 30 dias.
- Para recuperar: coloque o cartão no computador ou no celular, e no app do robô use
  **🧠 Família e memória → 📂 Carregar cópia** com a sua senha.

## O que as luzes querem dizer

- **LED da própria placa:** vermelho fraquinho = esperando o celular · verde = conectado · azul = o robô está falando
- **LEDs coloridos:** mostram a emoção do robô (verde = feliz, azul = triste, vermelho = bravo, amarelo = surpreso...)

## Como gravar o programa na placa (no Kali)

1. Instale o **Arduino IDE 2** (site oficial arduino.cc, versão "Linux AppImage").
2. No Arduino IDE: **File → Preferences → Additional boards manager URLs**, cole:
   `https://espressif.github.io/arduino-esp32/package_esp32_index.json`
3. **Tools → Board → Boards Manager**, procure **esp32** (da Espressif) e instale a versão **3.x**.
4. **Tools → Manage Libraries**, procure **VL53L0X** e instale a da **Pololu**.
5. Abra o arquivo `robo-corpo.ino`.
6. Em **Tools**, escolha:
   - Board: **ESP32S3 Dev Module**
   - Flash Size: **16MB**
   - PSRAM: **OPI PSRAM**
   - USB CDC On Boot: **Enabled** (para ver as mensagens no Serial Monitor)
7. Ligue a placa no USB marcado **"USB"** ou **"COM"** e escolha a porta em **Tools → Port**.
8. Clique na seta **→ (Upload)**.
9. Abra o **Serial Monitor** (115200). Deve aparecer `=== Robô: corpo ligando ===`.

No Kali, se a porta não aparecer ou der "permission denied", rode no terminal e reinicie o computador:

```
sudo usermod -aG dialout $USER
```

## Como conectar o celular

1. No app do robô, toque na engrenagem ⚙ → **🔗 Conectar o corpo (Bluetooth)**.
2. Escolha **Robo-Corpo** na lista.
3. O LED da placa fica verde e o robô diz que ganhou um corpo.
