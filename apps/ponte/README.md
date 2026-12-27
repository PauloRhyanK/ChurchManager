# Ponte do Culto

O sistema da equipe de multimídia da Igreja Paraíso: um clique aciona OBS, Holyrics
e luzes, e um guia conduz o voluntário que chega para o culto.

Esta pasta (`apps/ponte/`) vive dentro do monorepo do ChurchManager, mas é
independente da API e do painel: é Python, não usa o banco e tem implantação própria.
Os caminhos abaixo são relativos a ela.

## Painel do operador (`/operador`)

Primeira fatia do redesenho: momento separado dos comandos, busca de música e
versículo, câmera direto ou com prévia, cenas de luz, conferência do canal do
YouTube e gravação independente. Só o próprio PC comanda. Convive com `/` e
`/painel-antigo`. Ver [docs/PAINEL-DO-OPERADOR.md](docs/PAINEL-DO-OPERADOR.md).

Etapa 2 (em teste): `/conteudo` (acervo, mapa musical, lista do culto, mídia),
`/configuracoes`, `/templo`, `/historico`, `/parear` e o modo treinamento
(`iniciar-treino.bat`). Situação de cada requisito em
[docs/BACKLOG-REDESENHO.md](docs/BACKLOG-REDESENHO.md); Holyrics em
[docs/HOLYRICS-INTEGRACAO.md](docs/HOLYRICS-INTEGRACAO.md). Testes sem
equipamento: `python rodar_testes_offline.py`.

## Mapa DMX v3

Cada luz tem o endereço dela e se ajusta sozinha em `/templo` e no Estúdio. A Ponte converte as cenas
e o `config.yaml` antigos ao abrir. **Antes de atualizar a igreja**, leia
[docs/MAPA-DMX-V3.md](docs/MAPA-DMX-V3.md).

## Cadastro de aparelhos (`/aparelhos`)

Cadastra cada luz por modelo, modo e endereço e gera os grupos e travas. Sem cadastro ativo, vale o mapa v3.
Ver [docs/APARELHOS.md](docs/APARELHOS.md).

## Beam HB 230 7R (`/beam`)

Posição, filtros, movimento e efeitos do moving head do teatro, com área liberada e
travas. Ver [docs/BEAM-HB230.md](docs/BEAM-HB230.md).

## Estúdio de som (`/som`)

Mix digital da transmissão a partir da X32 (USB), envio ao OBS por SRT,
observação da mesa física, automações, luz musical, assistente e linha do
tempo do culto. Desligado de fábrica; só no PC do som e só depois dos gates
presenciais. Ver [docs/som/README.md](docs/som/README.md).

## Como a pasta está dividida

| Pasta | O que é | Onde roda |
|---|---|---|
| [`web/`](web/) | A versão da web. Um **espelho** com senha: mostra o estado do culto e repassa pedidos. | VPS, em `ponte.igrejaparaiso.com.br` |
| [`pc/`](pc/) | A ponte de verdade. O **mesmo projeto em todo PC**; o que muda é o papel da máquina. | PCs da igreja |
| [`docs/`](docs/) | Como implantar e como as peças conversam. | — |

Quem chega agora ao projeto começa por
[`docs/PARA-A-SESSAO-DO-PC.md`](docs/PARA-A-SESSAO-DO-PC.md): o que mudou em 12/11/2026,
o que ainda não foi testado e o que falta fazer nos PCs da igreja.

A versão web serve os arquivos de `pc/` (as telas são as mesmas) e entrega a pasta
`pc/` em `.zip` no endereço `/baixar` — é assim que um PC novo recebe o projeto.

## Quem manda em quem

```
   celular / qualquer lugar                      rede da igreja
  ┌──────────────────────────┐        ┌────────────────────────────────────┐
  │  web/  (VPS, com senha)  │ ◄──────│  pc/  no PC do Holyrics (principal)│──► OBS · Holyrics · TV
  │  mostra e repassa        │  liga  │  mede, guarda, executa             │
  └──────────────────────────┘  a cada└───────────────▲────────────────────┘
                                 2 s                  │ leem o estado
                                        ┌─────────────┴──────────┐
                                        │ pc/ no notebook e no   │──► luz (PC do som)
                                        │ PC do som (secundários)│
                                        └────────────────────────┘
```

**A igreja liga para a web, nunca o contrário.** Não há porta aberta no roteador da
igreja. Se a internet cair, o culto não sente: o painel local continua, e a web passa
a dizer "sem contato com a igreja".

