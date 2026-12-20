# Ponte do Culto: Alicerce (etapa 1 de 7)

Data: 20/12/2026. Escopo: `apps/ponte/pc` e `apps/ponte/web`. Parte do desenho
geral em
[2026-12-20-ponte-base-unica-macro-design.md](./2026-12-20-ponte-base-unica-macro-design.md),
aprovado pelo dono no canvas: https://claude.ai/artifact/6yXrSm4mGAfxHcivo2fJXa

## 1. Por quê

Os dados da igreja estão espalhados e misturados com o programa:

- `config.yaml`, escrito à mão, com `_ajustes.json` por cima (37 campos que a
  tela de Configurações sabe mudar);
- 39 arquivos `_*.json` na raiz, que misturam configuração da igreja, estado
  do culto do dia, estado só daquela máquina e credenciais;
- `looks_salvas.yaml`, `patch.yaml` e `chegada.yaml`;
- as pastas `aparelhos/` e `templo/` e o arquivo das luzes do salão;
- constantes no código.

Tudo mora na pasta do programa (`DADOS = RAIZ` em `app.py`). Três listas
escritas à mão dizem o que é da igreja: a da atualização (`ponte/versao.py`),
a do cofre (`ponte/cofre.py`) e a do instalador. Elas já não batem: um PC
montado pelo cofre nasce sem o cadastro de aparelhos, sem o modelo do templo e
sem as luzes do salão. Só o PC principal salva ajustes, só os 37 campos têm
histórico, e não existe arquivo de registro do que a Ponte fez.

As etapas seguintes (ajustar de longe, PC que se prepara sozinho, uma casca
só) dependem de existir um lugar único para esses dados, com autor em cada
mudança e cópia em todo PC.

## 2. Pronto quando

1. O culto roda igual. Nenhuma tela muda nesta etapa.
2. Um ajuste salvo num PC aparece nos outros em até 10 segundos na rede da igreja.
3. Toda mudança na Base tem autor, data e desfazer.
4. Um PC novo recebe a Base inteira, incluindo cadastro de aparelhos, modelo do
   templo e luzes do salão.
5. Existe um arquivo de registro por dia, sem segredos.
6. Os testes offline passam, e a conferência no PC da igreja mostra zero
   diferença entre a configuração de hoje e a que a Base gera.

## 3. Decisões técnicas

| Tema | Decisão |
|---|---|
| Formato | Arquivos JSON, um documento por arquivo. A Ponte continua sem banco |
| Formato dos documentos | Os de hoje, sem mudar a forma. Muda o lugar, o caminho de gravação (um só) e o que acontece em volta: revisão, autor e cópia. Reorganizar por área fica para a etapa 3, tela por tela |
| Quem escreve | Só o posto principal. Os outros PCs pedem a ele e recebem a cópia. Um escritor só: nunca há conflito para resolver |
| O programa | A Base gera o `_config` que o `app.py` já lê. As rotas e as telas não mudam |
| Entrada | Em três passos (seção 9): em paralelo, depois valendo documento por documento, depois limpeza |
| Conexões | O sentido não muda: secundário busca no principal, principal entrega à web |
| Segredos | Num documento à parte, que nenhuma tela recebe e que nunca vai para o registro |

## 4. Os quatro lugares

Cada arquivo de dados de hoje recebe um dos quatro destinos do desenho geral.

| Lugar | Pasta | Exemplos do que vai para lá |
|---|---|---|
| Base | `base/` | `config.yaml` (sem os segredos) e `_ajustes.json`, `looks_salvas.yaml`, `patch.yaml`, `chegada.yaml`, `aparelhos/`, `templo/`, grupos e cenas das luzes do salão, posições da câmera, movimentos e trajetos criados, marcas do palco, calibrações, nomes e cores das luzes, pessoas e aparelhos pareados |
| Segredos | `base/segredos.json` | Token do Holyrics, senha do OBS, chaves do ChurchManager e da web, credenciais do YouTube, credencial das luzes do salão |
| Hoje | `hoje/` | Lista e ordem do culto, plano do dia, palavra e slides do dia, progresso do Preparar, encerramento, estado do operador, "aceitar comandos pela web" |
| Este PC | `maquina.yaml` e `este-pc/` | Posto, nome e principal (já em `maquina.yaml`), marca de atualização em andamento, cópia da chave que estava neste OBS, último quadro de luz |

Mídia (vídeos, áudios, projetos do Teatro, gravações do som) não é
configuração: continua em arquivos, fora da Base, como hoje.

A lista fechada é a primeira tarefa do plano: um catálogo em código com todos
os arquivos de dados, cada um com o seu destino. Um teste varre o código atrás
de nomes de arquivos de dados e falha se algum não estiver no catálogo. É esse
catálogo que substitui as três listas escritas à mão.

## 5. A Base

### 5.1 No disco

```
base/
  <documento>.json           um por documento do catálogo
  <documento>.anterior.json  a versão de antes da última gravação
  segredos.json
  _rev.json                  identidade da Base e número da última revisão
  revisoes/AAAA-MM.jsonl     diário das mudanças
```

