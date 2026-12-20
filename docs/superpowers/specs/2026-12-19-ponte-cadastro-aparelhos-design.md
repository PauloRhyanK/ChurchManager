# Ponte do Culto: cadastro de aparelhos por modelo

Data: 19/12/2026. Escopo: `apps/ponte/pc`. Protótipo aprovado pelo dono:
https://claude.ai/artifact/CCxCx7wXVM47tsCG2vDtMQ

## 1. Por quê

No mapa DMX v3 (16/12/2026), cada luz ganhou endereço próprio, mas os
endereços, os canais e as travas ficaram fixos no código (`ponte/mapa_luz.py`:
`GRUPOS`, `TAMANHO`, `TRAVAS`, `ROTULOS`; `ponte/beam.py`: `BASE`). Mudar uma
luz exige editar código e atualizar os dois PCs. O dono quer uma tela "super
simples de mexer". Nela, configurar uma luz é escolher **modelo → modo →
endereço inicial**, com uma visão dos 512 canais. Câmeras de modelos
diferentes também entram no cadastro.

Pronto = tela `/aparelhos` funcionando em simulação, com testes passando e PR
para `qa`. Produção só com o OK do dono.

## 2. Decisões do dono (19/12/2026)

| Tema | Decisão |
|---|---|
| Escopo | Luzes completas. Câmeras só no cadastro, sem controle: a Ponte não comanda câmera hoje |
| Catálogo | Editável na tela. Os 5 modelos do catálogo v3 vêm protegidos: para mudar, duplica |
| Arquitetura | O cadastro vira a fonte e **gera** o que os drivers já leem; os drivers não mudam |
| Referência | `catalogo-mapa-dmx-v3.pdf` (16/12/2026) é a semente do catálogo |
| Identificar | Branco a 30% por 20 s, sem mover nem piscar, com as travas valendo |
| Forma | A do protótipo: abas Luzes, Câmeras e Modelos; rascunho → revisar → ativar |

## 3. O que o cadastro guarda

Um JSON versionado, `aparelhos/atual.json` na pasta de dados do PC. Usa o
mesmo esquema do desenho do templo: `rascunho.json`, `versoes/` (40 últimas) e
um ativo que só muda por **Ativar**.

```json
{
  "formato": 1, "versao": 3, "atualizado_em": "2026-12-19T20:00:00",
  "modelos": { "minha-par-7ch": { "...": "só os modelos criados na tela" } },
  "grupos": [
    { "id": "teto", "nome": "Móveis", "passos": [1, 0, 0, 2, 2, 1] },
    { "id": "frente", "nome": "Frente", "sem_movimento": true }
  ],
  "luzes": [
    { "id": "T3", "modelo": "st-710", "modo": "14CH", "endereco": 145, "grupo": "teto", "equipamento": "teto-3" }
  ],
  "cameras": [
    { "id": "cam-1", "nome": "Câmera 1", "modelo": "camera-generica", "fonte_obs": "Câmera 1", "equipamento": "camera-1" }
  ]
}
```

### 3.1 Modelo

Um modelo tem `id`, `nome`, `categoria` (`luz` ou `camera`), `confianca`
(`conferido`, `manual`, `a_medir`), `fonte` (de onde veio a tabela) e
`protegido`. Uma luz também tem `modos`, cada um uma lista ordenada de canais
(o deslocamento é a posição na lista):

```json
{ "funcao": "obturador", "aberto": 255, "proibido": [[135, 239]], "nota": "135–239 = estrobo" }
```

- `funcao` vem de uma lista fixa: `forca`, `vermelho`, `verde`, `azul`,
  `branco`, `ambar`, `pan`, `pan_fino`, `tilt`, `tilt_fino`, `vel_pan_tilt`,
  `obturador`, `estrobo`, `cor_pronta`, `vel_cor`, `gobo`, `prisma`,
  `prisma_giro`, `frost`, `foco`, `vel_foco`, `vel_gobo`, `macro`, `programa`,
  `vel_programa`, `modo`, `reset`, `lampada`, `sem_uso` e `a_medir`. `a_medir` é
  canal ainda não testado: não trava e não ganha rótulo, como hoje os canais
  +4 a +15 da frente, que o teste de 5 minutos da página 3 do catálogo usa.
- Cada canal pode ter `rotulo`, o texto da mesa por canal. Sem ele, vale o
  nome da função, mais " (travado)" quando trava.
