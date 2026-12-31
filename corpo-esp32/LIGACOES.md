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

O servo e o cartão são opcionais: sem eles, o resto funciona normalmente.
Sem os sensores, o rosto, a voz e as luzes funcionam, mas **o robô com rodas não anda**.

## Robô com rodas: motores, direção e paradas

O passo a passo com desenhos está na aba **Fabricar** do projeto 3D. Aqui fica o resumo dos pinos.

> ⚠️ **Nunca ligue o USB do computador com o conversor de 5 V alimentando a placa.** Para calibrar, solte antes o fio de
> 5 V do conversor (só o 5 V; o GND continua).
> ⚠️ O PARAR, os dois relés e o relé de tempo cortam a força **por fio**. O programa é só a segunda proteção.

| Pino | Liga em | O que significa |
|---|---|---|
| **GPIO 15 / 16** | driver da roda direita: PWM / DIR | |
| **GPIO 17 / 18** | driver da roda esquerda: PWM / DIR | |
| **GPIO 41 / 42** | driver da direção: PWM / DIR | |
| **GPIO 21** | transistor do relé A, com 10 kΩ para o GND | alto = fecha |
| **GPIO 48** | transistor do relé B, com 10 kΩ para o GND | alto = fecha |
| **GPIO 46** | saída dos dois relés, por 100 kΩ / 12 kΩ | alto = há 24 V nos motores |
| **GPIO 1** | bateria, por 100 kΩ / 10 kΩ | tensão da bateria |
| **GPIO 2** | cursor do potenciômetro da direção (pontas em 3V3 e GND) | posição das rodas |
| **GPIO 3** | botões ESQUERDA e DIREITA do controle | 0 V = esquerda, metade = direita, 3,3 V = reto |
| **GPIO 38** | disparo do relé de tempo | alto = dois punhos + ANDAR apertados |
| **GPIO 39** | tensão das bobinas dos relés | alto = corrente de parada fechada |
| **GPIO 47** | chave de modo | no GND = CRIANÇA |
| **GPIO 40** | XSHUT do sensor de degrau | os dois sensores usam os mesmos SDA e SCL |

O GPIO 48 é também o LED colorido da placa. Por isso o programa **não usa mais esse LED**, e ele pode piscar com o relé B.

### Calibrar (Serial Monitor em 115200, "New Line")

Faça tudo com as **rodas no ar** e **sem criança**. Digite `ajuda` para ver a lista e `estado` para ver todas as leituras.

1. **Fios:** com `estado`, aperte uma coisa de cada vez (cada punho, ANDAR, PARAR, a chave, os botões) e confira se muda.
2. **Chão:** robô no chão plano, digite `chao`. Sem isto ele não anda.
3. **Sentido:** no modo CRIANÇA, rodas no ar, veja se as duas giram para a frente. Se uma girar ao contrário, desligue tudo
   e troque os dois fios daquele motor.
4. **Velocidade:** conte 10 voltas da roda com cronômetro. km/h = 29,4 ÷ segundos. Digite `medi` e o valor, por exemplo
   `medi 2.1`. Só depois mude o limite, por exemplo `crianca 2.5` (vem em 2.0; o máximo é 3.0).
   Repita com peso no chão.
5. **Direção:** vem travada. Com a força desligada, ponha as rodas em 12 graus à esquerda, reto e 12 graus à direita, e em cada
   posição digite `direcao esquerda`, `direcao reto` e `direcao direita`. Levante o pino da direção e digite
   `direcao liberar`. Teste no ar: se for para o lado errado ele para com o motivo `direcao`; digite `direcao inverter`.
   Pino embaixo outra vez? Digite `direcao travar` antes.

### Andar

- **CRIANÇA:** anda só com os dois punhos e o ANDAR do adulto apertados. Soltou qualquer um, para em cerca de 1 segundo.
  Depois de qualquer parada, solte tudo e aperte de novo.
- **SOZINHO:** com o celular conectado, segure o botão do peito por 2 segundos. A luz verde pisca: ele pode sair andando.
  Quem manda é a função `andar` de `js/corpo.js`, no máximo a 1 km/h. Ainda não há botões para isso na tela do app.
- **Marcha à ré não existe neste programa.** De frente para uma parede, vire-o com a mão ou empurre com a força desligada.
- **Luz vermelha piscando:** um relé colou fechado. Não use. Desligue a chave geral e troque o relé.

### O que ele não consegue garantir

- O sensor VL53L0X enxerga mal com sol forte. O esperado é parar à toa, mas não confie nele para evitar uma batida.
- Com criança a parada é suave, de 1 segundo: a 3 km/h ele ainda anda uns 40 cm. **O sensor de degrau não evita a queda numa
  guia ou escada.** Quem evita é o adulto ao lado.
- Não há medidor de velocidade nas rodas: em descida ele pode passar do valor pedido.

### Testar as regras no computador

```
g++ -std=c++17 -o /tmp/teste corpo-esp32/testes/teste_controle.cpp && /tmp/teste
```

## Backup da memória no cartão SD

- O cartão precisa estar em **FAT32** (cartões de até 32 GB já vêm assim).
- Quando o celular conecta no corpo, ele confere se o último backup tem mais de 20 horas. Se tiver, manda a memória
  **já trancada com a sua senha** para o cartão. O ESP32 só guarda: ele não consegue ler o que está dentro.
- Os arquivos ficam na pasta **`/robo`** do cartão, com o nome `memoria-AAAA-MM-DD.robo`. Ficam os últimos 30 dias.
- Para recuperar: coloque o cartão no computador ou no celular, e no app do robô use
  **🧠 Família e memória → 📂 Carregar cópia** com a sua senha.

## O que as luzes querem dizer

- **Vermelho piscando:** relé colado, não usar · **verde piscando:** liberado para andar sozinho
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

**Na primeira vez, cadastre o celular** (faça em casa, sem estranhos por perto):

1. Desligue o robô. Segure o **botão do peito** e ligue. Solte depois que as três luzes piscarem.
2. A luz azul pisca: o cadastro fica aberto por 2 minutos, ou até o primeiro celular entrar.
3. Conecte como explicado abaixo. Pronto: os outros celulares não mandam mais nele.

Trocou de celular, ou apagou os dados do app? Cadastre de novo do mesmo jeito. O cadastro novo substitui o antigo.

1. No app do robô, toque na engrenagem ⚙ → **🔗 Conectar o corpo (Bluetooth)**.
2. Escolha **Robo-Corpo** na lista.
3. O robô diz que ganhou um corpo.