`base/`, `hoje/`, `este-pc/`, `registro/` e `antes-da-base/` entram nas pastas
que a atualização nunca toca. Levar os dados para fora da pasta do programa
fica para a etapa 4, junto com o instalador.

### 5.2 Revisão

Cada gravação soma um à revisão e acrescenta uma linha ao diário:

```json
{"rev": 418, "quando": "2026-12-27T18:42:10-03:00",
 "quem": {"pessoa": "Paulo", "aparelho": "Celular do Paulo", "posto": "Projeção"},
 "documento": "config",
 "mudancas": [{"caminho": ["luz", "frente", "endereco"], "antes": 97, "depois": 113}]}
```

- Em documento de segredos, e em qualquer caminho com nome de segredo (senha,
  token, chave), `antes` e `depois` não são gravados.
- Guardam-se 12 meses de diário.
- Desfazer é uma revisão nova que repõe o valor de antes. Nada some do diário.
- Mudança que não passa na validação é recusada inteira, e nada é gravado.

### 5.3 O módulo

`ponte/base/` com uma interface pequena:

| Função | O que faz |
|---|---|
| `ler(documento)` | Cópia do documento |
| `gravar(documento, dados, quem)` | Valida, grava de forma atômica, soma a revisão, escreve no diário |
| `mudar(documento, caminho, valor, quem)` | O mesmo, para um valor só |
| `desfazer(rev, quem)` | Revisão nova com o valor de antes |
| `desde(rev)` | As revisões depois de `rev`, ou os documentos inteiros se o pedido for antigo demais |
| `aplicar_de_fora(revisoes)` | Usada pelo PC secundário para gravar o que veio do principal |
| `como_config()` | O dicionário que `carregar_config()` devolve hoje |

A validação reaproveita o que já existe: os validadores de
`ponte/ajustes.py` (`CAMPOS`), o `validar` do cadastro de aparelhos e os das
cenas. Documento sem validador próprio só precisa ser JSON bem formado e do
mesmo tipo de antes.

### 5.4 Escrita atômica e arquivo ruim

Gravação em arquivo provisório e troca, como já se faz. Cada documento mantém
a versão anterior ao lado. Se um documento não abrir, a Base usa a anterior,
registra e avisa. A Ponte nunca sobe com um documento vazio no lugar de um que
existia.

## 6. Importar o que existe

Na primeira partida sem `base/`, o importador lê os arquivos de hoje e cria a
Base na revisão 1, com autor "importação". Os originais são copiados para
`antes-da-base/AAAA-MM-DD/` e continuam onde estão.

O `config.yaml` entra como o documento `config`, sem as chaves que são segredo,
que vão para `segredos.json`. O `_ajustes.json` entra como o documento
`ajustes`. Os dois continuam separados, porque "voltar ao padrão" num ajuste
depende disso; `como_config()` junta os dois pelo mesmo caminho de hoje.

Enquanto um documento não vale pela Base (passo A da seção 9), o arquivo
antigo é a fonte: o principal confere se ele mudou a cada 5 segundos e
leva a mudança para a Base como uma revisão. Se a mudança veio de uma tela, o
autor é quem pediu; se alguém editou o arquivo à mão, o autor é "arquivo
editado à mão". Assim o costume de hoje continua funcionando e já ganha
histórico e cópia.

Se a importação de um documento falhar, só aquele fica de fora: o arquivo
antigo continua valendo, os outros seguem, e o motivo vai para o registro.

## 7. Cópia em todo PC e na nuvem

**Secundário busca no principal.** A cada 5 segundos, o PC secundário pede ao
principal as revisões depois da sua e as grava em `base/`. É o mesmo desenho
do seguidor da luz: conexão de saída de quem está atrás. Sem o principal, o
secundário segue com a última cópia, e o estado dele diz há quanto tempo a
Base não chega. O PC secundário se identifica com um pareamento feito uma vez.
No passo A os segredos não viajam entre PCs: vão só do principal para a web,
como hoje.