- **Travas:**
  - `reset`, `lampada`, `macro`, `programa`, `vel_programa`, `modo` e
    `sem_uso` são **sempre 0**. A tela não deixa destravar.
  - Qualquer outro canal pode ter `"sempre_zero": true`, como a cor pronta
    e a velocidade da cor do ST-710.
  - `estrobo` é sempre 0 para cena, mesa e rede. Só o efeito Estrobo, por
    clique, escreve nele, como hoje na cortina.
  - `proibido` lista as faixas que saem como 0 (o obturador do ST-710 entre
    135 e 239).
- Canal novo num modelo criado na tela começa como `sem_uso`, ou seja,
  travado. Um canal só destrava quando alguém diz o que ele faz.
- `motor: "beam"` marca um aparelho comandado por motor próprio: todos os
  canais dele são só do `MotorBeam`. Hoje é só o HB 230 7R, e o cadastro
  aceita no máximo uma luz com esse modelo.

**Câmera (pedido de 19/12/2026: modelos de câmera feitos a partir do
documento).** Uma câmera usa o mesmo formato de modelo:

- `recursos` diz o que ela tem: `pan`, `tilt`, `zoom`, `foco`, `iris`,
  `presets` (quantos) e `tally`;
- `ligacao` (`hdmi`/`sdi`/`ndi`/`usb`/`rede`) e `protocolo`
  (`nenhum`/`dmx`/`visca`/`onvif`/`ndi`);
- **mapa de canais:** quando o manual traz uma tabela de canais ou de
  comandos, o modelo ganha `modos` com a lista de canais, como numa luz. A
  função vem de uma lista própria de câmera: `pan`, `pan_fino`, `tilt`,
  `tilt_fino`, `zoom`, `foco`, `iris`, `velocidade`, `chamar_preset`,
  `gravar_preset`, `reset`, `sem_uso`. Valem as mesmas travas: `reset`,
  `gravar_preset` e `sem_uso` ficam sempre 0;
- câmera de rede (ONVIF, VISCA sobre IP) não tem canais DMX: o "mapa" dela
  é a lista de `controles`, cada um com função, faixa e observação (ex.: pan
  de -1 a 1, tilt de -0,33 a 1, zoom de 0 a 1, preset de 1 a 128, Home). A
  luz da câmera no cadastro guarda o endereço de rede (IP e porta);
- câmera com `protocolo: "dmx"` ganha endereço e entra no **mapa 1–512**
  igual a uma luz, com os mesmos conflitos;
- os modelos das câmeras da igreja eu crio a partir do documento que o dono
  mandar, e eles entram protegidos no catálogo embutido. A tela também deixa
  criar um modelo à mão, como nas luzes.

Nesta etapa a Ponte não comanda a câmera: o modelo serve para cadastrar,
desenhar o mapa de canais e reservar os endereços.

### 3.2 Catálogo embutido (protegido)

Vem do código (`ponte/aparelhos_catalogo.py`), tirado do catálogo v3:

| id | Modelo | Modos | Confiança |
|---|---|---|---|
| `sog-h200rgb` | SOG-H200RGB (frente) | 16CH: R G B W "a confirmar", +4 a +15 `a_medir` | a medir |
| `sog-1465` | SOG-1465 (fixa) | 9CH conferido em 17/12: R G B W Âmbar, +5 a +8 sem uso | conferido |
| `st-710` | ShowTech ST-710 | 14CH (atual) e 9CH (antigo) | manual + medido |
| `hb-230-7r` | HB 230 7R (Beam) | 20CH e 16CH, `motor: "beam"` | manual + testado |
| `pls-propar` | PLS Super ProPar (cortina) | 9CH: força, estrobo, programa, velocidade, R G B W Âmbar | medido |
| `camera-generica` | Câmera (modelo a preencher) | — | — |
| `ptz-4k-conference` | "4K Conference Camera" (PTZ do teto, OEM genérica, firmware V252) | ONVIF sem senha na porta 8000: pan -1..1, tilt -0,33..1, zoom 0..1, foco e exposição AUTO/MANUAL, 128 presets + Home; vídeo SDI (placa NEOiD → "Blackmagic - Camera" no OBS) e RTSP `:554/stream/main` e `/sub` por TCP; manias: `AbsoluteMove` só sem `<Speed>`, `ContinuousMove` só para com `Stop` | conferido na rede em 19/12 (`cameras-ponte.md`) |

Quando uma atualização corrige um modelo protegido (por exemplo, a frente
depois de medida), o cadastro passa a usar a versão nova. A revisão ao ativar
mostra o que mudou nos canais.

### 3.3 Grupo

O `id` do grupo é o nome que o código já usa (`frente`, `barra`, `teto`,
`cortina`). Cenas, movimentos, o estrobo do `teto`, a luz musical e o pacote
do teatro procuram esses nomes. Grupos novos ganham um id novo. A tela mostra
o `nome` ("Fixas do teto", "Móveis"). Ficam no grupo só o que é dele:
`passos` (quem gira junto) e `sem_movimento`.

