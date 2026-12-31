# 🤖 Robô com IA — Cérebro

Cérebro do robô rodando no celular (moto g05), com a IA pela nuvem (Groq grátis ou Claude) e um ESP32 como corpo.

**Versão 5.0: voz sem apertar botão, funcionamento sem internet, mapa, localizador e mais segurança. Falta testar no moto g05 e no ESP32.**

## Arquivos

```
robo-cerebro/
├── index.html      → a página que abre no celular
├── css/style.css   → visual (fundo preto, tela cheia)
├── js/olhos.js     → desenho e animação dos olhos + lista de emoções
├── js/config.js    → guarda nome, chaves e modelos SÓ no aparelho
├── js/cerebro.js   → conversa com a IA (Groq ou Claude), com foto quando a câmera está ligada
├── js/voz.js       → ouvir (microfone) e falar (voz do celular)
├── js/ouvido-local.js → escuta o nome do robô dentro do celular
├── js/offline.js  → o que ele responde sem internet
├── js/local.js    → GPS, lugares com nome e localizador
├── js/localizador.js → recados trancados entre o robô e o seu celular
├── localizar.html → a página que abre no SEU celular para achar o robô
├── lib/           → peças prontas (motor de voz, mapa, QR), ver lib/LEIAME.md
├── js/camera.js    → câmera do celular e foto para a IA
├── js/main.js      → programa principal (conversa, toques, tela cheia, configurações)
└── README.md       → este arquivo
```

## O que já funciona

- Dois olhos que **piscam sozinhos**, **olham em volta** e "respiram" (pulsam de leve)
- 9 emoções: neutro, feliz, triste, bravo, surpreso, sono, desconfiado, pensando, ouvindo
- **Primeiro toque**: entra em tela cheia e impede que a tela apague
- **Toque nos olhos**: "carinho", ele fica feliz por um instante
- **Conversa**: digite na barra de baixo; a IA responde e os olhos mostram a emoção da resposta
- Enquanto você digita ele fica **ouvindo**; enquanto espera a resposta fica **pensando**
- **🎤 Microfone**: toque e fale. Ele mostra o que entendeu, responde e **fala a resposta em voz alta** (os olhos "pulam" enquanto ele fala). Tocar de novo enquanto ele ouve = "terminei de falar".
- **📷 Câmera**: liga a câmera da frente. Aparece uma miniatura no canto. Com ela ligada, cada mensagem leva uma foto e a IA comenta o que vê.
  Se você perguntar "o que você está vendo?" com a câmera desligada, ele liga sozinho.
- **Chamar pelo nome** (ligado por padrão): sem apertar nada, diga **"Robô, que horas são?"**. Ele ouve dentro do próprio celular, sem o "blip" do Chrome. O app precisa estar aberto na tela e com o microfone liberado. Na primeira vez ele baixa 32 MB (use o Wi-Fi). Palavras muito parecidas, como "roubo", podem acordá-lo sem internet. Se der outro nome a ele, "Robô" continua valendo.
- **Modo conversa** (na engrenagem): depois de responder, ele já volta a ouvir. Diga "tchau" para parar.
- **Engrenagem ⚙**: nome do robô, quem pensa (Groq ou Claude), chave, modelo, falar em voz alta, modo conversa, câmera da frente/de trás, conversa nova, apagar chave

### Permissões no celular
Na primeira vez, o Chrome pergunta se o site pode usar o **microfone** e a **câmera** → toque em **Permitir**.
Se negou sem querer: toque no **cadeado** ao lado do endereço → **Permissões** → libere microfone e câmera.

### Privacidade
- O robô procura o nome dele dentro do celular. O que não começa com o nome é jogado fora ali mesmo.
- Quando a frase é para ele (ou depois de tocar no 🎤), aquele pedaço vai para o Groq virar texto, se houver internet e chave. Sem isso, tudo é feito no celular.
- Na engrenagem dá para voltar a ouvir pelo Chrome. Nesse modo o som vai para o Google.
- A foto só é tirada quando a câmera está ligada (miniatura no canto) ou quando você pede para ele ver. Ela vai para a IA escolhida (Groq ou Claude) e **não fica guardada** no histórico do robô.

## Sem internet

Depois de abrir o app uma vez com internet, ele abre e ouve sem ela. Sem internet ele diz a hora e o dia, faz contas simples, conta piada, dança, marca lembretes, anota coisas, conta o que lembra e diz onde está. Conversar livremente precisa da internet. As conversas que ficaram sem resumo são resumidas quando ela volta.
Para ele falar sem internet, o Android precisa ter a voz em português baixada: **Configurações → procure "conversão de texto em voz" → instalar dados de voz → Português (Brasil)**. O 🔧 Testar tudo diz se está pronta.