## O papel de cada máquina

Cada PC tem um `pc/maquina.yaml` (não versionado; veja `maquina.exemplo.yaml`):

- `holyrics` — o principal. Começa por um formulário (qual culto, que horas, quem veio)
  e pergunta uma coisa por vez.
- `transmissao` — o notebook do OBS. Apresenta-se e mostra o estado.
- `som` — o PC do Reaper. O mesmo, com os checks da mesa.

Qualquer máquina pode virar a principal trocando uma linha desse arquivo. **A troca é
manual**; não existe ainda eleição automática.

## O que NÃO está no repositório, de propósito

`config.yaml` (token do Holyrics, senha do OBS, chave da web), `maquina.yaml`,
credenciais do YouTube, logs, áudio e o acervo de letras. O `.gitignore` cuida disso;
os arquivos `.exemplo` mostram o formato.

## Erros no GlitchTip

As duas pontes mandam os erros não tratados para https://erros.kustertech.com
(projeto `ponte`), com `sentry-sdk` (`pc/ponte/erros.py`, o mesmo código nos dois
lados). Sem DSN nada é enviado. Antes de sair, o evento perde corpo, cookies,
cabeçalhos, query string, IP e variáveis locais, e e-mail, telefone, CPF e tokens
Bearer viram `[email]`, `[telefone]` etc. Testes: `python pc/_testar_erros.py`.

- Web (VPS): `SENTRY_DSN=...` em `/etc/ponte-web.env`, ambiente `web`.
- PC da igreja: `erros: dsn: "..."` no `config.yaml` (ou `SENTRY_DSN` no Windows),
  ambiente `pc`. O release é a versão do projeto (a impressão de `versao.py`).

## Base da igreja (passo A)

A Base guarda num lugar só os dados da igreja (configuração, cenas, cadastro de
aparelhos, modelo do templo, luzes do salão), com número de revisão, autor e
desfazer em cada mudança. No passo A ela anda **ao lado** dos arquivos de hoje: o
programa continua lendo `config.yaml`, `_ajustes.json` e os outros, e **nenhuma tela
muda**. O PC principal confere esses arquivos a cada 5 segundos e leva cada mudança
para a Base; os PCs secundários buscam a cópia no principal; o cofre leva a Base à
versão web, que guarda as 21 últimas revisões e ainda não a entrega ao instalador.
Desenho completo na
[especificação do Alicerce](../../docs/superpowers/specs/2026-12-20-ponte-alicerce-design.md).

Pastas novas, na pasta de dados da Ponte (a própria `pc/` nos PCs da igreja). A
atualização automática não toca nelas:

| Pasta | O que guarda |
|---|---|
| `base/` | Um JSON por documento, `segredos.json` (senhas, tokens e credenciais), `_rev.json` e o diário das mudanças em `revisoes/` |
| `registro/` | Um arquivo por dia (`AAAA-MM-DD.log`), uma linha por acontecimento: partida e parada, comandos, equipamentos, revisões, cópias e erros. Sem segredos; guarda 30 dias |
| `antes-da-base/` | Cópia dos arquivos originais, feita uma vez, na primeira importação |
| `este-pc/` | O pareamento deste PC com o principal (`par.json`) |

**Desligar:** `base: desligada` no `maquina.yaml` desliga a Base, o importador e a
cópia naquele PC. O registro continua. O padrão é ligada.

**Ordem da atualização:** a versão web vai antes dos PCs (é dela que eles se
atualizam). Uma web antiga trataria o `base.json` do cofre como um arquivo qualquer e
o entregaria ao instalador.

Roteiro da conferência na igreja:

1. Atualizar o PC principal e rodar `python verificar_base.py`. Esperado:
   `Base igual à configuração de hoje.`
2. Em cada PC secundário atualizado: gerar um código de pareamento no principal
   (Configurações › Aparelhos, perfil Acompanhar) e rodar
   `python parear_este_pc.py <código>`. Depois `python verificar_base.py`, que lista
   os caminhos em que aquele PC difere do principal; guardar essa lista, que é a
   entrada do passo B.
3. Rodar um culto normalmente.
4. Depois do culto, no principal: abrir `http://localhost:8700/api/base/estado` e
   conferir `"diferencas": []` e `"falhas": {}`; guardar o arquivo do dia em
   `registro/`.
5. O PC do som, enquanto estiver na versão antiga, fica fora deste roteiro.

### Base valendo (passo B)

