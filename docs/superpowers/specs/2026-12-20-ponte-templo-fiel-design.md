# Templo fiel e calibração pelo salão inteiro (Ponte do Culto)

Data: 20/12/2026 · Entrega 2 de "culto montado em quatro entregas" · Telas aprovadas pelo dono em 20/12/2026
(canvas "Templo fiel e calibração: telas").

## Problema (medido na simulação)

- Sem calibração própria, o desenho usa a mesma fórmula para as 6 cabeças e ignora como cada uma está pendurada:
  a mesma ordem pan/tilt cai a ~4 m de onde o desenho mostra numa cabeça girada 90°; `/movimentos` e Mesa
  discordam 5 a 17 m; a T6 chega a ser desenhada fora do salão.
- As 3 marcas do `/calibrar` (conta afim) só valem perto do palco: 1 a 3 m de erro no resto do palco, e o desenho
  prende o facho a −0,5..1,5 do retângulo do palco.
- Mesmo a conta geométrica existente erra 3–4 m no fundo se a posição da cabeça no modelo estiver 0,8 m errada
  (hoje as 20 posições são estimadas).

## Solução

1. **Uma conta só** (`ponte/templo_fiel.py`, puro): por cabeça, os X mirados viram um ajuste completo — posição
   (x, y, z) + zero/escala de pan e tilt (Levenberg–Marquardt em Python puro, várias partidas, leve puxão para a
   posição do modelo e para a escala do aparelho). A saída usa o formato `calibracao` geométrico que já existe
   (`geometria_luz`), então Mesa, adaptador e desenho passam a usá-la sem caminho novo. Com 2–3 X, ajuste com a
   posição do modelo (só para "Levar perto"). 4 X ou mais: ajuste completo. Erro de cada X em metros.
2. **Marcas no salão**: P1 centro do palco, P2/P3 frente esquerda/direita, S1 corredor 1ª fileira, S2 corredor meio,
   S3 corredor fundo (pulável). Coordenadas saem do modelo na hora de gravar e ficam no ponto.
3. **Estado**: nenhum X → estimado; X gravados → medido; "O desenho bate?" guardado sem a cabeça marcada como fora
   → validado (só validado manda a luz real pela Mesa, regra que já existe). X novo desfaz o validado.
4. **Sobreposição**: a calibração mora em `<DADOS>/templo/fiel.json`, fora do modelo. `rascunho()`/`ativo()` do
   repositório passam por uma camada que põe posição + calibração em cada cabeça e acrescenta as 8 luzes do templo
   (tipo `luz-templo`, `luz_templo: "T1".."T8"`) quando o modelo não as tem. Vale na hora, para desenho e envio.
5. **Medidas** (largura/comprimento/forro do salão, largura/profundidade/altura do palco): o que não foi medido
   acompanha na proporção; o que foi medido fica marcado. Salva no modelo (ativa se não houver rascunho pendente).
6. **/movimentos**: `trajetos.Marcas` usa a conta geométrica quando a cabeça tem ajuste (faixa 64–192 mantida).
7. **Desenho** (`templo-render.js`, sem dependência da Ponte): calibração geométrica antes das marcas afins, facho
   tracejado quando é palpite, luzes do templo no forro com poça quente quando acesas (`luzesDoTemplo({T1: true})`).
8. **Publicado**: `GET /api/templo/publicado` → `{formato, modelo, calibracao}` para a entrega 3; formato em
   `apps/ponte/docs/TEMPLO-FORMATO.md`.

Telas: `/calibrar` novo (início, mirar, conferir, medidas) no celular; a calibração antiga de 3 marcas fica em
`/calibrar/palco`, a avançada segue em `/calibrar/avancado`. Mesa de luz mostra as luzes do templo.

## Segurança (mantida)

Sessão de calibração existente (`calibracao.Sessao`): só fora do culto e sem gravação, confirmação, devolve a cena
de antes, batimento de 20 s, cerca 64–192, passos ≤ 10. Novo: `ir_juntos` (rampa de várias cabeças, para conferir).

## Plano

1. `templo_fiel.py` + `_testar_templo_fiel.py` (ajuste recupera posição, erro em metros, estados, sobreposição,
   medidas proporcionais, formato publicado).
2. `calibracao.Sessao.ir_juntos`; gancho geométrico em `trajetos.Marcas`.
3. Blueprint `ponte/templo_fiel_rotas.py` (`/api/templo-fiel*`, `/api/templo/publicado`, páginas); `app.py` só
   registra, embrulha o repositório e troca a rota de `/calibrar`.
4. Telas `calibrar-salao.html/js`; `templo-render.js` e `templo.js` (luzes do templo, facho tracejado).
5. Doc do formato; testes offline; conferência na simulação com capturas; PR para `qa`.

## Fora do alcance

Nada testado com luz real. Posição das 8 luzes do templo é estimada (grade sobre a plateia) até alguém ajustar no
modelo. Canais finos de pan/tilt não são usados (limite de ~0,2–0,4 m no salão).
