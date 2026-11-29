# Modelo do templo, mesa de luz e calibração (v0.2)

Implementa o pacote `pacote-templo-paraiso-v02` (LEIA-ME-INTEGRACAO-TEMPLO-v02). O modelo fica em
`pc/modelos/templo-paraiso.json` (no modo Modelo, "Carregar o modelo da igreja" importa como rascunho). Na v0.3 (foto de 29/11), a ordem do fundo para a plateia
ficou: cortina e telão, cabeças móveis, fixas (na treliça da borda do forro) e 3 canhões
suspensos sobre a plateia. Tudo aqui foi
testado **só em simulação**. Nenhuma luz real foi movida e nenhuma calibração física foi feita.

## Telas

| Tela | Para quê | Manda luz? |
|---|---|---|
| `/templo` › **Mesa de luz** | Lista de cenas (com a cor de cada grupo); abrir uma cena, ver no desenho e mudar **cor e força por grupo** do config (cortina, teto, barra); **Salvar** por cima (confirma) ou **Salvar como nova**; aba **Cabeças móveis**: direção, movimentos no chão, testar no palco | Não. Só com **Testar cabeças no palco…** (confirmado, 30 min, partindo da cena no ar) |
| `/templo` › **Modelo do templo** | Editar posições (arrastar na vista "De cima"), aparelhos, grupos, pares, elementos, dimensões; importar, exportar, versões, ativar | Nunca |
| `/calibrar` | Assistente de calibração das cabeças móveis, uma tarefa por tela | Só pan/tilt, com a sessão aberta |
| `/operador` | Painel do culto: cenas prontas e ajustes rápidos (sem mudança) | Como antes |

Vistas do desenho: **Palco** (da plateia), **Templo** (geral, por cima e de trás) e **De cima**.
Teto e forro ficam escondidos. As paredes e as cadeiras somem quando atrapalham a vista. A roda
do mouse dá zoom e arrastar o fundo desloca a vista.

### Editar uma cena salva (mesa redesenhada, 29/11)

Enquanto o modelo não tem endereço DMX, a mesa lê e edita a cena pelos `grupos_de_luz` do config
(`luz_ajustes.ler` e `luz_ajustes.quadro`): muda só os canais de cor e força do grupo ajustado; o resto
(pan/tilt, obturador, luz de frente, canais fora dos grupos) fica como estava na cena. No desenho, um
grupo do config pinta o grupo do modelo de **mesmo id** (hoje `cortina` e `teto`), inteiro e da mesma
cor: a tela não diz qual endereço é qual aparelho. A barra não está no modelo e aparece só no painel.
`POST /api/templo/estudio/salvar-cena` aceita `ajustes` (por grupo) e `do_zero`; sobrescrever pede
`confirmado`, e o nome `apagar` é recusado.

## Camadas (arquivos)

| Camada | Arquivo | Regra |
|---|---|---|
| Modelo | `ponte/templo.py` | Rascunho → ativo (validado), versões, importar mesclando, `avisos()` (o que não bloqueia) |
| Estado virtual | `ponte/luz_virtual.py` + o mesmo cálculo em `templo-render.js` | Pedido → estado por aparelho. Pares viram uma unidade. Contradição é recusada |
| Geometria | `ponte/geometria_luz.py` | Alvo ↔ pan/tilt por cabeça. Escolhe o ramo medido e nunca atravessa a volta |
| Quadro DMX | `ponte/adaptador_luz.py` | Só para aparelho com vínculo e canais conhecidos. Nunca escreve no estrobo |
| Envio | `ponte/luzes.py` (sem mudança) | Só pelo modo real ou pela sessão de calibração |
| Calibração | `ponte/calibracao.py` | Sessão no servidor (com restauração) e medições (`templo/calibracao.json`) |
| Desenho | `templo-render.js` | Canvas 2.5D. Não conhece DMX |

## Regras que os testes conferem (`_testar_templo_v02.py`)

**Modelo**
- O v0.2 importa como **rascunho** e não troca o ativo.
- Reimportar preserva os vínculos, a calibração e os limites que o ativo já tinha.
- Com o ativo provisório, a importação não leva nada (os ids não batem e nada é inventado).
- Quantidades são dados do modelo: o grupo de fixas 4+2 e a troca de 3 para 6 canhões continuam válidos.