No passo B a Base pode passar a ser a **fonte** de um documento: o programa lê e
grava pela Base, e o arquivo antigo vira um espelho que a Ponte reescreve a cada
mudança (é por ele que dá para voltar atrás sem perder nada). Cada documento tem a
sua marca; enquanto ninguém liga, tudo continua no arquivo, como no passo A.

No `maquina.yaml` de cada PC:

```yaml
base_valendo: [cores_salvas, luz_nomes]   # ou: todos
base_arquivo: [luz_nomes]                 # volta ao arquivo; vence o base_valendo
```

As variáveis `PONTE_BASE_VALENDO` e `PONTE_BASE_ARQUIVO` (nomes separados por
vírgula) passam por cima do `maquina.yaml`. `config` e `chegada` ficam sempre no
arquivo. Num PC secundário, `config` e `ajustes` também: são os do posto dele.
`/api/base/estado` mostra o modo de cada documento em `"modos"`.

Ver e desfazer mudanças, no PC principal, com a Ponte aberta:

```
python verificar_base.py --historico 20     # as 20 últimas revisões, com autor
python verificar_base.py --desfazer 57      # revisão nova que repõe o valor de antes da 57
```

#### Roteiro da igreja para o passo B

Nada muda nas telas ao atualizar: todo documento continua no arquivo. Antes de ligar
a Base como fonte, com todos os PCs já atualizados:

1. Em cada PC: `python verificar_base.py`. No principal, o esperado é
   `Base igual à configuração de hoje.`
2. Parear **de novo** cada PC secundário, agora com o perfil **pc**: no principal, gerar
   o código em Configurações › Aparelhos; no secundário,
   `python parear_este_pc.py <código>`. Um PC pareado antes com outro perfil só recebe a
   cópia, não grava. Depois, revogar o pareamento antigo dele.
3. No principal: `python verificar_base.py --sem-par 7` mostra os comandos dos últimos
   7 dias que chegaram sem identificação. Parear os aparelhos que aparecerem.

**Ensaiar num PC** (fora do culto): `base_valendo: todos` no `maquina.yaml` do principal
e, depois, no do secundário; reiniciar as duas Pontes. Salvar uma cor no secundário e
ver no principal. **Voltar:** `base_arquivo: todos` e reiniciar; os arquivos já têm o
último valor.

Se um secundário gravou sozinho enquanto o principal estava fora, o que só ele tinha fica
em `base/conflito/` naquele PC e aparece em `/api/base/estado` (`copia.conflito`). A Ponte
não junta sozinha.

## Instalar num PC novo

O jeito de um arquivo só: abrir `https://ponte.igrejaparaiso.com.br/instalar` no PC
novo, baixar o instalador e dar dois cliques. Ele traz o projeto e a configuração da
igreja guardada no cofre da versão web.

Sem internet, ou sem o cofre: no painel do PC do Holyrics, **Instalar em outro PC** baixa a pasta `pc/` em zip. Dentro
dela, `configurar-este-pc.bat` pergunta o papel da máquina e faz o resto. Detalhes em
[`pc/INSTALAR.md`](pc/INSTALAR.md).

## Passar os slides: pelo painel e pelo passador

**Pelo painel.** O painel do culto ao vivo mostra o que está aberto no Holyrics, seja o
que for: o slide atual, o próximo, a lista inteira com o atual destacado, e os botões
Anterior e Próximo (a barra de espaço também passa). Tocar num slide vai direto a ele.
Funciona no PC e no celular, na rede da igreja; pela versão web não se passa slide.
Se a Ponte estiver conduzindo uma música sozinha, passar à mão **assume** a letra, e
"Devolver" entrega de volta.

**Pelo passador (Logitech Spotlight).** O passador é um teclado: sozinho, só passa o
slide com a janela do Holyrics em foco. A Ponte, no PC principal, ouve o passador com
**qualquer janela em foco** e pede o próximo slide ao Holyrics.

- Só reage ao passador, reconhecido pelo receptor USB (`046D:C53E`). As mesmas teclas
  num teclado comum continuam sendo só teclas.
- Com o Holyrics em foco a Ponte fica quieta, porque ele já recebeu a tecla e passou
  sozinho; agir também passaria dois slides.
- O painel mostra, em "Telão e palco", se o receptor está conectado e qual foi o último
  clique.
- Para ver o que cada botão do passador manda: `python descobrir_passador.py` no PC do
  Holyrics. O que ele mostrar vai no bloco `passador` do `config.yaml` (fim do
  `config.exemplo.yaml`). De fábrica a Ponte espera "página abaixo" ou seta para a
  direita no botão de avançar, e "página acima" ou seta para a esquerda no de voltar.