**Regra:** um grupo só junta luzes de **mesmo modelo e modo**, porque os
drivers tratam o grupo como "mesmos deslocamentos". Se misturar, a tela avisa
e Ativar fica bloqueado.

## 4. O que o cadastro gera (a ponte com o código de hoje)

`aparelhos.derivar(cadastro)` gera, de forma pura e testável:

1. **`grupos_de_luz`**, no formato de `mapa_luz.GRUPOS`, com `nome`, `luzes`,
   `bases` e os deslocamentos por função:

   | Gerado | Vem de |
   |---|---|
   | `brilho` | `forca` |
   | `obturador` | `obturador`; sem ele, `estrobo` (a cortina) |
   | `aberto` | `aberto` do canal obturador |
   | `pan`, `tilt` | `pan`, `tilt` |
   | `paleta` | R, G, B, W, Âmbar, na ordem, só os que existem; não sai para modelo `a_medir` (a frente) |
   | `cores` | a mesma lista, só quando o modelo não tem força nem obturador (a cor é a intensidade) |
   | `passos`, `sem_movimento` | o grupo |

2. **Travas:** os canais sempre 0, os canais de estrobo e as faixas
   proibidas, já em endereço absoluto.
3. **Rótulos** da mesa por canal: "T3 obturador", "F1 sem uso (travado)" e
   "Beam (só pela tela Beam)".
4. **Endereço e tamanho do Beam**, vindos da luz com `motor: "beam"`.
5. **Vínculos do desenho do templo:** `dmx-<endereço>` para cada luz com
   `equipamento`, e os canais do tipo de equipamento.

**Teste de ouro:** a semente (o v3 de hoje transformado em cadastro) gera
`grupos_de_luz`, travas, rótulos e Beam **idênticos**, sem exceção, a
`GRUPOS`, `TRAVAS`, `ROTULOS`, `beam.BASE` e `beam.CANAIS`.

### 4.1 Onde entra

- `mapa_luz.py`:
  - ganha `usar(derivado)`. `GRUPOS`, `TAMANHO`, travas, estrobos e
    obturadores passam a sair do derivado ativo, e as constantes atuais
    viram a semente e o plano B;
  - `seguro()`, `proteger()`, `rotulos()` e `adaptar_modelo()` leem o estado
    em uso;
  - a conversão do mapa antigo (`ANTIGO`, `traduzir`, `adaptar_config`)
    continua igual, porque ela traduz 08/11 → v3, que é história.
- `carregar_config()` em `app.py`, depois de `adaptar_config`: se este PC tem
  cadastro ativo, os grupos gerados substituem os de mesmo id em
  `grupos_de_luz`. Os outros grupos do config continuam lá.
- `beam.py`: `BASE` e `CANAIS` passam a ser ajustáveis por
  `beam.usar_endereco(base, canais)`. As funções já leem os valores na hora
  da chamada.
- Sem cadastro ativo, tudo fica exatamente como hoje.

### 4.2 Ativar sem reiniciar

**Ativar** valida o rascunho, guarda a versão anterior e aplica em memória:
`_config["grupos_de_luz"]`, `mapa_luz.usar(...)` e `beam.usar_endereco(...)`.

O motor de movimento recebe os grupos ao nascer. Por isso ganha
`Movimento.trocar_grupos(grupos)`: troca os grupos sob o lock e **para o
movimento em curso** (a cena fica). A revisão avisa: "um movimento no ar vai
parar".

Mudança só de nome (da luz ou do grupo) não para nada.

### 4.3 PC do som

Hoje o PC do som segue o quadro do principal, mas aplica as travas e move as
cabeças com o config **dele**. Com o cadastro:

- o `/api/luz/quadro` ganha a chave `aparelhos: {"versao": n, "hash": "…"}`
  para quem pede `sabe=…,aparelhos`;
- quando a versão ou o hash muda, o seguidor busca `GET /api/aparelhos/ativo`,
  valida, guarda uma cópia local e aplica, do mesmo jeito que o principal;
- **PC do som antigo** não pede `aparelhos` e continua no v3 fixo. Isso está
  certo enquanto os endereços forem os do v3. Se o cadastro mudar um
  endereço com o PC do som antigo ligado, o painel avisa "Atualize o PC do
  som" (como já faz com o `mapa3`), e a revisão ao ativar mostra o mesmo
  aviso antes do botão;
- se o principal some, o PC do som continua com a última cópia que guardou.

## 5. Telas

