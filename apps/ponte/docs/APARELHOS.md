# Cadastro de aparelhos (`/aparelhos`)

Aqui se cadastra cada luz pelo **modelo**, pelo **modo** e pelo **endereço**. Ao ativar, a Ponte gera
sozinha os grupos de luz, as travas e os rótulos que já usava (`ponte/mapa_luz.py`). A fonte no código é
`pc/ponte/aparelhos.py`; as rotas ficam em `pc/ponte/aparelhos_rotas.py`.

## Subir esta versão não muda nada

O mapa v3 de produção ([MAPA-DMX-V3.md](MAPA-DMX-V3.md)) continua igual, byte a byte, **até alguém clicar em
Ativar** em `/aparelhos`. Sem o arquivo `aparelhos/atual.json`, a Ponte se comporta como antes. O teste de
ouro `_testar_aparelhos.py` [2] prova que a semente é igual ao v3, e uma partida sem cadastro foi comparada
byte a byte com o commit anterior.

## Como usar

1. Abra **Configurações › Cadastro de luzes** (`/aparelhos`) e escolha a luz.
2. Escolha o modelo, o modo e o endereço.
3. Leia os **problemas** (vermelho: bloqueiam o Ativar) e os **avisos** (âmbar).
4. Clique em **Revisar**, depois em **Ativar**, e confirme.

**Depois de mover uma luz, refaça a calibração dela** (Seguir e `/calibrar`). A tela de revisão avisa.

## Travas

Valem para cena, mesa por canal e rede, como no v3.

| Canal | Valor |
|---|---|
| `reset`, `lampada`, `macro`, `programa`, `vel_programa`, `modo`, `sem_uso` | sempre 0, nunca destravam |
| Estrobo | 0 |
| Faixas proibidas do obturador | 0 |
| `a_medir` | sem trava e sem rótulo |

Num modelo do catálogo nada muda: ele é protegido, e só a cópia é editável. Na cópia, a tela segura as
travas assim:

- o seletor de função fica desabilitado nos canais sempre 0 (inclusive `sem_uso`) e no estrobo;
- canal novo entra como `a_medir` (sem trava e sem rótulo; nenhum grupo o usa, só a mesa por canal);
- **Tirar o último** fica desabilitado quando o último canal tem trava ou faixa proibida;
- trocar a função de um canal com faixa proibida mantém a faixa.

O que a tela **não** impede: um modelo novo (ou um modo novo numa cópia) descreve o aparelho como o usuário
mandar. As funções que ele declarar como sempre 0 travam do mesmo jeito, mas a Ponte não tem como saber se a
descrição bate com o aparelho real. Por isso, confira o manual antes de ativar um modelo próprio.

## Grupos de luz

Com um cadastro ativo, os grupos de luz que ele gera trocam os de mesmo id do `config.yaml` (só na memória).
Saem do movimento:

- os grupos do v3 (`frente`, `barra`, `teto`, `cortina`) que o cadastro não gera, por exemplo quando todas
  as luzes do grupo foram tiradas ou o grupo foi renomeado;
- qualquer outro grupo do `config.yaml` que encoste em canais de luzes do cadastro.

Os modos de movimento que citam um grupo que saiu deixam de mexer nele. Um grupo próprio do `config.yaml`
que o cadastro não conhece e que não encosta em nenhuma luz continua valendo.

## Identificar

Acende a luz para você saber qual é.

- Branco a 30% por 20 s, com o botão **Apagar agora**.
- Pan e tilt ficam onde estão; o resto da luz vai a 0.
- É recusado durante a calibração e para o Beam.
- Em simulação, só desenha.
- Ao terminar, devolve os valores anteriores **só se a luz ainda mostra exatamente os valores do Identificar**
  (tudo ou nada). Se a cena mudou no meio, nada é devolvido.
- A confirmação diz: "Não use com culto acontecendo".

## PC do som

- O PC do som busca o cadastro no principal quando o hash muda.
- PC do som antigo (que não conhece o cadastro) recebe movimento `parado`, e o painel do operador avisa
  "Atualize o PC do som: ele ainda não conhece o cadastro".
- Se o PC do som abrir depois de um Ativar, ele aplica o cadastro do principal assim que a Ponte termina de
  abrir (tenta de novo a cada 30 s).
- Se a busca falhar, a luz nunca para.
- A cada busca do quadro, o PC do som conta ao principal qual cadastro aplicou (`aplicado=<hash>`, vazio
  quando não tem nenhum). Se for outro (recusou, falhou ao aplicar ou ficou num cadastro anterior), ele
  recebe movimento `parado` até aplicar o certo. O painel do operador avisa "O PC do som não aplicou o
  cadastro de luzes" e a tela `/aparelhos` mostra uma faixa vermelha. O motivo fica no registro do PC do
  som.
- Sem cadastro ativo no principal, nada disso muda o quadro.

## Voltar atrás

- **Voltar a uma versão** traz a versão escolhida como rascunho; depois é só **Ativar**.
- O primeiro **Ativar** guarda antes o mapa v3 como **versão 0**, que aparece na lista como
  "versão 0 (mapa v3)". Voltar a ela e ativar volta exatamente ao v3.
- Último recurso: apague `aparelhos/atual.json` e reinicie. A Ponte volta ao v3 fixo.
- Não existe botão "desligar". Cadastro corrompido ou de versão desconhecida é ignorado, com aviso, e a
  Ponte segue no v3.

## Beam

O Beam é uma luz do cadastro (HB1, modelo HB 230 7R, 20 canais), mas com motor próprio: quem escreve nos
canais dele é só a tela `/beam` ([BEAM-HB230.md](BEAM-HB230.md)), e o resto sai 0. Mover o HB1 no cadastro
move o endereço do Beam, e a tela `/beam` mostra o endereço em uso. Outra luz em cima dos canais do HB1 é
conflito e bloqueia o Ativar. Sem o HB1 no cadastro, os canais 209–228 continuam reservados ao Beam.

## Câmeras

- Só o **modelo** é cadastrado, pela "4K Conference Camera" (PTZ). A aba Câmeras é só de leitura.
- A câmera PTZ é controlada por `ponte/camera_ptz.py` e pela tela `/camera`, configuradas por `camera_ptz`
  no `config.yaml`. O cadastro só registra o modelo e ainda não alimenta esse controle.

## Onde ficam os arquivos

A pasta `aparelhos/` fica na pasta de dados da Ponte (rascunho, `atual.json` e versões). Está no
`.gitignore` e guarda as **40** últimas versões. O `config.yaml` nunca é reescrito por esta tela.

Testes sem equipamento: `python _testar_aparelhos.py` e `python _testar_aparelhos_rotas.py`.