- **Limite:** a Ponte ouve a tecla, não a tira de ninguém. A janela em foco também a
  recebe (um navegador pode rolar a página).
- **Nunca foi testado com o passador nem em Windows.** Ver a seção 15 de
  `docs/PARA-A-SESSAO-DO-PC.md`.

## O celular do músico e o roteiro intercalado

**O celular do músico.** No painel, em "Celular do músico", o operador gera um link que
vale só naquele culto (como o do pregador). Quem conduz o louvor abre no celular e vê a
música de agora, com tom, bpm e as partes em lista; entre músicas, vê o momento e o cartão
"Preparem" com a próxima música. Os botões: Próximo, Voltar, Repetir (a parte de agora),
tocar numa parte para pular para ela, e Próxima música, que precisa ser segurado por um
segundo porque **solta o VS**. Depois de cada toque aparece "Desfazer". Tudo o que o
músico faz fica no "Aconteceu agora" do painel ("Músico: repetiu o refrão").

**O VS e o interruptor.** Hoje o VS toca no Reaper do PC do som e quem dá o play é uma
pessoa. A Ponte passa a saber pedir "toque esta música", "vá para tal segundo" e "pare"
(`pc/ponte/vs.py`), mas isso vem **desligado** (`vs: { ativo: false }` no `config.yaml`):

- **Desligado:** os botões do músico mexem só no que é da Ponte. Com o tempo contado por
  ela (`relogio: { fonte: cronometro }`), pular e repetir movem esse tempo e a letra
  segue; senão, passam a letra do telão à mão.
- **Ligado para o navegador** (`driver: navegador`): a tela do painel que toca o áudio em
  ensaio obedece. É o que dá para ver funcionando sem a igreja.
- **Ligado para o Reaper** (`driver: reaper`): a ponte do PC do som busca os pedidos e
  manda no Reaper pela interface web dele (`pc/ponte/vs_reaper.py`). **Nunca rodou com um
  Reaper**, e o PC do som ainda roda a versão antiga da Ponte.

**O roteiro intercalado.** Quando o ChurchManager manda o campo `roteiro` (momentos e
músicas na ordem do culto), a coluna da ordem no painel passa a mostrar essa fila, com as
músicas entre os momentos, e "Próximo" segue por ela. Um momento de lá aciona o momento
daqui (câmera e luz) quando os nomes batem, ou pelo par escrito em `roteiro.momentos` do
config; sem par, o roteiro anda e nada é acionado. Sem o campo `roteiro`, o painel mostra
a ordem do culto de sempre. `pc/roteiro.exemplo.json` tem o formato, e
`cultos: { arquivo: roteiro.exemplo.json }` faz a Ponte ler dele, para ensaiar sem
internet.

## A TV do altar e as telas do PC

O retorno do altar é a tela do PC do Holyrics, transmitida pelo Sunshine e recebida pelo
Moonlight na TV (LG webOS), pelo Wi-Fi. Duas coisas davam problema, e a Ponte passou a
cuidar das duas.

**A TV liga e abre o retorno sozinha, na janela do culto.** Dentro da janela (de uma hora
antes do culto até meia hora depois do fim, ou o horário escrito em
`vigia_tv.janela_do_culto`), o PC principal:

1. fica olhando, de 5 em 5 segundos, se a TV está na rede. Enquanto não está, manda
   "ligar pela rede" a cada 30 segundos e o painel mostra "esperando a TV". Não há limite
   de tentativas nesta fase: é só olhar;
2. assim que a TV responde (ligada pela rede ou por alguém no controle), espera uns
   segundos e manda abrir o retorno;
3. só dá por certo quando o Sunshine registra que a TV entrou.

Se a TV for desligada e religada no meio do culto, o ciclo recomeça. O que não muda: com
**outro aplicativo na tela** da TV a Ponte não mexe; e se a TV responde mas o retorno não
conecta em três tentativas, ela para e pede uma pessoa (e volta a tentar quando a TV for
religada). Fora da janela do culto, vale a regra antiga: nunca liga a TV nem abre o que
ninguém abriu. Cada passo aparece no "Aconteceu agora".

- **Para a TV acordar pela rede** é preciso ligar na própria TV: Configurações > Geral >
  Dispositivos > Dispositivos externos > **"Ligar via Wi-Fi"** (o nome muda com o ano do
  modelo: "LG Connect Apps", "Mobile TV On"). Sem isso a Ponte só espera alguém ligar a TV
  no controle, e faz o resto. Pelo Wi-Fi nem toda LG acorda; pelo cabo de rede, sim.