Rota `/aparelhos`, link no menu da luz. Tudo segue o protótipo.

**Luzes**
- Mapa 1–512 com as cores do grupo. Conflito em vermelho. A luz escolhida
  fica contornada. Passar o mouse mostra o dono do canal.
- Luzes em botões por grupo. Toque abre a ficha.
- Ficha:
  - modelo em botões, modo em botões, endereço com − e +;
  - "No aparelho: d145, modo 14CH";
  - lista de canais com o número real (cadeado em "sempre 0", faixa
    perigosa em âmbar);
  - aviso de conflito com "Usar <primeiro livre>";
  - aviso de grupo misturado;
  - botões "posicionar no desenho" (abre `/templo` no modo Modelo, com o
    aparelho escolhido), **Identificar** e **Tirar do cadastro**.
- **Nova luz:** modelo → modo → nome e grupo. O endereço vem sugerido: o
  primeiro bloco livre que caiba.

**Rascunho → Revisar e ativar**
- A revisão lista cada mudança ("T3: endereço 145 → 281") e avisa:
  - cenas salvas que usavam os canais antigos ficam sem efeito na luz que
    mudou;
  - um movimento no ar vai parar;
  - o PC do som está desatualizado.
- Com conflito, Ativar não aparece.
- **Voltar a uma versão** traz a versão como rascunho.

**Câmeras**
- Cartões com nome, modelo (em botões), fonte no OBS e "posicionar no
  desenho".
- Ao escolher o modelo, o cartão mostra o que ela tem (PTZ, zoom, presets,
  ligação) e o mapa de canais dela.
- Câmera DMX: endereço com − e +, o primeiro livre sugerido, e ela aparece
  no mapa 1–512.
- Sem tela de presets nem botões de mover: isso já existe fora do git (§10).
- A semente cadastra a PTZ do teto: modelo `ptz-4k-conference`,
  192.168.1.189:8000, fonte no OBS "Blackmagic - Camera".

**Modelos**
- Lista com "N luzes usam".
- Os protegidos mostram os canais só para leitura e o botão **Duplicar**.
- Os do usuário mostram a função de cada canal numa lista, a faixa proibida
  e o valor aberto quando houver, e os botões **Adicionar canal**, **Tirar o
  último** e **Novo modo**.
- Um modelo em uso não pode ser apagado.

Textos em pt-BR, ícone com dica ao passar o mouse, pouco texto, alvos de
44 px. Funciona no celular: o mapa diminui e a ficha desce para baixo da
lista.

## 6. Identificar

`POST /api/aparelhos/identificar {"luz": "T3", "confirmado": true}`

- **Simulação** (`PONTE_SIMULAR` ou config isolado): acende só no desenho e
  não manda nada.
- **Real:**
  - pede confirmação na tela: "Isto acende T3 de verdade no templo. Não use
    com culto acontecendo."
  - sobrepõe ao quadro no ar só os canais daquela luz: força 255 (ou
    obturador no valor `aberto`), branco 77 (sem branco: R, G e B 77, que é
    30%) e o resto da luz em 0. Pan e tilt ficam como estão;
  - tudo passa por `mapa_luz.seguro()`;
  - depois de 20 s, ou com "Apagar agora", volta exatamente o quadro
    anterior;
  - recusado durante a sessão de calibração e para o Beam, que tem o
    "conferir" da tela dele;
  - uma luz de cada vez: pedir outra apaga a primeira.
- **Não existe hoje** um sinal confiável de "culto acontecendo". Por isso a
  regra "só fora do culto" fica como a frase de confirmação, e não como um
  bloqueio. Se a Ponte ganhar esse sinal, o Identificar passa a respeitá-lo.

## 7. Rotas (Blueprint em `ponte/aparelhos_rotas.py`)

| Rota | Faz |
|---|---|
| `GET /aparelhos` (+ `.js`, `.css`) | a tela |
| `GET /api/aparelhos` | ativo, rascunho, catálogo, validação, avisos, mapa de ocupação |
| `PUT /api/aparelhos/rascunho` | salva o rascunho (corpo montado campo a campo); devolve problemas |
| `DELETE /api/aparelhos/rascunho` | descarta |
| `POST /api/aparelhos/ativar` | `{"confirmado": true}`; valida, aplica e devolve a revisão |
| `GET /api/aparelhos/versoes`, `POST /api/aparelhos/versoes/<v>/rascunho` | voltar |
| `GET /api/aparelhos/ativo` | o ativo, para o PC do som |
| `POST /api/aparelhos/identificar`, `POST /api/aparelhos/identificar/apagar` | §6 |