## Mapa e localizador

- Toque em **🗺**. Salve **Casa** (de preferência ao ar livre). Depois pergunte *"Robô, onde você está?"*.
- O GPS funciona sem internet. O desenho do mapa precisa dela, mas as partes já vistas ficam guardadas.
- **Achar o robô de longe:** 🗺 → **Ligar o localizador** → leia o código com a câmera do **seu** celular. A página mostra a posição, pergunta de novo e toca um som no robô.
- O localizador funciona só com o app do robô aberto e com internet. Para quando o app estiver fechado, deixe ligado também o localizador do Android (**Configurações → Google → Encontrar meu dispositivo**).
- 🔒 A posição sai trancada (AES-256) pelo serviço gratuito ntfy.sh, que não consegue abri-la, mas vê os horários e o endereço de internet dos celulares. Ela não vai para a IA. O mapa vem do OpenStreetMap, que fica sabendo a região que você está vendo.
- Perdeu o seu celular, ou alguém viu o código? 🗺 → **Trocar código**. O antigo para de funcionar.
- Pelo localizador **não dá para dirigir** o robô.

## Segurança

O que o programa faz:
- O corpo só obedece ao celular cadastrado. Para cadastrar, é preciso ligar o robô segurando o botão do peito (`corpo-esp32/LIGACOES.md`).
- A página só roda programas deste site e só conversa com os endereços da lista dela.
- A senha da memória tem pelo menos 8 caracteres. Depois de 5 erros, cada nova tentativa demora mais.
- Na engrenagem dá para pedir essa senha também para abrir as configurações.

O que depende de você (nenhum sistema é impossível de invadir):
1. **GitHub com verificação em duas etapas.** Quem entrar na sua conta consegue mudar o programa do robô.
2. **Bloqueio de tela** no celular do robô, e Android atualizado. As chaves e a memória ficam nele.
3. **Limite de gastos** na conta da IA, se usar o Claude.
4. Não mande foto do código QR nem das chaves.

## Chave da IA

**Groq — grátis (padrão)**
1. Crie uma conta em **console.groq.com** (não pede cartão).
2. Em **API Keys → Create API Key**, copie a chave (começa com `gsk_`).
3. No robô: **engrenagem ⚙ → Quem pensa: Groq** → cole a chave. A lista de modelos aparece sozinha. Toque em **Salvar**.
- Tem limite diário grátis. Se passar, o robô avisa e é só esperar; não há cobrança.

**Claude — pago (opcional)**
1. Conta em **console.anthropic.com** (separada da assinatura do app do Claude).
2. Em **Billing**, coloque um crédito pequeno (ex.: US$ 5). Em **Limits**, defina um limite mensal.
3. Em **API Keys → Create Key**, copie a chave (começa com `sk-ant-`).
4. No robô: **engrenagem ⚙ → Quem pensa: Claude** → cole a chave → **Salvar**. Haiku é o mais barato.

> 🔒 As chaves ficam só no navegador do aparelho. Elas não estão em nenhum arquivo, por isso nunca vão para o GitHub.
> Se achar que alguém viu uma chave, apague ela no site do Groq/Anthropic e crie outra.

## Testar no PC (VS Code)

1. Abra a pasta `robo-cerebro` no VS Code (**Arquivo → Abrir Pasta**).
2. Dê dois cliques no `index.html` pelo Explorador de Arquivos do Windows: abre no Chrome.
   - Ou instale a extensão **Live Server** no VS Code, clique com o botão direito no `index.html` → **Open with Live Server** (atualiza sozinho quando você salva).
3. Teclas para testar:
   - `1` a `9` → emoções
   - setas → olhar para os lados
   - `espaço` → piscar
   - `0` → volta a olhar livremente

## Colocar no GitHub e abrir no celular

1. Entre em **github.com** e crie uma conta (se ainda não tiver).
2. Clique em **New repository** → nome: `robo-cerebro` → **Public** → **Create repository**.
3. Clique em **uploading an existing file** e arraste **o conteúdo da pasta** (index.html, README.md e as pastas css e js) → **Commit changes**.
4. No repositório: **Settings → Pages** → em *Branch* escolha `main` e `/ (root)` → **Save**.
5. Espere 1 ou 2 minutos. O endereço aparece nessa mesma tela, parecido com:
   `https://SEU-USUARIO.github.io/robo-cerebro/`