- Na **chegada**, o item "TV do altar mostrando o retorno" fica verde só com a TV ligada,
  o retorno na tela dela e o Sunshine transmitindo. "Tentar de novo" refaz o ciclo.

**As telas do PC.** Quando o Windows reorganiza as telas (um monitor desligado, um cabo
HDMI solto ou encaixado, uma resolução trocada), o Sunshine pode passar a capturar a tela
errada. No menu Mais do painel, **"Esta é a disposição certa"** guarda a disposição de
agora. Daí em diante a Ponte avisa, em vermelho, quando ela muda, dizendo o que mudou, e
oferece **"Restaurar a disposição"**. Também avisa quando a tela escrita em `output_name`
do `sunshine.conf` deixou de existir. Restaurar não traz de volta um monitor desligado ou
sem cabo.

**A recomendação que resolve de vez: uma tela só para o retorno.** Enquanto o retorno
depender de um monitor de verdade, desligar esse monitor ou soltar o cabo dele derruba a
TV. Duas saídas, das quais a primeira é a mais simples:

- um **plugue HDMI fantasma** (um adaptador pequeno, que faz o PC achar que há um monitor
  1080p ligado) numa saída de vídeo livre do PC do Holyrics;
- ou um **driver de tela virtual** instalado no Windows.

Nos dois casos: estender a área de trabalho para essa tela, pôr nela a saída de retorno do
Holyrics, escrever o nome dela em `output_name` no `sunshine.conf`, e guardar a disposição
no painel. A tela do retorno passa a existir sempre, com ou sem monitor.

**Nada disto rodou com a TV, o Sunshine ou um Windows de verdade.** Ver a seção 18 de
`docs/PARA-A-SESSAO-DO-PC.md`.

## Letras e slides: o padrão vem do ChurchManager

Quando a Ponte lê o ChurchManager (`repertorio.fonte: cultos`), o editor de letra continua
lendo a letra colada, o PDF ou o link (`ler_mapa`: partes, ordem, repetições), mas as linhas
de cada parte passam pelo organizador do ChurchManager, com o **padrão de slide da igreja**
(caracteres por linha e linhas por slide, em Configurações › Louvor). Os slides da Ponte, o
texto para o Holyrics e os do painel saem iguais. Sem rede, vale o padrão local do
`config.yaml`, e a resposta de `/api/conteudo/mapa` diz isso em `padrao`.

A Ponte também busca, abre e grava letras no ChurchManager, com a mesma chave da leitura do
culto (`/api/conteudo/churchmanager/letras`). Trocar a letra de uma música que já tem os
tempos marcados lá pede confirmação, porque os tempos se perdem. Peça: `pc/ponte/letras_cm.py`.

## Os slides da Palavra, como imagem

O pregador monta os slides no ChurchManager, e ele manda para a Ponte um PNG pronto de
cada um. A API do Holyrics não recebe arquivos: só mostra o que já está na aba Imagens
dele. Então o PC principal **baixa os PNGs para uma subpasta da pasta de imagens do
Holyrics** (`Palavra`), sozinho, sempre que a palavra muda, e apaga os da versão
anterior (só os que ele mesmo pôs). Peça: `pc/ponte/slides_da_palavra.py`.

- O painel diz "Slides da Palavra prontos (13)", ou por que não estão.
- "Abrir os slides da Palavra", Anterior/Próximo, o celular do pregador e o passador
  mostram a imagem do slide. Sem imagem pronta (ou se o Holyrics recusar), o mesmo slide
  vai como texto, e o painel avisa. O culto não para por causa de uma imagem.
- Onde fica a pasta no disco: `palavra.pasta_no_disco` no `config.yaml`; sem isso a
  Ponte pergunta ao Holyrics onde ele está instalado. `python verificar_palavra.py`
  mostra o que ela achou.
- Teste: `python _testar_slides_da_palavra.py` (sem Holyrics e sem internet).

Ainda não rodou com o Holyrics de verdade: ver a seção 19 de
`docs/PARA-A-SESSAO-DO-PC.md`.

## "No ar" só quando o YouTube confirma