**Gravar num secundário.** Hoje a tela recusa ("isso só pode ser feito no PC
da projeção"). Passa a encaminhar o pedido ao principal, com a identidade de
quem pediu, e a mostrar o resultado quando a revisão nova chega.

**Principal entrega à web.** O cofre passa a entregar a Base como um pacote
só, com todos os documentos e o número da revisão, quando a revisão muda. A web guarda a última
e as 20 anteriores, e continua entregando só a quem tem um código de
instalação. Nesta etapa a web guarda e não altera.

**Principal fora.** Outro PC assume como hoje, trocando o principal em
`maquina.yaml`, e segue com a sua cópia. Quando o antigo volta, vale a revisão
mais alta. Mudanças que só o antigo tinha ficam guardadas em `base/conflito/`
e avisadas; a Ponte não mistura sozinha.

## 8. Pessoas, aparelhos e registro

### 8.1 Pessoas e aparelhos

Hoje `ponte/acesso.py` pareia aparelhos por código de seis dígitos, com os
perfis operador, supervisor e acompanhar, e guarda a lista só naquele PC.

- A lista vira o documento `pessoas` da Base: pessoas (nome e perfil) e
  aparelhos (nome, de quem é, quando entrou, último uso). O servidor continua
  guardando só o resumo do segredo do aparelho. Parear num PC vale em todos.
- Entram os perfis Dono e Técnico, que a etapa 3 usa. Os aparelhos pareados
  hoje são importados com o perfil que têm, e o comportamento deles não muda.
- O próprio PC continua sendo o operador local do seu posto.
- Cada PC da Ponte também tem identidade: entra na Base com um código, uma
  vez, e passa a se identificar ao principal.
- Todo comando e toda gravação levam quem pediu até o registro e o diário.

A proteção das rotas antigas (`operador.proteger_rotas_antigas`) passa a vir
ligada, depois de uma conferência: o registro lista os aparelhos que usaram
essas rotas num culto, para que sejam pareados antes.

### 8.2 Registro

`registro/AAAA-MM-DD.log`, uma linha JSON por acontecimento, 30 dias:

- partida e parada, com a versão do programa e o posto;
- cada equipamento que caiu ou voltou;
- cada comando: o quê, quem, resultado e quanto levou;
- cada revisão da Base e cada cópia recebida ou entregue;
- erros, com o rastro.

Todo texto passa pelo `limpar` de `ponte/historico.py`, que tira o que parece
segredo. O histórico por culto, que as telas já mostram, continua como está;
o registro é o arquivo para investigar depois.

## 9. Entrega em três passos

Cada passo é uma entrega separada, pela `qa` e depois pela `main`.

**A. Em paralelo.** A Base é criada e acompanha os arquivos. Cópia entre PCs e
para a web ligadas. Registro ligado. O programa continua lendo os arquivos de
hoje. A cada partida, a Ponte compara `como_config()` com `carregar_config()`
e registra só os caminhos que diferem, sem valores. Roda-se ao menos um culto
assim.

**B. Valendo, documento por documento.** Com zero diferença num culto, cada
documento passa a ser lido e gravado pela Base. O catálogo diz quais já
viraram, e cada módulo troca a sua leitura e a sua gravação pelas duas
chamadas da Base, com o seu teste. Os PCs secundários passam a ler a cópia
deles. Voltar atrás é mudar a marca do documento no catálogo.

**C. Limpeza.** O cofre antigo, as três listas escritas à mão e a leitura dos
arquivos antigos saem. Os originais ficam em `antes-da-base/`.

O PC do som, enquanto estiver na versão antiga, continua como hoje e não
bloqueia nenhum passo.

O primeiro plano de implementação cobre o passo A. Os passos B e C ganham o
seu plano depois do culto em paralelo, porque dependem do que ele mostrar.

## 10. Arquivos

| Arquivo | O que muda |
|---|---|
| `pc/ponte/base/` (novo) | A Base, o catálogo de documentos, o importador e a cópia entre PCs |
| `pc/ponte/registro.py` (novo) | O registro em arquivo |
| `pc/ponte/acesso.py` | Pessoas e aparelhos na Base; perfis Dono e Técnico |
| `pc/ponte/cofre.py` | Entrega a Base |
| `pc/ponte/versao.py` | Pastas de dados fora da atualização, vindas do catálogo |
| `pc/app.py` | `carregar_config()` pela Base quando o documento já vale; rotas `/api/base/*`; encaminhar gravação ao principal; identidade até o registro |
| `web/app.py` | Guardar a Base e entregá-la ao instalador |
| `pc/verificar_base.py` (novo) | Conferência no PC da igreja: caminhos que diferem, sem valores |

## 11. Testes

No formato de hoje (`_testar_*.py`, dentro de `rodar_testes_offline.py`):

- Base: gravação atômica, revisão, diário, desfazer, validação que recusa,
  documento ruim que cai para o anterior.
- Catálogo: o teste que varre o código e falha com arquivo de dados sem destino.
- Importador: uma pasta de exemplo com todos os arquivos de hoje, com valores
  falsos; `como_config()` tem de ser igual ao `carregar_config()` de hoje.
- Cópia: duas Bases em pastas temporárias; revisões, pedido antigo demais,
  principal fora, volta do principal com divergência.
- Pessoas: importação dos aparelhos pareados, perfis, parear num e valer no outro.
- Registro: uma linha por acontecimento, rodízio de 30 dias, nenhum segredo.
- Duas Pontes na mesma máquina, com `PONTE_CONFIG` e `PONTE_PORTA`, para ver
  um ajuste salvo numa aparecer na outra.

Na igreja: `verificar_base.py` nos PCs, um culto no passo A com zero
diferença, e depois um culto no passo B.

## 12. Fora desta etapa

- Telas novas, inclusive a de Ajustes, a de pessoas e a do histórico de mudanças.
- Ajustar pela web.
- Reorganizar os documentos por área.
- Tirar os dados da pasta do programa.
- Instalar ou atualizar o PC do som.