**Pares e mira**
- As duas cabeças de um par recebem sempre os mesmos valores.
- Pedidos diferentes para o mesmo controle são recusados, na tela e no servidor (409).
- Mirar uma cabeça do par mostra os **dois fachos paralelos**, com aviso de que não convergem.
- A posição do par é escrita uma vez só, pela cabeça de referência.
- Aparelho sem vínculo não envia nada: o quadro fica igual e a tela diz por quê.
- Aparelho fixo não recebe pan/tilt.

**Calibração e envio**
- Mira e movimento **reais** só com calibração no estado `validado`. Os estados são `estimado`, `simulado`, `medido` e `validado`.
- Dado simulado nunca chega a `validado`.
- A calibração não abre com o culto em andamento, com gravação ou transmissão no ar, ou sem as três confirmações. Não há opção de passar por cima.
- A sessão devolve o quadro de antes ao terminar, em erro de envio, sem batimento da tela (20 s), no fim do prazo (20 min) e se o culto começar.
- A sessão escreve só pan e tilt, em passos de até 10, dentro da cerca. O mesmo id de comando não executa duas vezes.
- Com a calibração aberta, o estúdio não manda nada: um emissor por vez.
- O ponto gravado é a posição real da sessão, nunca um número digitado.
- `looks_salvas.yaml` fica com o mesmo hash: as cenas existentes ficam intactas.

## Calibração assistida (`/calibrar`)

| Passo | O que se faz |
|---|---|
| 0 | **Antes de começar.** Confirmar o salão vazio, um emissor só e que não é hora de culto. A cerca padrão é pan/tilt **108–148** (±20); alargar só no "Avançado", com aviso. Os limites antigos 64–192 **não** são considerados seguros |
| 1 | **Pares.** "Balançar" mexe um controle por vez (±6 no tilt, três vezes). A pessoa toca nas cabeças que mexeram. Uma cabeça já usada fica bloqueada nos outros controles. Os rótulos são A, B e C; o endereço DMX só aparece no "Avançado" |
| 2 | **Sentido e faixa.** Para onde o facho vai quando o valor sobe, a faixa útil (só restringe, nunca alarga) e a volta ("não voltou até X" também é resposta) |
| 3 | **Mirar.** De 4 a 6 marcas por cabeça (x e y editáveis, com "medida com trena" ou estimada), mirando com setas de 1, 2 ou 5. Aviso de "voltas diferentes" quando os valores ficam longe demais |
| 4 | **Conferir.** Validação em marcas **diferentes** das do ajuste, com tolerância de 0,5 m |
| 5 | **Guardar.** Leva os vínculos dos pares e a calibração geométrica ao **rascunho**. Também exporta e importa as medições em JSON |

Para usar no PC: abrir `/calibrar`, seguir os passos e, depois, ativar o rascunho em `/templo` › Modelo.

A ferramenta experimental do pacote (`calibrar.html` + `app.py.patch`) foi revista e **não** foi
copiada. Ela guardava as medidas no navegador e dependia dele para devolver a cena. Também
escrevia pelo `estudio/aplicar` (o quadro inteiro) e confundia letras com endereços. Daqui foram
aproveitados os quatro passos, o "Balançar" e o aviso de voltas.

## Pendências (dependem da igreja)

Nenhuma bloqueia o modo virtual. Tudo fora do culto e com o salão vazio.

1. **Rede.** Confirmar se a luz chega com o config de 29/11 16:40 (Art-Net em broadcast) e se há um emissor só. Testar a SL3000 à parte. Nada aqui muda a rede.
2. **Pares.** `/calibrar`, passo 1: qual endereço (113, 129, 145) é qual par (1+6, 2+3, 4+5).
3. **Volta e sentido.** Passo 2, nos dois eixos. A hipótese de ~100 unidades por volta **não** foi medida.
4. **Medidas.** Posições reais das cabeças, das marcas, do palco e do telão (hoje são estimativas das fotos).
5. **Canais desconhecidos.** Teto +2 a +8, cortina +2 a +8 e frente 1 a 4: um canal por vez em `/luzes`. Até lá, esses aparelhos ficam como "perfil pendente" e só no desenho.
6. **Fixas e B1–B6.** Confirmar se as fixas do teto são as barras B1–B4/B5–B6. Não há duplicação no desenho.
7. **Canhões frontais.** Confirmado: são 3, suspensos sobre a plateia e apontados para o palco. Falta medir a posição e o perfil de canais.
8. **Pontos e validação.** Passos 3 e 4, de 4 a 6 pontos por cabeça, e depois ativar o rascunho.