O OBS dizer que está enviando não quer dizer que o YouTube está recebendo. Já aconteceu
de o painel mostrar "no ar" com a transmissão parada do lado de lá. Com o OBS enviando, a
Ponte (no PC principal, se o YouTube estiver autorizado) passa a perguntar ao YouTube se o
envio chega e se a transmissão do dia está no ar, e compara com a chave que está no OBS
(`pc/ponte/recepcao.py`).

- O selo "No ar" só fica verde quando os dois concordam. Enquanto não dá para saber, fica
  âmbar ("Enviando · conferindo o YouTube").
- Depois de 30 segundos de envio, se algo estiver errado, aparece uma faixa vermelha e um
  item no "Aconteceu agora", com a saída a um toque:

| O que o painel diz | O que é | O botão |
|---|---|---|
| O YouTube não está recebendo | o OBS envia e nada chega | Reconectar o OBS |
| A chave do OBS é de outra transmissão | a transmissão de hoje espera outra chave | Usar a chave desta transmissão, e depois Reconectar o OBS |
| Chegando no YouTube, mas a transmissão não foi iniciada | o envio chega, mas ninguém vê | Iniciar no YouTube |

- **Nada acontece sozinho**: os botões pedem confirmação, e só existem na rede da igreja.
- Nos 3 primeiros minutos de envio a conferência é a cada 15 segundos; depois, a cada 2
  minutos. Num culto de duas horas isso gasta perto de 150 das 10.000 unidades diárias da
  cota do YouTube (somando o que a Ponte já consultava, uns 450).
- Se a Ponte não conseguir falar com o YouTube, ela diz que não conseguiu perguntar e
  **não** pinta o painel de vermelho.
- **Nunca foi testado com o YouTube de verdade.** Ver a seção 17 de
  `docs/PARA-A-SESSAO-DO-PC.md`.

## Estado em 12/11/2026

- **No ar no PC do Holyrics:** papéis, página por PC, guia pelo celular, letras por
  caracteres, pacote de instalação pelo painel.
- **No ar na VPS:** o espelho web com senha, em `https://ponte.igrejaparaiso.com.br`
  (contêiner `ponte-web`; ver [`docs/IMPLANTAR-NA-VPS.md`](docs/IMPLANTAR-NA-VPS.md)). A
  igreja ainda não foi ligada a ele.
- **Feito e testado só localmente (12/11/2026):** o painel do culto novo, que é a mesma
  tela no PC, no celular e em `ponte.igrejaparaiso.com.br/painel`, com comandos pela
  web; a atualização automática dos PCs; a tela de montar cena redesenhada; o estúdio de luz
  (`/estudio`), com animação por luz e limites de velocidade no motor. **Nada disso foi
  visto com refletor, OBS ou Holyrics de verdade.** As animações do estúdio só chegam à
  igreja depois que o PC do som for atualizado; até lá aparecem só na prévia da tela.
- **Feito e testado só localmente (19/11/2026):** o painel do culto ao vivo
  (`ao-vivo.html`, que passa a ser a tela de `/`): ordem com horários e atraso,
  equipamentos, imagem e números da transmissão, climas de luz, e o louvor conduzido
  pela ponte (Sozinho, Assumir, Segurar, Repetir o refrão). O painel anterior continua
  em `/painel-antigo`. **Nunca rodou com OBS, Holyrics ou refletor de verdade**; o que
  conferir na igreja está nas seções 12 e 13 de `docs/PARA-A-SESSAO-DO-PC.md`.
- **Feito e testado só localmente (19/11/2026):** a palavra no painel (slides do
  sermão, versículo pela referência), o celular do pregador (link que vale só naquele
  culto, pelo Wi-Fi e pela versão web) e a leitura das músicas do ChurchManager pelo
  contrato. **Os nomes das ações do Holyrics para versículo e texto não foram
  confirmados** (`python verificar_palavra.py` confere), e a leitura do ChurchManager foi testada só
  contra o formato, nunca contra o servidor.
- **Feito e testado só localmente:** instalador `configurar-este-pc`; o cofre da versão
  web e o envio da configuração pelo PC principal.
- **Escrito e ainda não testado num Windows:** `instalar-do-zero.ps1`, o instalador de
  um arquivo só que a versão web entrega em `/instalar`.
- **Feito, ainda não testado de verdade:** "Preparar transmissão" no YouTube, que cria
  a transmissão antes do OBS começar, com link fixo. Precisa de um teste com o OBS
  parado, porque cria um vídeo no canal.
- **Ainda não feito:** ligar o PC do Holyrics à versão web (chave no `config.yaml`),
  instalação no notebook, troca da versão antiga no PC do som, troca automática de
  principal.