As rotas de escrita seguem a mesma barreira de operador e de acesso que
`/api/templo/*` e `/api/beam`. O `app.py` só registra o Blueprint e passa as
dependências: config, luzes, movimento, estado de simulação e sessão de
calibração. Isso reduz o conflito com os branches do teatro.

## 8. Validação (bloqueia Ativar)

- Ids de luz, grupo, modelo e câmera válidos e sem repetir.
- Modelo e modo existem. Endereço entre 1 e 512, sem passar do 512.
- **Nenhum canal usado por duas luzes**, contando o Beam.
- Grupo com um só modelo e modo.
- No máximo uma luz `motor: "beam"`.
- Modelo do usuário: cada canal com função conhecida e faixas entre 0 e 255.

**Avisos** (não bloqueiam): modelo `a_medir`, luz sem posição no desenho,
câmera sem modelo, e PC do som que não conhece o cadastro.

## 9. Migração e compatibilidade

- Nenhum PC tem cadastro no começo. A tela abre com a **semente** (o v3
  atual em cadastro) como rascunho. Ativá-la não muda nenhum canal: é o que o
  teste de ouro garante.
- Desfazer: "Voltar a uma versão", ou apagar `aparelhos/atual.json`, faz o
  PC voltar ao v3 fixo.
- O `config.yaml` nunca é reescrito.
- O desenho do templo continua sendo o dono das posições. O cadastro só liga
  luz ↔ `equipamento`. A semente liga T1..T6 a `teto-1..6`, e o mesmo para
  F, C e FR, como `adaptar_modelo` já faz.

## 10. Fora do escopo

- Controle de câmeras (mover, zoom, presets). **Já existe um controle ONVIF da
  PTZ**, feito direto no PC da igreja e ainda fora do git: a tela `/camera`
  (posições 1 a 8), o bloco no `/operador`, a ação "Câmera PTZ" nos momentos
  e o "seguir o pastor". Este cadastro não repete nada disso. Quando esse
  código entrar no git, ele pode ler IP, porta e faixas da câmera daqui, em
  vez de tê-los fixos.
- Mais de um universo DMX.
- Importar arquivos de fabricante (GDTF, QLC+, Open Fixture Library).
- Reescrever cenas antigas quando uma luz muda de endereço: a revisão avisa,
  e o dono regrava a cena.
- Mudar o motor do Beam.

## 11. Testes (`pc/_testar_aparelhos.py`, entra no `rodar_testes_offline.py`)

1. **Ouro:** a semente gera exatamente `GRUPOS`, `TRAVAS`, `ROTULOS` e
   `beam.BASE`/`CANAIS` de hoje, com a exceção documentada em §4.
2. **Travas:** depois de `usar()`, `seguro()` zera reset, programa, lâmpada,
   estrobo e a faixa 135–239 nos endereços do cadastro, inclusive de uma luz
   movida para 281. Também deixa de travar o endereço antigo dela.
3. **Validação:** conflito (também entre luz e câmera DMX), passar do 512, grupo misturado, dois Beams,
   modo inexistente e canal destravado indevidamente.
4. **Rascunho, ativar e versões:** ativar inválido é recusado e o ativo não
   muda. Voltar a uma versão gera um rascunho.
5. **Rotas:** com o cliente de teste do Flask, conferir que o rascunho não
   aceita campo desconhecido e que Ativar pede `confirmado`.
6. **Identificar:** em simulação não manda nada. No real (cliente de luz
   falso), sobrepõe só aquela luz e devolve o quadro anterior.
7. **PC do som:** o seguidor com `aparelhos` novo busca, aplica e passa a
   travar os canais novos. Sem a chave, nada muda.
8. **Regressão:** `_testar_mapa_luz.py`, `_testar_grupos_de_luz.py`,
   `_testar_beam.py`, `_testar_templo*.py` e `_testar_estudio.py` continuam
   passando sem cadastro ativo e com a semente ativa.

## 12. Riscos

| Risco | Como fica coberto |
|---|---|
| Destravar um reset sem querer | Funções perigosas travadas por natureza; canal novo nasce travado; protegidos só por duplicação |
| Ativar mudando endereço com o PC do som antigo | Aviso na revisão e no painel; PC do som antigo continua no v3 |
| Movimento no ar ao ativar | Para com aviso; a cena fica |
| Conflito com o trabalho do teatro e com `ponte-movimentos-simples` | Código novo em arquivos próprios. Em `app.py`, só o registro e o gancho de `carregar_config`. Em `movimento.py`, só `trocar_grupos`, combinado com a sessão que mexe nele |
| Cenas antigas apontando para canais que mudaram | A revisão lista as luzes que mudaram de endereço |