6. Abra esse endereço no **Chrome do Moto g05**.
7. Dica: menu ⋮ → **Adicionar à tela inicial**. Vira um ícone, como se fosse um app.

> ⚠️ **Nunca** coloque uma chave de IA nos arquivos do GitHub. A chave é digitada na engrenagem do robô e fica guardada só no aparelho.

## Atualizar o site depois de mudar o código

1. No GitHub, abra o repositório `robo-cerebro` → **Add file → Upload files**.
2. Arraste de novo **css**, **js**, **index.html** e **README.md** (os arquivos com o mesmo nome são substituídos).
3. **Commit changes**. Em 1 ou 2 minutos o site atualiza.
4. No celular, recarregue a página. Se continuar a versão antiga, feche a aba e abra de novo.

## Comandos do robô (para as próximas etapas)

Abrindo o console do navegador (F12 no PC), dá para controlar os olhos:

```js
robo.emocao('feliz')   // muda a emoção
robo.olhar(1, 0)       // olha para a direita (x e y de -1 a 1)
robo.olharLivre()      // volta a olhar em volta sozinho
robo.piscar()          // pisca
robo.falar('Oi!')      // manda uma mensagem para a IA
robo.ouvir()           // liga o microfone
robo.dizer('Olá')      // fala em voz alta, sem perguntar à IA
```

## Criar uma emoção nova

Em `js/olhos.js`, na lista `EMOCOES`, copie uma linha, dê um nome novo e mude os números.
Depois coloque o nome bonito em `NOMES_EMOCOES`.

## Guardar uma cópia do projeto (backup)

O projeto está no GitHub, mas é bom ter uma cópia no computador também.

**Cópia completa, com todo o histórico** (no terminal):

```bash
git clone https://github.com/c988533781-alt/robo-cerebro.git ~/robo-cerebro
```

Para atualizar essa cópia depois de novas mudanças:

```bash
cd ~/robo-cerebro && git pull
```

**Cópia simples (zip):** no GitHub, botão verde **Code → Download ZIP**.

**Dica:** de vez em quando copie a pasta `~/robo-cerebro` para um pendrive, HD externo ou Google Drive. Assim, se o disco do computador estragar, a cópia não some junto.

**O que NÃO está no GitHub (guarde à parte):**
- **Chave da IA (Groq ou Claude):** fica só no navegador do celular, de propósito. Guarde num gerenciador de senhas. Se perder, é só gerar outra no site.
- **Memória do robô:** fica só no celular. Em **🧠 Família e memória → 💾 Salvar cópia**, guarde o arquivo `.robo` no computador. Anote também a senha, porque sem ela o arquivo não abre.

## Próximas etapas

- [x] 1. Olhos animados
- [x] 2. Conversa por texto com a IA (Groq ou Claude)
- [x] 3. Voz (ouvir e falar) e câmera
- [x] 4. Memória do robô (por pessoa, com senha, backup criptografado, lembretes)
- [x] 5. ESP32 + Bluetooth (sensor, LEDs, botão, servo, backup no cartão SD) — ver `corpo-esp32/LIGACOES.md`
- [ ] 6. Mãos livres + mecânica (detalhes abaixo)

### Etapa 6 — organização

**6A. Mãos livres (sem encostar no celular)**
- [x] Chamar pelo nome ("Robô, ...") no celular — refeito na versão 5.0, dentro do celular
- [ ] **Testar no moto g05** e anotar o que acontece: acorda de longe? confunde com outras palavras? gasta muita bateria?
- [ ] Ajustar o que o teste mostrar (nomes parecidos que ele ouve errado, tempo de espera, avisos na tela)
- [ ] Quando o celular estiver no corpo: conferir se a voz do motor/servo atrapalha a escuta
- [ ] *Decisão futura:* microfone no ESP32 com palavra de ativação própria (não depende da tela ligada). Só vale a pena se o teste do 6A mostrar que o celular não aguenta.

**6B. Mecânica** (precisa das suas decisões antes de codar)
- [ ] Definir o formato do corpo: só cabeça que gira (servo SG90 já previsto) ou também rodas/braços?
- [ ] Lista de peças extras e ligações novas em `corpo-esp32/LIGACOES.md`
- [ ] Novos gestos no `robo-corpo.ino` e nos comandos do cérebro
- [ ] Suporte do celular (posição da câmera e do microfone)
- [ ] Alimentação (bateria do corpo e carregamento do celular)

**Ordem sugerida:** 6A primeiro (rápido, só testar), depois decidir o formato em 6B.
